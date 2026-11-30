-- The nursery submission capability starts disabled on every existing family link.
ALTER TABLE guardian_nursery_rights_versions
  DROP CONSTRAINT guardian_nursery_rights_versions_submit_work_check,
  ADD CONSTRAINT nursery_homework_requires_education CHECK (NOT submit_work OR education);

CREATE OR REPLACE FUNCTION app.parent_student_right(sid uuid, right_key text) RETURNS boolean
LANGUAGE plpgsql STABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $$
DECLARE link record; rights guardian_nursery_rights_versions%ROWTYPE; has_version boolean;
  education_allowed boolean; attendance_allowed boolean; meetings_allowed boolean; pickup_allowed boolean;
BEGIN
  IF app.role() IS DISTINCT FROM 'parent' OR right_key IS NULL
    OR right_key NOT IN ('profile','education','attendance','meetings','pickup','photo','submit_work') THEN
    RETURN false;
  END IF;
  FOR link IN SELECT sg.guardian_id, sg.can_pickup FROM student_guardians sg
    JOIN guardians g ON g.id=sg.guardian_id AND g.organization_id=sg.organization_id
    WHERE sg.student_id=sid AND sg.organization_id=app.org_id() AND sg.active
      AND sg.started_at<=now() AND sg.ended_at IS NULL AND g.user_id=app.user_id() AND g.deleted_at IS NULL
  LOOP
    SELECT v.* INTO rights FROM guardian_nursery_rights_versions v
      WHERE v.student_id=sid AND v.guardian_id=link.guardian_id ORDER BY v.revision DESC LIMIT 1;
    has_version:=FOUND;
    IF has_version AND (rights.valid_from>app.organization_today()
      OR (rights.valid_until IS NOT NULL AND rights.valid_until<app.organization_today())) THEN CONTINUE; END IF;
    education_allowed:=NOT has_version OR rights.education;
    attendance_allowed:=NOT has_version OR rights.attendance;
    meetings_allowed:=NOT has_version OR rights.meetings;
    pickup_allowed:=link.can_pickup AND (NOT has_version OR rights.pickup);
    IF (CASE right_key
      WHEN 'profile' THEN education_allowed OR attendance_allowed OR meetings_allowed OR pickup_allowed
      WHEN 'photo' THEN education_allowed OR pickup_allowed
      WHEN 'education' THEN education_allowed
      WHEN 'attendance' THEN attendance_allowed
      WHEN 'meetings' THEN meetings_allowed
      WHEN 'pickup' THEN pickup_allowed
      WHEN 'submit_work' THEN has_version AND rights.education AND rights.submit_work
      ELSE false END) THEN RETURN true; END IF;
  END LOOP;
  RETURN false;
END $$;

ALTER TABLE lms_lessons ADD CONSTRAINT lms_lessons_organization_id_id_key UNIQUE (organization_id,id);

CREATE TABLE nursery_homework_submissions (
  id uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL,
  lesson_id uuid NOT NULL,
  student_id uuid NOT NULL,
  revision bigint NOT NULL DEFAULT 1 CHECK (revision>0),
  answer text NOT NULL CHECK (length(btrim(answer)) BETWEEN 1 AND 5000),
  status text NOT NULL CHECK (status IN ('submitted','returned','reviewed')),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  submitted_by uuid NOT NULL,
  late boolean NOT NULL,
  feedback text CHECK (length(btrim(feedback)) BETWEEN 1 AND 3000),
  reviewed_at timestamptz,
  reviewed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  UNIQUE (organization_id,lesson_id,student_id),
  FOREIGN KEY (organization_id,lesson_id) REFERENCES lms_lessons(organization_id,id),
  FOREIGN KEY (organization_id,student_id) REFERENCES students(organization_id,id),
  FOREIGN KEY (organization_id,submitted_by) REFERENCES users(organization_id,id),
  FOREIGN KEY (organization_id,reviewed_by) REFERENCES users(organization_id,id),
  CHECK ((status='submitted' AND feedback IS NULL AND reviewed_at IS NULL AND reviewed_by IS NULL)
    OR (status IN ('returned','reviewed') AND feedback IS NOT NULL AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL))
);
SELECT app.enable_rls('nursery_homework_submissions');
SELECT app.attach_standard_triggers('nursery_homework_submissions');
CREATE POLICY nursery_homework_owner ON nursery_homework_submissions FOR ALL TO app_owner
  USING (organization_id=app.org_id()) WITH CHECK (organization_id=app.org_id());
REVOKE ALL ON nursery_homework_submissions FROM PUBLIC,app_user,app_readonly;
CREATE POLICY nursery_homework_lesson_lock ON lms_lessons FOR UPDATE TO app_owner
  USING (organization_id=app.org_id()) WITH CHECK (false);
CREATE POLICY nursery_homework_student_lock ON students FOR UPDATE TO app_owner
  USING (organization_id=app.org_id()) WITH CHECK (false);

-- The bridge returns a narrow projection and never exposes user IDs or other work to a family.
CREATE FUNCTION app.nursery_homework(action text, lid uuid, sid uuid DEFAULT NULL, data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE actor users%ROWTYPE; lesson lms_lessons%ROWTYPE; kid students%ROWTYPE;
  submission nursery_homework_submissions%ROWTYPE; writing boolean; expected bigint;
BEGIN
  IF action IS NULL OR action NOT IN ('parent_get','submit','list','staff_get','review') THEN
    RAISE EXCEPTION 'invalid homework action' USING ERRCODE='23514';
  END IF;
  SELECT * INTO actor FROM users WHERE organization_id=app.org_id() AND id=app.user_id()
    AND role=app.role() AND status='active' AND deleted_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'active account required' USING ERRCODE='42501'; END IF;
  IF (action IN ('parent_get','submit')) IS DISTINCT FROM (actor.role='parent') THEN
    RAISE EXCEPTION 'homework role unavailable' USING ERRCODE='42501';
  END IF;
  IF actor.role='parent' AND NOT app.parent_student_right(sid,'submit_work') THEN
    RAISE EXCEPTION 'homework submission right required' USING ERRCODE='42501';
  END IF;
  writing:=action IN ('submit','review');
  IF writing THEN
    SELECT * INTO lesson FROM lms_lessons WHERE organization_id=app.org_id() AND id=lid FOR SHARE;
  ELSE
    SELECT * INTO lesson FROM lms_lessons WHERE organization_id=app.org_id() AND id=lid;
  END IF;
  IF lesson.id IS NULL OR lesson.deleted_at IS NOT NULL OR btrim(coalesce(lesson.homework_text,''))=''
    OR (actor.role='parent' AND NOT lesson.published)
    OR NOT EXISTS (SELECT 1 FROM lms_subjects s WHERE s.organization_id=app.org_id() AND s.id=lesson.subject_id
      AND s.class_id=lesson.class_id AND s.status='active' AND s.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'homework unavailable' USING ERRCODE='P0002';
  END IF;
  IF actor.role<>'parent' AND NOT (
    app.has_permission('lms') AND (
      actor.role='super_admin'
      OR (actor.role='branch_manager' AND lesson.branch_id=ANY(app.branch_ids()))
      OR (actor.role='teacher' AND lesson.branch_id=ANY(app.branch_ids()) AND lesson.class_id=ANY(app.class_ids()))
      OR (actor.role='custom_staff' AND app.has_permission('lms.read')
        AND (NOT writing OR app.has_permission('lms.write'))
        AND lesson.branch_id=ANY(app.branch_ids())
        AND (app.custom_branch_scope(lesson.branch_id) OR lesson.class_id=ANY(app.class_ids())))
    )) THEN RAISE EXCEPTION 'homework scope unavailable' USING ERRCODE='42501'; END IF;
  IF action='list' THEN
    RETURN jsonb_build_object('items',coalesce((SELECT jsonb_agg(jsonb_build_object(
      'studentId',s.id,'studentName',s.name,'status',h.status,'submittedAt',h.submitted_at,'late',h.late)
      ORDER BY (h.status='submitted') DESC,s.name,s.id)
      FROM nursery_homework_submissions h JOIN students s ON s.organization_id=h.organization_id AND s.id=h.student_id
      WHERE h.organization_id=app.org_id() AND h.lesson_id=lid AND s.branch_id=lesson.branch_id
        AND s.class_id=lesson.class_id AND s.status='active' AND s.deleted_at IS NULL),'[]'::jsonb));
  END IF;
  IF writing THEN
    SELECT * INTO kid FROM students WHERE organization_id=app.org_id() AND id=sid FOR SHARE;
  ELSE
    SELECT * INTO kid FROM students WHERE organization_id=app.org_id() AND id=sid;
  END IF;
  IF kid.id IS NULL OR kid.status<>'active' OR kid.deleted_at IS NOT NULL
    OR kid.branch_id IS DISTINCT FROM lesson.branch_id OR kid.class_id IS DISTINCT FROM lesson.class_id THEN
    RAISE EXCEPTION 'homework student unavailable' USING ERRCODE='P0002';
  END IF;
  IF action='submit' THEN
    -- Rights edits lock this same link, so the right is rechecked after waiting.
    PERFORM 1 FROM student_guardians sg JOIN guardians g ON g.organization_id=sg.organization_id AND g.id=sg.guardian_id
      WHERE sg.organization_id=app.org_id() AND sg.student_id=sid AND g.user_id=actor.id
      ORDER BY sg.guardian_id FOR SHARE OF sg,g;
  END IF;
  IF action='submit' AND NOT app.parent_student_right(sid,'submit_work') THEN
    RAISE EXCEPTION 'homework submission right required' USING ERRCODE='42501';
  END IF;
  IF writing THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('nursery-homework:'||app.org_id()||':'||lid||':'||sid,0));
  END IF;
  SELECT * INTO submission FROM nursery_homework_submissions
    WHERE organization_id=app.org_id() AND lesson_id=lid AND student_id=sid;
  IF writing THEN
    expected:=(data->>'expectedRevision')::bigint;
    IF expected IS DISTINCT FROM coalesce(submission.revision,0) THEN
      RAISE EXCEPTION 'homework submission changed; reload' USING ERRCODE='23001';
    END IF;
  END IF;
  IF action='submit' THEN
    IF submission.status IN ('submitted','reviewed') THEN
      RAISE EXCEPTION 'homework already submitted' USING ERRCODE='23001';
    END IF;
    INSERT INTO nursery_homework_submissions(organization_id,lesson_id,student_id,answer,status,submitted_by,late)
      VALUES(app.org_id(),lid,sid,btrim(data->>'answer'),'submitted',actor.id,coalesce(now()>lesson.homework_due_at,false))
    ON CONFLICT (organization_id,lesson_id,student_id) DO UPDATE SET answer=EXCLUDED.answer,
      status='submitted',submitted_at=now(),submitted_by=actor.id,late=EXCLUDED.late,feedback=NULL,
      reviewed_at=NULL,reviewed_by=NULL,revision=nursery_homework_submissions.revision+1
    RETURNING * INTO submission;
  ELSIF action='review' THEN
    IF submission.status IS DISTINCT FROM 'submitted' THEN
      RAISE EXCEPTION 'homework is not waiting for review' USING ERRCODE='23001';
    END IF;
    IF data->>'decision' IS NULL OR data->>'decision' NOT IN ('returned','reviewed') THEN
      RAISE EXCEPTION 'invalid homework decision' USING ERRCODE='23514';
    END IF;
    UPDATE nursery_homework_submissions SET status=data->>'decision',feedback=btrim(data->>'feedback'),
      reviewed_at=now(),reviewed_by=actor.id,revision=revision+1
      WHERE organization_id=app.org_id() AND lesson_id=lid AND student_id=sid RETURNING * INTO submission;
  END IF;
  RETURN jsonb_build_object('submission',CASE WHEN submission.revision IS NOT NULL THEN jsonb_build_object(
    'studentId',sid,'studentName',kid.name,'revision',submission.revision::text,'status',submission.status,
    'answer',submission.answer,'late',submission.late,'submittedAt',submission.submitted_at,
    'feedback',submission.feedback,'reviewedAt',submission.reviewed_at) END);
END $$;
REVOKE ALL ON FUNCTION app.nursery_homework(text,uuid,uuid,jsonb) FROM PUBLIC,app_user,app_readonly;
GRANT EXECUTE ON FUNCTION app.nursery_homework(text,uuid,uuid,jsonb) TO app_user;
