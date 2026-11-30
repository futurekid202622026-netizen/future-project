-- 0144: revocable student attendance cards and a minimal identity projection.
-- No student profile SELECT grant and no SECURITY DEFINER bypass are introduced.
-- Rollback: shared databases use forward fixes; guarded disposable test DBs may be recreated.

CREATE OR REPLACE FUNCTION app.known_permission(permission_key text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT coalesce(permission_key IN (
    'dashboard', 'users', 'permissions', 'branches', 'classes', 'students', 'attendance',
    'teachers', 'payroll', 'finance', 'reports', 'lms', 'meetings', 'transport',
    'finance.collect', 'finance.issue', 'finance.credit', 'finance.reverse',
    'finance.expenses', 'finance.expenses.reverse', 'finance.receipts', 'finance.export',
    'classes.read', 'classes.write', 'students.read', 'students.write',
    'students.guardians.read', 'students.guardians.write',
    'students.enrollment.read', 'students.enrollment.write',
    'students.health.read', 'students.health.write',
    'students.identity.read', 'students.identity.write',
    'students.pickup.read', 'students.pickup.write',
    'students.documents.read', 'students.documents.write', 'students.export',
    'attendance.read', 'attendance.write', 'attendance.export', 'attendance.scan', 'teachers.read',
    'payroll.read', 'payroll.write', 'finance.read', 'reports.read',
    'lms.read', 'lms.write', 'meetings.read', 'meetings.write',
    'transport.read', 'transport.write', 'files.read', 'files.write', 'roles.manage'
  ), false)
$$;
CREATE OR REPLACE FUNCTION app.has_permission(permission_key text) RETURNS boolean
LANGUAGE plpgsql STABLE PARALLEL SAFE AS $$
DECLARE permissions jsonb;
BEGIN
  permissions := nullif(current_setting('app.permissions', true), '')::jsonb;
  IF permissions IS NULL OR jsonb_typeof(permissions) <> 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(permissions) > 64 OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(permissions) element
    WHERE jsonb_typeof(element) <> 'string' OR NOT app.known_permission(element #>> '{}')
  ) THEN RETURN false; END IF;
  IF app.role() = 'custom_staff' AND NOT EXISTS (
    SELECT 1 FROM organization_roles r WHERE r.id = app.custom_role_id() AND r.status = 'active'
      AND (permission_key = 'dashboard' OR permission_key = ANY(r.permissions))
  ) THEN RETURN false; END IF;
  RETURN permissions ? permission_key;
EXCEPTION WHEN invalid_text_representation THEN RETURN false;
END $$;
CREATE OR REPLACE FUNCTION app.valid_custom_role_permissions(keys text[], scope_mode text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT coalesce(
    cardinality(keys) <= 64 AND coalesce(array_ndims(keys), 1) = 1
    AND array_position(keys, NULL) IS NULL
    AND cardinality(keys) = (SELECT count(DISTINCT key) FROM unnest(keys) AS key)
    AND NOT EXISTS (SELECT 1 FROM unnest(keys) AS key
      WHERE NOT app.known_permission(key) OR key IN ('users', 'permissions', 'branches', 'roles.manage'))
    AND (scope_mode <> 'classes' OR NOT EXISTS (SELECT 1 FROM unnest(keys) AS key
      WHERE key IN ('finance', 'payroll', 'meetings', 'transport')
        OR key LIKE 'finance.%' OR key LIKE 'payroll.%'
        OR key LIKE 'meetings.%' OR key LIKE 'transport.%')),
    false)
$$;

CREATE FUNCTION app.attendance_scope(branch uuid, class uuid) RETURNS boolean
LANGUAGE plpgsql STABLE PARALLEL SAFE AS $$
BEGIN
  IF app.role() = 'super_admin' THEN RETURN app.has_permission('attendance'); END IF;
  IF app.role() = 'branch_manager' THEN
    RETURN coalesce(app.has_permission('attendance') AND branch = ANY(app.branch_ids()), false);
  END IF;
  IF app.role() = 'teacher' THEN
    RETURN coalesce(app.has_permission('attendance') AND class = ANY(app.class_ids()), false);
  END IF;
  IF app.role() IS DISTINCT FROM 'custom_staff' THEN RETURN false; END IF;
  RETURN coalesce(app.custom_scope(branch, class) AND app.has_permission('attendance')
    AND app.has_permission('classes') AND app.has_permission('classes.read')
    AND (app.has_permission('attendance.read') OR app.has_permission('attendance.scan')), false);
END $$;
CREATE POLICY custom_scan_read ON student_attendance FOR SELECT
  USING (app.custom_can('attendance', 'attendance.scan') AND app.attendance_scope(branch_id, class_id));
CREATE POLICY custom_scan_insert ON student_attendance FOR INSERT
  WITH CHECK (app.custom_can('attendance', 'attendance.scan') AND app.attendance_scope(branch_id, class_id));
CREATE POLICY custom_scan_update ON student_attendance FOR UPDATE
  USING (app.custom_can('attendance', 'attendance.scan') AND app.attendance_scope(branch_id, class_id))
  WITH CHECK (app.custom_can('attendance', 'attendance.scan') AND app.attendance_scope(branch_id, class_id));

CREATE TABLE attendance_student_identities (
  id uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  branch_id uuid NOT NULL,
  class_id uuid,
  name text NOT NULL,
  status text NOT NULL CHECK (status IN ('active', 'inactive', 'withdrawn')),
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid, updated_by uuid,
  UNIQUE (organization_id, id),
  FOREIGN KEY (organization_id, id) REFERENCES students(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX attendance_student_identities_class_idx ON attendance_student_identities(organization_id, class_id);
SELECT app.attach_standard_triggers('attendance_student_identities');
-- Owner-only backfill; FORCE is restored in this transaction before commit.
ALTER TABLE students NO FORCE ROW LEVEL SECURITY;
INSERT INTO attendance_student_identities (id, organization_id, branch_id, class_id, name, status, deleted_at)
SELECT id, organization_id, branch_id, class_id, name, status, deleted_at FROM students;
ALTER TABLE students FORCE ROW LEVEL SECURITY;
SELECT app.enable_rls('attendance_student_identities');
CREATE FUNCTION app.attendance_identity_writer(branch uuid, class uuid) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT coalesce(app.role() = 'super_admin'
    OR (app.role() = 'branch_manager' AND branch = ANY(app.branch_ids()))
    OR (app.custom_scope(branch, class) AND app.custom_child_can('students.read')
      AND app.has_permission('students.write')), false)
$$;
-- Keep the historical subquery behind an early return. Most rows are current
-- members; expanding this policy into large report joins needlessly rescans
-- the partitioned attendance history even for a current-scope administrator.
CREATE FUNCTION app.attendance_identity_visible(student uuid, branch uuid, class uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS $$
BEGIN
  IF app.attendance_identity_writer(branch, class) OR app.attendance_scope(branch, class) THEN
    RETURN true;
  END IF;
  IF NOT ((app.role() IN ('super_admin', 'branch_manager', 'teacher') AND app.has_permission('attendance'))
    OR app.custom_can('attendance', 'attendance.read')) THEN RETURN false; END IF;
  RETURN EXISTS (SELECT 1 FROM student_attendance a
    WHERE a.student_id = student AND a.organization_id = app.org_id());
END $$;
CREATE POLICY attendance_identity_read ON attendance_student_identities FOR SELECT
  USING (app.attendance_identity_visible(id, branch_id, class_id));
CREATE POLICY attendance_identity_write ON attendance_student_identities FOR ALL
  USING (app.attendance_identity_writer(branch_id, class_id))
  WITH CHECK (app.attendance_identity_writer(branch_id, class_id));
GRANT SELECT, INSERT, UPDATE, DELETE ON attendance_student_identities TO app_user;
GRANT SELECT ON attendance_student_identities TO app_readonly;
CREATE FUNCTION app.sync_attendance_identity() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO attendance_student_identities(id, organization_id, branch_id, class_id, name, status, deleted_at)
    VALUES (NEW.id, NEW.organization_id, NEW.branch_id, NEW.class_id, NEW.name, NEW.status, NEW.deleted_at)
  ON CONFLICT (id) DO UPDATE SET branch_id = EXCLUDED.branch_id, class_id = EXCLUDED.class_id,
    name = EXCLUDED.name, status = EXCLUDED.status, deleted_at = EXCLUDED.deleted_at;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_attendance_identity AFTER INSERT OR UPDATE ON students
  FOR EACH ROW EXECUTE FUNCTION app.sync_attendance_identity();
-- Runtime soft mutations share the scanner locks. A scan never records against
-- a status/assignment/class that changed while it was preparing its transaction.
CREATE FUNCTION app.lock_student_attendance_identity() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('attendance-card:' || OLD.id::text, 0));
  RETURN NEW;
END $$;
CREATE TRIGGER trg_lock_student_attendance_identity BEFORE UPDATE ON students
  FOR EACH ROW EXECUTE FUNCTION app.lock_student_attendance_identity();
CREATE FUNCTION app.lock_attendance_class() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('attendance-class:' || OLD.id::text, 0));
  RETURN NEW;
END $$;
CREATE TRIGGER trg_lock_attendance_class BEFORE UPDATE ON classes
  FOR EACH ROW EXECUTE FUNCTION app.lock_attendance_class();
CREATE FUNCTION app.attendance_students()
RETURNS TABLE ("studentId" uuid, "studentName" text, "branchId" uuid, "classId" uuid,
  "className" text, status text, "deletedAt" timestamptz)
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT i.id, i.name, i.branch_id, i.class_id, c.name, i.status, i.deleted_at
  FROM attendance_student_identities i LEFT JOIN classes c ON c.id = i.class_id
    AND c.organization_id = i.organization_id
$$;

CREATE TABLE student_attendance_cards (
  id uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL,
  token_hash text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  issued_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid, updated_by uuid,
  UNIQUE (organization_id, id), UNIQUE (token_hash),
  FOREIGN KEY (organization_id, student_id) REFERENCES students(organization_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX student_attendance_cards_active_uk ON student_attendance_cards(organization_id, student_id)
  WHERE revoked_at IS NULL;
SELECT app.attach_standard_triggers('student_attendance_cards');
SELECT app.enable_rls('student_attendance_cards');
CREATE POLICY attendance_card_read ON student_attendance_cards FOR SELECT
  USING (EXISTS (SELECT 1 FROM attendance_student_identities i WHERE i.id = student_id
    AND i.organization_id = student_attendance_cards.organization_id AND app.attendance_scope(i.branch_id, i.class_id)));
CREATE POLICY attendance_card_write ON student_attendance_cards FOR ALL
  USING (app.role() IN ('super_admin', 'branch_manager') AND app.has_permission('attendance')
    AND EXISTS (SELECT 1 FROM attendance_student_identities i WHERE i.id = student_id
      AND i.organization_id = student_attendance_cards.organization_id AND app.attendance_scope(i.branch_id, i.class_id)))
  WITH CHECK (app.role() IN ('super_admin', 'branch_manager') AND app.has_permission('attendance')
    AND EXISTS (SELECT 1 FROM attendance_student_identities i WHERE i.id = student_id
      AND i.organization_id = student_attendance_cards.organization_id AND app.attendance_scope(i.branch_id, i.class_id)));
GRANT SELECT, INSERT, UPDATE ON student_attendance_cards TO app_user;
GRANT SELECT ON student_attendance_cards TO app_readonly;
