-- Nursery-specific family access. Existing links keep legacy access until an
-- administrator records an explicit version. The latest version replaces its
-- predecessor immediately; outside its inclusive date window it grants nothing.
-- Reserved domains do not gain authority from this compatibility transition.
-- Production corrections are forward-only; do not rewrite an applied migration.
-- Rollback (dev/test only): fully restore the0148 baseline to a fresh database
-- and reconcile any later versions before switching; retain this database and
-- its append-only history. Never drop rights to silently revive legacy access.

ALTER TABLE student_guardians ADD CONSTRAINT student_guardians_org_pair_uk
  UNIQUE (organization_id, student_id, guardian_id);

CREATE TABLE guardian_nursery_rights_versions (
  organization_id uuid NOT NULL,
  student_id uuid NOT NULL,
  guardian_id uuid NOT NULL,
  revision bigint NOT NULL CHECK (revision > 0),
  valid_from date NOT NULL,
  valid_until date,
  education boolean NOT NULL,
  attendance boolean NOT NULL,
  meetings boolean NOT NULL,
  pickup boolean NOT NULL,
  finance boolean NOT NULL DEFAULT false CHECK (NOT finance),
  health boolean NOT NULL DEFAULT false CHECK (NOT health),
  submit_work boolean NOT NULL DEFAULT false CHECK (NOT submit_work),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  PRIMARY KEY (organization_id, student_id, guardian_id, revision),
  FOREIGN KEY (organization_id, student_id, guardian_id)
    REFERENCES student_guardians (organization_id, student_id, guardian_id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, created_by) REFERENCES users (organization_id, id) ON DELETE RESTRICT,
  CHECK (valid_until IS NULL OR valid_until >= valid_from)
);
SELECT app.make_append_only('guardian_nursery_rights_versions');
SELECT app.enable_rls('guardian_nursery_rights_versions');

-- Legacy SQL helpers eagerly expanded staff visibility while a parent was
-- resolving their own links. Dispatch first to keep SG -> guardian acyclic.
CREATE FUNCTION app.staff_student_guardian_link_read(sid uuid) RETURNS boolean
LANGUAGE plpgsql STABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $$
BEGIN
  IF app.role() IN ('branch_manager', 'accountant', 'teacher') THEN
    RETURN app.student_visible(sid);
  END IF;
  IF app.role() = 'custom_staff' THEN
    RETURN (app.custom_child_can('students.guardians.read') OR app.custom_child_can('students.identity.read'))
      AND app.student_visible(sid);
  END IF;
  RETURN false;
END $$;
DROP POLICY student_guardians_staff_read ON student_guardians;
DROP POLICY student_guardians_custom_read ON student_guardians;
CREATE POLICY student_guardians_staff_read ON student_guardians FOR SELECT
  USING (app.staff_student_guardian_link_read(student_id));

CREATE OR REPLACE FUNCTION app.guardian_linked_to_visible_student(gid uuid, only_active boolean) RETURNS boolean
LANGUAGE plpgsql STABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $$
BEGIN
  IF app.role() IS NULL OR app.role() = 'parent' THEN RETURN false; END IF;
  RETURN EXISTS (SELECT 1 FROM student_guardians sg
    WHERE sg.guardian_id = gid AND (NOT only_active OR sg.active));
END $$;

-- Opaque invoker functions dispatch before reading dependent RLS tables. Parent
-- rights read only the caller's guardian/link and versions, never students; staff
-- visibility may read students because parent_student_right returns early there.
CREATE FUNCTION app.guardian_nursery_rights_read(sid uuid, gid uuid) RETURNS boolean
LANGUAGE plpgsql STABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $$
BEGIN
  IF app.role() = 'super_admin' THEN RETURN true; END IF;
  IF app.role() = 'parent' THEN RETURN app.is_my_guardian(gid); END IF;
  IF app.role() IS NULL OR app.role() NOT IN ('branch_manager', 'teacher', 'accountant', 'custom_staff')
    OR NOT app.has_permission('students') OR NOT app.has_permission('students.read')
    OR NOT app.has_permission('students.guardians.read') THEN RETURN false; END IF;
  IF app.role() = 'custom_staff' AND NOT app.custom_child_can('students.guardians.read') THEN
    RETURN false;
  END IF;
  RETURN app.student_visible(sid) AND EXISTS (
    SELECT 1 FROM student_guardians sg WHERE sg.student_id = sid AND sg.guardian_id = gid
  );
END $$;

CREATE POLICY guardian_nursery_rights_read ON guardian_nursery_rights_versions FOR SELECT
  USING (app.guardian_nursery_rights_read(student_id, guardian_id));
CREATE POLICY guardian_nursery_rights_insert ON guardian_nursery_rights_versions FOR INSERT
  WITH CHECK (app.role() = 'super_admin' AND created_by = app.user_id());

CREATE FUNCTION app.guard_guardian_nursery_rights_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE next_revision bigint;
BEGIN
  IF app.role() IS DISTINCT FROM 'super_admin' OR app.user_id() IS NULL
    OR NEW.organization_id IS DISTINCT FROM app.org_id()
    OR (NEW.created_by IS NOT NULL AND NEW.created_by IS DISTINCT FROM app.user_id()) THEN
    RAISE EXCEPTION 'nursery rights require the current administrator' USING ERRCODE = '42501';
  END IF;
  -- Serialize both rights revisions and existing link termination/pickup edits.
  PERFORM 1 FROM student_guardians sg
    WHERE sg.organization_id = NEW.organization_id AND sg.student_id = NEW.student_id
      AND sg.guardian_id = NEW.guardian_id AND sg.active AND sg.started_at <= now()
      AND sg.ended_at IS NULL FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM guardians g
      WHERE g.id = NEW.guardian_id AND g.deleted_at IS NULL)
    OR NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.student_id
      AND s.deleted_at IS NULL AND s.status <> 'withdrawn') THEN
    RAISE EXCEPTION 'nursery rights require a current guardian link and nursery record' USING ERRCODE = '23514';
  END IF;
  SELECT coalesce(max(v.revision), 0) + 1 INTO next_revision
    FROM guardian_nursery_rights_versions v WHERE v.organization_id = NEW.organization_id
      AND v.student_id = NEW.student_id AND v.guardian_id = NEW.guardian_id;
  IF NEW.revision IS DISTINCT FROM next_revision THEN
    RAISE EXCEPTION 'nursery rights revision has changed' USING ERRCODE = '23514';
  END IF;
  NEW.created_by := app.user_id();
  NEW.created_at := now();
  NEW.reason := btrim(NEW.reason);
  RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_nursery_rights BEFORE INSERT ON guardian_nursery_rights_versions
  FOR EACH ROW EXECUTE FUNCTION app.guard_guardian_nursery_rights_insert();

CREATE FUNCTION app.parent_student_right(sid uuid, right_key text) RETURNS boolean
LANGUAGE plpgsql STABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $$
DECLARE
  link record;
  rights guardian_nursery_rights_versions%ROWTYPE;
  has_version boolean;
  education_allowed boolean;
  attendance_allowed boolean;
  meetings_allowed boolean;
  pickup_allowed boolean;
BEGIN
  IF app.role() IS DISTINCT FROM 'parent' OR right_key IS NULL
    OR right_key NOT IN ('profile', 'education', 'attendance', 'meetings', 'pickup', 'photo') THEN
    RETURN false;
  END IF;
  -- Current links, not a possibly stale app.student_ids cache, establish ownership.
  FOR link IN SELECT sg.guardian_id, sg.can_pickup FROM student_guardians sg
    JOIN guardians g ON g.id = sg.guardian_id AND g.organization_id = sg.organization_id
    WHERE sg.student_id = sid AND sg.organization_id = app.org_id() AND sg.active
      AND sg.started_at <= now() AND sg.ended_at IS NULL
      AND g.user_id = app.user_id() AND g.deleted_at IS NULL
  LOOP
    SELECT v.* INTO rights FROM guardian_nursery_rights_versions v
      WHERE v.student_id = sid AND v.guardian_id = link.guardian_id
      ORDER BY v.revision DESC LIMIT 1;
    has_version := FOUND;
    IF has_version AND (rights.valid_from > app.organization_today()
      OR (rights.valid_until IS NOT NULL AND rights.valid_until < app.organization_today())) THEN
      CONTINUE;
    END IF;
    education_allowed := NOT has_version OR rights.education;
    attendance_allowed := NOT has_version OR rights.attendance;
    meetings_allowed := NOT has_version OR rights.meetings;
    pickup_allowed := link.can_pickup AND (NOT has_version OR rights.pickup);
    IF (CASE right_key
      WHEN 'profile' THEN education_allowed OR attendance_allowed OR meetings_allowed OR pickup_allowed
      WHEN 'photo' THEN education_allowed OR pickup_allowed
      WHEN 'education' THEN education_allowed
      WHEN 'attendance' THEN attendance_allowed
      WHEN 'meetings' THEN meetings_allowed
      WHEN 'pickup' THEN pickup_allowed
      ELSE false END) THEN RETURN true; END IF;
  END LOOP;
  RETURN false;
END $$;

-- The staff profile uses this value instead of exposing the old pickup flag as
-- an effective permission. It never expands the link's existing pickup ceiling.
CREATE FUNCTION app.guardian_nursery_pickup(sid uuid, gid uuid) RETURNS boolean
LANGUAGE plpgsql STABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $$
DECLARE rights guardian_nursery_rights_versions%ROWTYPE;
BEGIN
  IF app.role() IS NULL OR app.role() = 'parent' OR NOT app.guardian_nursery_rights_read(sid, gid) THEN
    RETURN false;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM student_guardians sg
    JOIN guardians g ON g.id = sg.guardian_id AND g.organization_id = sg.organization_id
    WHERE sg.student_id = sid
    AND sg.guardian_id = gid AND sg.active AND sg.started_at <= now()
    AND sg.ended_at IS NULL AND sg.can_pickup AND g.deleted_at IS NULL)
    OR NOT EXISTS (SELECT 1 FROM students s WHERE s.id = sid
      AND s.deleted_at IS NULL AND s.status <> 'withdrawn') THEN RETURN false; END IF;
  SELECT v.* INTO rights FROM guardian_nursery_rights_versions v
    WHERE v.student_id = sid AND v.guardian_id = gid ORDER BY v.revision DESC LIMIT 1;
  IF NOT FOUND THEN RETURN true; END IF;
  RETURN rights.pickup AND rights.valid_from <= app.organization_today()
    AND (rights.valid_until IS NULL OR rights.valid_until >= app.organization_today());
END $$;

DROP POLICY students_parent_read ON students;
CREATE POLICY students_parent_read ON students FOR SELECT
  USING (app.role() = 'parent' AND deleted_at IS NULL AND status <> 'withdrawn'
    AND app.parent_student_right(id, 'profile'));

DROP POLICY attendance_parent_read ON student_attendance;
CREATE POLICY attendance_parent_read ON student_attendance FOR SELECT
  USING (app.role() = 'parent' AND app.parent_student_right(student_id, 'attendance')
    AND EXISTS (SELECT 1 FROM students s WHERE s.id = student_id));
DROP POLICY evaluations_parent_read ON evaluations;
CREATE POLICY evaluations_parent_read ON evaluations FOR SELECT
  USING (app.role() = 'parent' AND deleted_at IS NULL AND app.parent_student_right(student_id, 'education')
    AND EXISTS (SELECT 1 FROM students s WHERE s.id = student_id));
DROP POLICY behavior_parent_read ON behavior_notes;
CREATE POLICY behavior_parent_read ON behavior_notes FOR SELECT
  USING (app.role() = 'parent' AND deleted_at IS NULL AND app.parent_student_right(student_id, 'education')
    AND EXISTS (SELECT 1 FROM students s WHERE s.id = student_id));
DROP POLICY pickup_parent_read ON pickup_authorizations;
CREATE POLICY pickup_parent_read ON pickup_authorizations FOR SELECT
  -- This is the third-party directory, not the caller's own collection right.
  USING (app.role() = 'parent' AND app.parent_student_right(student_id, 'education')
    AND EXISTS (SELECT 1 FROM students s WHERE s.id = student_id));

DROP POLICY lms_subjects_parent_read ON lms_subjects;
CREATE POLICY lms_subjects_parent_read ON lms_subjects FOR SELECT
  USING (app.role() = 'parent' AND status = 'active' AND deleted_at IS NULL
    AND EXISTS (SELECT 1 FROM students s WHERE s.class_id = lms_subjects.class_id
      AND app.parent_student_right(s.id, 'education')));
DROP POLICY lms_textbooks_parent_read ON lms_textbooks;
CREATE POLICY lms_textbooks_parent_read ON lms_textbooks FOR SELECT
  USING (app.role() = 'parent' AND deleted_at IS NULL
    AND EXISTS (SELECT 1 FROM students s WHERE s.class_id = lms_textbooks.class_id
      AND app.parent_student_right(s.id, 'education')));
DROP POLICY lms_lessons_parent_read ON lms_lessons;
CREATE POLICY lms_lessons_parent_read ON lms_lessons FOR SELECT
  USING (app.role() = 'parent' AND published AND deleted_at IS NULL
    AND EXISTS (SELECT 1 FROM students s WHERE s.class_id = lms_lessons.class_id
      AND app.parent_student_right(s.id, 'education')));
DROP POLICY meetings_parent_read ON meetings;
CREATE POLICY meetings_parent_read ON meetings FOR SELECT
  USING (app.role() = 'parent' AND audience IN ('parents', 'both') AND deleted_at IS NULL
    AND EXISTS (SELECT 1 FROM students s WHERE s.branch_id = meetings.branch_id
      AND app.parent_student_right(s.id, 'meetings')));

-- A restrictive gate also binds uploader ownership and future permissive
-- policies. Attendance-only and meetings-only guardians cannot fetch photos.
CREATE POLICY files_parent_nursery_rights_boundary ON files AS RESTRICTIVE FOR SELECT
  USING (app.role() IS DISTINCT FROM 'parent' OR (
    (purpose = 'student_photo' AND EXISTS (SELECT 1 FROM students s
      WHERE s.photo_file_id = files.id AND app.parent_student_right(s.id, 'photo')))
    OR (purpose = 'lms_lesson' AND EXISTS (SELECT 1 FROM lms_lessons l WHERE l.pdf_file_id = files.id))
    OR (purpose = 'lms_textbook' AND EXISTS (SELECT 1 FROM lms_textbooks t WHERE t.file_id = files.id))
  ));

REVOKE ALL ON guardian_nursery_rights_versions FROM PUBLIC, app_user, app_readonly;
GRANT SELECT, INSERT ON guardian_nursery_rights_versions TO app_user;
GRANT SELECT ON guardian_nursery_rights_versions TO app_readonly;
REVOKE ALL ON FUNCTION app.guard_guardian_nursery_rights_insert() FROM PUBLIC, app_user, app_readonly;
REVOKE ALL ON FUNCTION app.guardian_nursery_rights_read(uuid, uuid),
  app.parent_student_right(uuid, text), app.guardian_nursery_pickup(uuid, uuid),
  app.staff_student_guardian_link_read(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guardian_nursery_rights_read(uuid, uuid),
  app.parent_student_right(uuid, text), app.guardian_nursery_pickup(uuid, uuid),
  app.staff_student_guardian_link_read(uuid) TO app_user, app_readonly;
