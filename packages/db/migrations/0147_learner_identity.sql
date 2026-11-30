-- 0147: one canonical learner identity and a separate live nursery projection.
-- Apply/restore rehearsals run on a disposable clone before any shared database.
-- Existing UUIDs, ledger/attendance FKs, family links and monetary rows stay put.
-- Rollback: restore the pre-0147 clone and reconcile any independent identities
-- created since the snapshot; never drop the live identity schema as a rollback.
-- New canonical API access is super-admin-only until service/family scope exists.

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
    'attendance.read', 'attendance.write', 'attendance.export', 'attendance.scan',
    'attendance.staff.scan', 'teachers.read', 'payroll.read', 'payroll.write',
    'finance.read', 'reports.read', 'lms.read', 'lms.write', 'meetings.read', 'meetings.write',
    'transport.read', 'transport.write', 'files.read', 'files.write', 'roles.manage',
    'learners', 'learners.read', 'learners.write'
  ), false)
$$;

CREATE OR REPLACE FUNCTION app.valid_custom_role_permissions(keys text[], scope_mode text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT coalesce(
    cardinality(keys) <= 128 AND coalesce(array_ndims(keys), 1) = 1
    AND array_position(keys, NULL) IS NULL
    AND cardinality(keys) = (SELECT count(DISTINCT key) FROM unnest(keys) AS key)
    AND NOT EXISTS (SELECT 1 FROM unnest(keys) AS key
      WHERE NOT app.known_permission(key)
        OR key IN ('users', 'permissions', 'branches', 'roles.manage',
                   'learners', 'learners.read', 'learners.write'))
    AND (scope_mode <> 'classes' OR NOT EXISTS (SELECT 1 FROM unnest(keys) AS key
      WHERE key IN ('finance', 'payroll', 'meetings', 'transport', 'attendance.staff.scan')
        OR key LIKE 'finance.%' OR key LIKE 'payroll.%'
        OR key LIKE 'meetings.%' OR key LIKE 'transport.%')),
    false)
$$;

CREATE FUNCTION app.learner_identity_read() RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT coalesce(app.role() = 'super_admin'
    AND app.has_permission('learners') AND app.has_permission('learners.read'), false)
$$;
CREATE FUNCTION app.learner_identity_write() RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT app.learner_identity_read() AND app.has_permission('learners.write')
$$;

CREATE TABLE learners (
  id uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  origin text NOT NULL CHECK (origin IN ('legacy_nursery', 'independent')),
  -- Administrative creation metadata, not service authorization or billing scope.
  registration_branch_id uuid,
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  name_normalized text GENERATED ALWAYS AS (app.normalize_arabic(name)) STORED,
  dob date NOT NULL CHECK (dob >= DATE '0001-01-01'),
  gender text CHECK (gender IN ('boy', 'girl')),
  address text NOT NULL DEFAULT '',
  photo_file_id uuid,
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid, updated_by uuid,
  UNIQUE (organization_id, id),
  CHECK ((origin = 'independent') = (registration_branch_id IS NOT NULL)),
  CHECK (origin <> 'independent' OR photo_file_id IS NULL),
  FOREIGN KEY (organization_id, registration_branch_id)
    REFERENCES branches(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, photo_file_id)
    REFERENCES files(organization_id, id) ON DELETE SET NULL (photo_file_id)
);
CREATE INDEX learners_name_idx ON learners(organization_id, name_normalized, id);

CREATE TABLE nursery_enrollments (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  learner_id uuid NOT NULL,
  legacy_student_id uuid NOT NULL,
  branch_id uuid NOT NULL, class_id uuid,
  status text NOT NULL CHECK (status IN ('active', 'inactive', 'withdrawn')),
  enrollment_date date NOT NULL, withdrawn_on date, deleted_at timestamptz,
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid, updated_by uuid,
  CHECK (id = learner_id AND id = legacy_student_id),
  CHECK ((status = 'withdrawn') = (withdrawn_on IS NOT NULL)),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, learner_id),
  FOREIGN KEY (organization_id, learner_id)
    REFERENCES learners(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, legacy_student_id)
    REFERENCES students(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, branch_id)
    REFERENCES branches(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (class_id, organization_id, branch_id)
    REFERENCES classes(id, organization_id, branch_id) ON DELETE RESTRICT
);
CREATE INDEX nursery_enrollments_branch_idx ON nursery_enrollments(organization_id, branch_id, class_id);

CREATE TABLE learner_identity_commands (
  organization_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  operation_key uuid NOT NULL,
  payload_hash text NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  learner_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  PRIMARY KEY (organization_id, actor_id, operation_key),
  FOREIGN KEY (organization_id, actor_id)
    REFERENCES users(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, learner_id)
    REFERENCES learners(organization_id, id) ON DELETE RESTRICT
);

-- Owner-only backfill. The tables are private until all FORCE policies/grants
-- and the mirror triggers have been installed within this migration transaction.
ALTER TABLE students NO FORCE ROW LEVEL SECURITY;
INSERT INTO learners(id, organization_id, origin, name, dob, gender, address,
  photo_file_id, created_at, updated_at, created_by, updated_by)
SELECT id, organization_id, 'legacy_nursery', name, dob, gender, address,
  photo_file_id, created_at, updated_at, created_by, updated_by FROM students;
INSERT INTO nursery_enrollments(id, organization_id, learner_id, legacy_student_id,
  branch_id, class_id, status, enrollment_date, withdrawn_on, deleted_at,
  created_at, updated_at, created_by, updated_by)
SELECT id, organization_id, id, id, branch_id, class_id, status,
  enrollment_date, withdrawn_on, deleted_at, created_at, updated_at, created_by, updated_by
FROM students;
ALTER TABLE students FORCE ROW LEVEL SECURITY;

-- AFTER INSERT creates the identity before commit. Existing student-dependent
-- FKs remain unchanged; this new backlink is deferred for trigger ordering.
ALTER TABLE students ADD CONSTRAINT students_canonical_learner_fk
  FOREIGN KEY (organization_id, id) REFERENCES learners(organization_id, id)
  DEFERRABLE INITIALLY DEFERRED;

SELECT app.attach_standard_triggers('learners');
SELECT app.attach_standard_triggers('nursery_enrollments');
SELECT app.make_append_only('learner_identity_commands');
SELECT app.enable_rls('learners');
SELECT app.enable_rls('nursery_enrollments');
SELECT app.enable_rls('learner_identity_commands');

CREATE POLICY learner_admin_read ON learners FOR SELECT
  USING (app.learner_identity_read());
CREATE POLICY learner_admin_insert ON learners FOR INSERT
  WITH CHECK (app.learner_identity_write() AND origin = 'independent');
CREATE POLICY learner_admin_update ON learners FOR UPDATE
  USING (app.learner_identity_write()) WITH CHECK (app.learner_identity_write());
CREATE POLICY nursery_admin_read ON nursery_enrollments FOR SELECT
  USING (app.learner_identity_read());
CREATE POLICY learner_commands_admin_read ON learner_identity_commands FOR SELECT
  USING (app.learner_identity_read() AND actor_id = app.user_id());
CREATE POLICY learner_commands_admin_insert ON learner_identity_commands FOR INSERT
  WITH CHECK (app.learner_identity_write() AND actor_id = app.user_id()
    AND EXISTS (SELECT 1 FROM learners l WHERE l.id = learner_id AND l.origin = 'independent'));

-- These grants bind the real owner role, not a client-set application role/GUC.
-- FORCE + tenant_boundary still apply. The definer bridges run only at their
-- exact source tables, with fixed search_path and no runtime EXECUTE privilege.
CREATE POLICY learner_trigger_bridge ON learners FOR ALL TO app_owner
  USING (pg_trigger_depth() > 0) WITH CHECK (pg_trigger_depth() > 0);
CREATE POLICY nursery_trigger_bridge ON nursery_enrollments FOR ALL TO app_owner
  USING (pg_trigger_depth() > 0) WITH CHECK (pg_trigger_depth() > 0);
CREATE POLICY student_identity_bridge_read ON students FOR SELECT TO app_owner
  USING (pg_trigger_depth() > 0);
CREATE POLICY student_identity_bridge_update ON students FOR UPDATE TO app_owner
  USING (pg_trigger_depth() > 0) WITH CHECK (pg_trigger_depth() > 0);

GRANT SELECT, INSERT, UPDATE ON learners TO app_user;
GRANT SELECT ON nursery_enrollments TO app_user;
GRANT SELECT, INSERT ON learner_identity_commands TO app_user;
-- Reporting roles gain no canonical profile or independent identity access.
REVOKE ALL ON learners, nursery_enrollments, learner_identity_commands FROM PUBLIC, app_readonly;

CREATE FUNCTION app.guard_learner_identity() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_RELID <> 'public.learners'::regclass OR TG_LEVEL <> 'ROW'
    OR TG_OP NOT IN ('INSERT', 'UPDATE') THEN
    RAISE EXCEPTION 'invalid learner identity trigger target' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.origin = 'legacy_nursery'
      AND NOT (current_user = 'app_owner' AND pg_trigger_depth() > 1) THEN
      RAISE EXCEPTION 'legacy identity is created only by the student bridge' USING ERRCODE = '42501';
    END IF;
    NEW.revision := 1;
    RETURN NEW;
  END IF;
  IF ROW(NEW.id, NEW.organization_id, NEW.origin, NEW.registration_branch_id)
    IS DISTINCT FROM ROW(OLD.id, OLD.organization_id, OLD.origin, OLD.registration_branch_id) THEN
    RAISE EXCEPTION 'learner identity provenance is immutable' USING ERRCODE = '23514';
  END IF;
  IF ROW(NEW.name, NEW.dob, NEW.gender, NEW.address, NEW.photo_file_id)
    IS DISTINCT FROM ROW(OLD.name, OLD.dob, OLD.gender, OLD.address, OLD.photo_file_id) THEN
    NEW.revision := OLD.revision + 1;
  ELSE
    NEW.revision := OLD.revision;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_learner_identity_guard BEFORE INSERT OR UPDATE ON learners
  FOR EACH ROW EXECUTE FUNCTION app.guard_learner_identity();

CREATE FUNCTION app.guard_nursery_projection() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_RELID <> 'public.nursery_enrollments'::regclass OR TG_LEVEL <> 'ROW'
    OR TG_OP NOT IN ('INSERT', 'UPDATE') OR current_user <> 'app_owner'
    OR pg_trigger_depth() <= 1 THEN
    RAISE EXCEPTION 'nursery projection is written only by the student bridge' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN NEW.revision := 1; RETURN NEW; END IF;
  IF ROW(NEW.id, NEW.organization_id, NEW.learner_id, NEW.legacy_student_id)
    IS DISTINCT FROM ROW(OLD.id, OLD.organization_id, OLD.learner_id, OLD.legacy_student_id) THEN
    RAISE EXCEPTION 'nursery identity links are immutable' USING ERRCODE = '23514';
  END IF;
  NEW.revision := OLD.revision + 1;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_nursery_projection_guard BEFORE INSERT OR UPDATE ON nursery_enrollments
  FOR EACH ROW EXECUTE FUNCTION app.guard_nursery_projection();

CREATE FUNCTION app.sync_guarded_student_learner() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_RELID <> 'public.students'::regclass OR TG_LEVEL <> 'ROW' OR TG_WHEN <> 'AFTER'
    OR TG_OP NOT IN ('INSERT', 'UPDATE') OR NEW.organization_id IS DISTINCT FROM app.org_id() THEN
    RAISE EXCEPTION 'invalid student identity bridge context' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.learners(id, organization_id, origin, name, dob, gender, address,
      photo_file_id, created_at, updated_at, created_by, updated_by)
    VALUES (NEW.id, NEW.organization_id, 'legacy_nursery', NEW.name, NEW.dob, NEW.gender,
      NEW.address, NEW.photo_file_id, NEW.created_at, NEW.updated_at, NEW.created_by, NEW.updated_by);
  ELSE
    IF ROW(OLD.id, OLD.organization_id) IS DISTINCT FROM ROW(NEW.id, NEW.organization_id) THEN
      RAISE EXCEPTION 'legacy learner identity links are immutable' USING ERRCODE = '23514';
    END IF;
    PERFORM 1 FROM public.learners l
      WHERE l.id = NEW.id AND l.organization_id = NEW.organization_id AND l.origin = 'legacy_nursery';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'canonical legacy identity is missing' USING ERRCODE = '23503';
    END IF;
    -- Only fields changed by this legacy statement are authoritative. The
    -- WHERE clause also makes a reflected canonical UPDATE a no-op, not a loop.
    UPDATE public.learners l SET
      name = CASE WHEN OLD.name IS DISTINCT FROM NEW.name THEN NEW.name ELSE l.name END,
      dob = CASE WHEN OLD.dob IS DISTINCT FROM NEW.dob THEN NEW.dob ELSE l.dob END,
      gender = CASE WHEN OLD.gender IS DISTINCT FROM NEW.gender THEN NEW.gender ELSE l.gender END,
      address = CASE WHEN OLD.address IS DISTINCT FROM NEW.address THEN NEW.address ELSE l.address END,
      photo_file_id = CASE WHEN OLD.photo_file_id IS DISTINCT FROM NEW.photo_file_id THEN NEW.photo_file_id ELSE l.photo_file_id END
    WHERE l.id = NEW.id AND l.organization_id = NEW.organization_id AND (
      (OLD.name IS DISTINCT FROM NEW.name AND l.name IS DISTINCT FROM NEW.name)
      OR (OLD.dob IS DISTINCT FROM NEW.dob AND l.dob IS DISTINCT FROM NEW.dob)
      OR (OLD.gender IS DISTINCT FROM NEW.gender AND l.gender IS DISTINCT FROM NEW.gender)
      OR (OLD.address IS DISTINCT FROM NEW.address AND l.address IS DISTINCT FROM NEW.address)
      OR (OLD.photo_file_id IS DISTINCT FROM NEW.photo_file_id AND l.photo_file_id IS DISTINCT FROM NEW.photo_file_id));
  END IF;
  INSERT INTO public.nursery_enrollments(id, organization_id, learner_id, legacy_student_id,
    branch_id, class_id, status, enrollment_date, withdrawn_on, deleted_at,
    created_at, updated_at, created_by, updated_by)
  VALUES (NEW.id, NEW.organization_id, NEW.id, NEW.id, NEW.branch_id, NEW.class_id,
    NEW.status, NEW.enrollment_date, NEW.withdrawn_on, NEW.deleted_at,
    NEW.created_at, NEW.updated_at, NEW.created_by, NEW.updated_by)
  ON CONFLICT (id) DO UPDATE SET
    branch_id = EXCLUDED.branch_id, class_id = EXCLUDED.class_id, status = EXCLUDED.status,
    enrollment_date = EXCLUDED.enrollment_date, withdrawn_on = EXCLUDED.withdrawn_on,
    deleted_at = EXCLUDED.deleted_at
  WHERE ROW(nursery_enrollments.branch_id, nursery_enrollments.class_id, nursery_enrollments.status,
    nursery_enrollments.enrollment_date, nursery_enrollments.withdrawn_on, nursery_enrollments.deleted_at)
    IS DISTINCT FROM ROW(EXCLUDED.branch_id, EXCLUDED.class_id, EXCLUDED.status,
      EXCLUDED.enrollment_date, EXCLUDED.withdrawn_on, EXCLUDED.deleted_at);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app.sync_guarded_student_learner() FROM PUBLIC, app_user, app_readonly;
CREATE TRIGGER trg_canonical_learner_identity AFTER INSERT OR UPDATE ON students
  FOR EACH ROW EXECUTE FUNCTION app.sync_guarded_student_learner();

CREATE FUNCTION app.sync_guarded_learner_student() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_RELID <> 'public.learners'::regclass OR TG_LEVEL <> 'ROW' OR TG_WHEN <> 'AFTER'
    OR TG_OP <> 'UPDATE' OR NEW.organization_id IS DISTINCT FROM app.org_id() THEN
    RAISE EXCEPTION 'invalid canonical identity bridge context' USING ERRCODE = '42501';
  END IF;
  IF NEW.origin = 'legacy_nursery' THEN
    UPDATE public.students s SET
      name = CASE WHEN OLD.name IS DISTINCT FROM NEW.name THEN NEW.name ELSE s.name END,
      dob = CASE WHEN OLD.dob IS DISTINCT FROM NEW.dob THEN NEW.dob ELSE s.dob END,
      gender = CASE WHEN OLD.gender IS DISTINCT FROM NEW.gender THEN NEW.gender ELSE s.gender END,
      address = CASE WHEN OLD.address IS DISTINCT FROM NEW.address THEN NEW.address ELSE s.address END,
      photo_file_id = CASE WHEN OLD.photo_file_id IS DISTINCT FROM NEW.photo_file_id THEN NEW.photo_file_id ELSE s.photo_file_id END
    WHERE s.id = NEW.id AND s.organization_id = NEW.organization_id AND (
      (OLD.name IS DISTINCT FROM NEW.name AND s.name IS DISTINCT FROM NEW.name)
      OR (OLD.dob IS DISTINCT FROM NEW.dob AND s.dob IS DISTINCT FROM NEW.dob)
      OR (OLD.gender IS DISTINCT FROM NEW.gender AND s.gender IS DISTINCT FROM NEW.gender)
      OR (OLD.address IS DISTINCT FROM NEW.address AND s.address IS DISTINCT FROM NEW.address)
      OR (OLD.photo_file_id IS DISTINCT FROM NEW.photo_file_id AND s.photo_file_id IS DISTINCT FROM NEW.photo_file_id));
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app.sync_guarded_learner_student() FROM PUBLIC, app_user, app_readonly;
CREATE TRIGGER trg_legacy_student_identity AFTER UPDATE ON learners
  FOR EACH ROW EXECUTE FUNCTION app.sync_guarded_learner_student();
