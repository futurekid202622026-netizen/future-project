-- Keep homework answers private to the submission bridge and the scan worker.
ALTER TABLE files DROP CONSTRAINT files_purpose_check;
ALTER TABLE files ADD CONSTRAINT files_purpose_check CHECK (purpose IN (
  'student_photo','staff_photo','guardian_id','birth_certificate','payment_receipt',
  'expense_attachment','lms_lesson','lms_textbook','homework_answer'));
CREATE POLICY files_homework_answer_boundary ON files AS RESTRICTIVE FOR ALL
  USING (purpose <> 'homework_answer' OR current_user='app_owner'
    OR (app.role()='super_admin' AND app.user_id() IS NULL))
  WITH CHECK (purpose <> 'homework_answer' OR current_user='app_owner'
    OR (app.role()='super_admin' AND app.user_id() IS NULL));
CREATE POLICY files_homework_answer_owner ON files FOR ALL TO app_owner
  USING (organization_id=app.org_id() AND purpose='homework_answer')
  WITH CHECK (organization_id=app.org_id() AND purpose='homework_answer');

ALTER POLICY files_parent_nursery_rights_boundary ON files
  USING (app.role() IS DISTINCT FROM 'parent' OR (purpose='homework_answer' AND current_user='app_owner') OR (
    (purpose = 'student_photo' AND EXISTS (SELECT 1 FROM students s
      WHERE s.photo_file_id = files.id AND app.parent_student_right(s.id, 'photo')))
    OR (purpose = 'lms_lesson' AND EXISTS (SELECT 1 FROM lms_lessons l WHERE l.pdf_file_id = files.id))
    OR (purpose = 'lms_textbook' AND EXISTS (SELECT 1 FROM lms_textbooks t WHERE t.file_id = files.id))
  ));
ALTER POLICY files_custom_boundary ON files
  USING (app.role() <> 'custom_staff' OR (purpose='homework_answer' AND current_user='app_owner') OR (app.custom_file_purpose(purpose, false)
    AND branch_id = ANY(app.branch_ids()) AND (app.scope_mode() = 'branches' OR
      (purpose = 'student_photo' AND EXISTS (SELECT 1 FROM students s WHERE s.photo_file_id = files.id)) OR
      (purpose = 'birth_certificate' AND EXISTS (SELECT 1 FROM student_enrollment e WHERE e.birth_certificate_file_id = files.id)) OR
      (purpose = 'guardian_id' AND EXISTS (SELECT 1 FROM guardian_identity gi WHERE gi.id_front_file_id = files.id OR gi.id_back_file_id = files.id)) OR
      (purpose = 'lms_lesson' AND EXISTS (SELECT 1 FROM lms_lessons l WHERE l.pdf_file_id = files.id)) OR
      (purpose = 'lms_textbook' AND EXISTS (SELECT 1 FROM lms_textbooks t WHERE t.file_id = files.id)))))
  WITH CHECK (app.role() <> 'custom_staff' OR (purpose='homework_answer' AND current_user='app_owner') OR (app.custom_branch_scope(branch_id) AND app.custom_file_purpose(purpose, true)));

ALTER TABLE nursery_homework_submissions
  ADD COLUMN attachment_id uuid,
  ADD FOREIGN KEY (organization_id,attachment_id) REFERENCES files(organization_id,id),
  DROP CONSTRAINT nursery_homework_submissions_answer_check,
  ADD CONSTRAINT nursery_homework_answer_present CHECK (
    length(btrim(answer))<=5000 AND (length(btrim(answer))>0 OR attachment_id IS NOT NULL)
  );

-- The bridge returns a narrow projection and never exposes user IDs or other work to a family.
CREATE OR REPLACE FUNCTION app.nursery_homework(action text, lid uuid, sid uuid DEFAULT NULL, data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE actor users%ROWTYPE; lesson lms_lessons%ROWTYPE; kid students%ROWTYPE;
  submission nursery_homework_submissions%ROWTYPE; attachment files%ROWTYPE;
  writing boolean; expected bigint; upload jsonb; new_attachment_id uuid;
BEGIN
  IF action IS NULL OR action NOT IN ('parent_get','parent_attachment','submit','list','staff_get','staff_attachment','review') THEN
    RAISE EXCEPTION 'invalid homework action' USING ERRCODE='23514';
  END IF;
  SELECT * INTO actor FROM users WHERE organization_id=app.org_id() AND id=app.user_id()
    AND role=app.role() AND status='active' AND deleted_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'active account required' USING ERRCODE='42501'; END IF;
  IF (action IN ('parent_get','parent_attachment','submit')) IS DISTINCT FROM (actor.role='parent') THEN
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
  SELECT * INTO attachment FROM files WHERE organization_id=app.org_id()
    AND id=submission.attachment_id AND purpose='homework_answer' AND deleted_at IS NULL;
  IF action IN ('parent_attachment','staff_attachment') THEN
    IF attachment.scan_status IS DISTINCT FROM 'clean' THEN
      RAISE EXCEPTION 'attachment unavailable' USING ERRCODE='P0002';
    END IF;
    RETURN jsonb_build_object('storageKey',attachment.storage_key,'mime',attachment.mime);
  END IF;
  IF writing THEN
    expected:=(data->>'expectedRevision')::bigint;
    IF expected IS DISTINCT FROM coalesce(submission.revision,0) THEN
      RAISE EXCEPTION 'homework submission changed; reload' USING ERRCODE='23001';
    END IF;
  END IF;
  IF action='submit' THEN
    IF submission.status='reviewed' OR (submission.status='submitted'
      AND NOT coalesce(attachment.scan_status IN ('failed','infected'),false)) THEN
      RAISE EXCEPTION 'homework already submitted' USING ERRCODE='23001';
    END IF;
    upload:=data->'upload';
    IF upload IS NOT NULL THEN
      IF upload->>'mime' IS NULL OR upload->>'mime' NOT IN ('application/pdf','image/jpeg','image/png','image/webp') THEN
        RAISE EXCEPTION 'invalid homework attachment' USING ERRCODE='23514';
      END IF;
      INSERT INTO files(organization_id,branch_id,purpose,storage_key,mime,size_bytes,sha256,scan_dispatch_pending)
        VALUES(app.org_id(),lesson.branch_id,'homework_answer',upload->>'storageKey',upload->>'mime',
          (upload->>'size')::int,upload->>'sha256',true)
        RETURNING id INTO new_attachment_id;
    END IF;
    INSERT INTO nursery_homework_submissions(organization_id,lesson_id,student_id,answer,attachment_id,status,submitted_by,late)
      VALUES(app.org_id(),lid,sid,btrim(data->>'answer'),new_attachment_id,'submitted',actor.id,coalesce(now()>lesson.homework_due_at,false))
    ON CONFLICT (organization_id,lesson_id,student_id) DO UPDATE SET answer=EXCLUDED.answer,attachment_id=EXCLUDED.attachment_id,
      status='submitted',submitted_at=now(),submitted_by=actor.id,late=EXCLUDED.late,feedback=NULL,
      reviewed_at=NULL,reviewed_by=NULL,revision=nursery_homework_submissions.revision+1
    RETURNING * INTO submission;
    SELECT * INTO attachment FROM files WHERE organization_id=app.org_id() AND id=new_attachment_id;
  ELSIF action='review' THEN
    IF submission.status IS DISTINCT FROM 'submitted' THEN
      RAISE EXCEPTION 'homework is not waiting for review' USING ERRCODE='23001';
    END IF;
    IF data->>'decision' IS NULL OR data->>'decision' NOT IN ('returned','reviewed') THEN
      RAISE EXCEPTION 'invalid homework decision' USING ERRCODE='23514';
    END IF;
    IF data->>'decision'='reviewed' AND submission.attachment_id IS NOT NULL
      AND attachment.scan_status IS DISTINCT FROM 'clean' THEN
      RAISE EXCEPTION 'homework attachment is not available for review' USING ERRCODE='23001';
    END IF;
    UPDATE nursery_homework_submissions SET status=data->>'decision',feedback=btrim(data->>'feedback'),
      reviewed_at=now(),reviewed_by=actor.id,revision=revision+1
      WHERE organization_id=app.org_id() AND lesson_id=lid AND student_id=sid RETURNING * INTO submission;
  END IF;
  RETURN jsonb_build_object('submission',CASE WHEN submission.revision IS NOT NULL THEN jsonb_build_object(
    'studentId',sid,'studentName',kid.name,'revision',submission.revision::text,'status',submission.status,
    'answer',submission.answer,'late',submission.late,'submittedAt',submission.submitted_at,
    'feedback',submission.feedback,'reviewedAt',submission.reviewed_at,
    'attachment',CASE WHEN attachment.id IS NOT NULL THEN jsonb_build_object('scanStatus',attachment.scan_status) END) END)
    || CASE WHEN new_attachment_id IS NULL THEN '{}'::jsonb
      ELSE jsonb_build_object('newAttachmentId',new_attachment_id) END;
END $$;
REVOKE ALL ON FUNCTION app.nursery_homework(text,uuid,uuid,jsonb) FROM PUBLIC,app_user,app_readonly;
GRANT EXECUTE ON FUNCTION app.nursery_homework(text,uuid,uuid,jsonb) TO app_user;
