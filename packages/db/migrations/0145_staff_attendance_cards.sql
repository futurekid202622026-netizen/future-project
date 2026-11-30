-- 0145: staff ID badges and immutable raw clock events, separate from payroll.
-- Existing staff_attendance rows and salary calculations are deliberately untouched.
-- Rollback: forward fixes on shared databases; disposable test databases may be recreated.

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
    'transport.read', 'transport.write', 'files.read', 'files.write', 'roles.manage'
  ), false)
$$;
CREATE OR REPLACE FUNCTION app.has_permission(permission_key text) RETURNS boolean
LANGUAGE plpgsql STABLE PARALLEL SAFE AS $$
DECLARE permissions jsonb;
BEGIN
  permissions := nullif(current_setting('app.permissions', true), '')::jsonb;
  IF permissions IS NULL OR jsonb_typeof(permissions) <> 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(permissions) > 128 OR EXISTS (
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
    cardinality(keys) <= 128 AND coalesce(array_ndims(keys), 1) = 1
    AND array_position(keys, NULL) IS NULL
    AND cardinality(keys) = (SELECT count(DISTINCT key) FROM unnest(keys) AS key)
    AND NOT EXISTS (SELECT 1 FROM unnest(keys) AS key
      WHERE NOT app.known_permission(key) OR key IN ('users', 'permissions', 'branches', 'roles.manage'))
    AND (scope_mode <> 'classes' OR NOT EXISTS (SELECT 1 FROM unnest(keys) AS key
      WHERE key IN ('finance', 'payroll', 'meetings', 'transport', 'attendance.staff.scan')
        OR key LIKE 'finance.%' OR key LIKE 'payroll.%'
        OR key LIKE 'meetings.%' OR key LIKE 'transport.%')),
    false)
$$;

CREATE FUNCTION app.staff_attendance_manager_scope(branch uuid) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT coalesce(app.has_permission('attendance') AND app.has_permission('attendance.read') AND (
    app.role() = 'super_admin'
    OR (app.role() = 'branch_manager' AND branch = ANY(app.branch_ids()))), false)
$$;
CREATE FUNCTION app.staff_attendance_manager_write_scope(branch uuid) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT app.staff_attendance_manager_scope(branch) AND app.has_permission('attendance.write')
$$;
CREATE FUNCTION app.staff_attendance_scope(branch uuid) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT coalesce(app.staff_attendance_manager_scope(branch)
    OR (app.custom_staff() AND app.scope_mode() = 'branches'
      AND branch = ANY(app.branch_ids()) AND app.has_permission('attendance')
      AND app.has_permission('attendance.staff.scan')), false)
$$;
CREATE FUNCTION app.staff_attendance_write_scope(branch uuid) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT coalesce(app.staff_attendance_manager_write_scope(branch)
    OR (app.custom_staff() AND app.scope_mode()='branches'
      AND branch=ANY(app.branch_ids()) AND app.has_permission('attendance')
      AND app.has_permission('attendance.staff.scan')), false)
$$;

CREATE TABLE attendance_staff_identities (
  id uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  name text NOT NULL,
  role text NOT NULL CHECK (role IN ('super_admin','branch_manager','teacher','accountant','parent','custom_staff')),
  status text NOT NULL CHECK (status IN ('active','inactive')),
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid, updated_by uuid,
  UNIQUE (organization_id,id),
  FOREIGN KEY (organization_id,id) REFERENCES users(organization_id,id) ON DELETE CASCADE
);
CREATE TABLE attendance_staff_branches (
  organization_id uuid NOT NULL,
  user_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  PRIMARY KEY (user_id,branch_id),
  FOREIGN KEY (organization_id,user_id) REFERENCES attendance_staff_identities(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,branch_id) REFERENCES branches(organization_id,id) ON DELETE RESTRICT,
  UNIQUE (organization_id,user_id,branch_id)
);
CREATE INDEX attendance_staff_branches_branch_idx ON attendance_staff_branches(organization_id,branch_id,user_id);
-- Owner-only backfill, restored before this transaction commits.
ALTER TABLE users NO FORCE ROW LEVEL SECURITY;
ALTER TABLE user_branches NO FORCE ROW LEVEL SECURITY;
INSERT INTO attendance_staff_identities(id,organization_id,name,role,status,deleted_at,created_by)
  SELECT id,organization_id,name,role,status,deleted_at,created_by FROM users;
INSERT INTO attendance_staff_branches(organization_id,user_id,branch_id,created_by)
  SELECT organization_id,user_id,branch_id,created_by FROM user_branches;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
ALTER TABLE user_branches FORCE ROW LEVEL SECURITY;
SELECT app.attach_standard_triggers('attendance_staff_identities');
CREATE TRIGGER trg_stamp_creator BEFORE INSERT ON attendance_staff_branches
  FOR EACH ROW EXECUTE FUNCTION app.stamp_creator();
SELECT app.enable_rls('attendance_staff_identities');
SELECT app.enable_rls('attendance_staff_branches');

CREATE FUNCTION app.staff_identity_writer(uid uuid, creator uuid) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT coalesce(app.role() = 'super_admin' OR uid = app.user_id()
    OR (app.role() = 'branch_manager' AND (creator = app.user_id()
      OR EXISTS (SELECT 1 FROM attendance_staff_branches b WHERE b.user_id=uid
        AND b.organization_id=app.org_id() AND b.branch_id=ANY(app.branch_ids())))), false)
$$;
CREATE POLICY staff_identity_read ON attendance_staff_identities FOR SELECT
  USING (app.staff_identity_writer(id,created_by)
    OR (role <> 'parent' AND EXISTS (SELECT 1 FROM attendance_staff_branches b
      WHERE b.user_id=attendance_staff_identities.id AND b.organization_id=attendance_staff_identities.organization_id
        AND app.staff_attendance_scope(b.branch_id))));
CREATE POLICY staff_identity_insert ON attendance_staff_identities FOR INSERT
  WITH CHECK (app.role() IN ('super_admin','branch_manager'));
CREATE POLICY staff_identity_update ON attendance_staff_identities FOR UPDATE
  USING (app.staff_identity_writer(id,created_by)) WITH CHECK (app.staff_identity_writer(id,created_by));
CREATE POLICY staff_identity_delete ON attendance_staff_identities FOR DELETE
  USING (app.staff_identity_writer(id,created_by));
CREATE POLICY staff_branches_read ON attendance_staff_branches FOR SELECT
  USING (user_id=app.user_id() OR app.staff_attendance_scope(branch_id)
    OR app.role()='super_admin' OR (app.role()='branch_manager' AND branch_id=ANY(app.branch_ids())));
CREATE POLICY staff_branches_write ON attendance_staff_branches FOR ALL
  USING (app.role()='super_admin' OR (app.role()='branch_manager' AND branch_id=ANY(app.branch_ids())))
  WITH CHECK (app.role()='super_admin' OR (app.role()='branch_manager' AND branch_id=ANY(app.branch_ids())));
GRANT SELECT,INSERT,UPDATE,DELETE ON attendance_staff_identities,attendance_staff_branches TO app_user;
GRANT SELECT ON attendance_staff_identities,attendance_staff_branches TO app_readonly;

-- The write privileges above serve nested source triggers only, not direct DTO edits.
CREATE FUNCTION app.guard_staff_identity_projection() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'staff attendance identity is maintained by account assignments' USING ERRCODE='restrict_violation';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_projection BEFORE INSERT OR UPDATE OR DELETE ON attendance_staff_identities
  FOR EACH ROW EXECUTE FUNCTION app.guard_staff_identity_projection();
CREATE TRIGGER trg_guard_projection BEFORE INSERT OR UPDATE OR DELETE ON attendance_staff_branches
  FOR EACH ROW EXECUTE FUNCTION app.guard_staff_identity_projection();
CREATE FUNCTION app.sync_staff_attendance_identity() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    UPDATE attendance_staff_identities SET name=NEW.name,role=NEW.role,
      status=NEW.status,deleted_at=NEW.deleted_at WHERE id=NEW.id AND organization_id=NEW.organization_id;
  ELSE
    INSERT INTO attendance_staff_identities(id,organization_id,name,role,status,deleted_at,created_by)
      VALUES (NEW.id,NEW.organization_id,NEW.name,NEW.role,NEW.status,NEW.deleted_at,NEW.created_by);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_staff_attendance_identity AFTER INSERT OR UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION app.sync_staff_attendance_identity();
CREATE FUNCTION app.sync_staff_attendance_branches() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP IN ('DELETE','UPDATE') THEN
    DELETE FROM attendance_staff_branches WHERE organization_id=OLD.organization_id
      AND user_id=OLD.user_id AND branch_id=OLD.branch_id;
  END IF;
  IF TG_OP IN ('INSERT','UPDATE') THEN
    INSERT INTO attendance_staff_branches(organization_id,user_id,branch_id,created_by)
      VALUES (NEW.organization_id,NEW.user_id,NEW.branch_id,NEW.created_by);
    RETURN NEW;
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER trg_staff_attendance_branches AFTER INSERT OR UPDATE OR DELETE ON user_branches
  FOR EACH ROW EXECUTE FUNCTION app.sync_staff_attendance_branches();
CREATE FUNCTION app.lock_staff_attendance_user() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff-attendance:' || OLD.id::text,0));
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_lock_staff_attendance_user BEFORE UPDATE OR DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION app.lock_staff_attendance_user();
CREATE FUNCTION app.lock_staff_attendance_assignment() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE uid uuid;
BEGIN
  FOR uid IN SELECT DISTINCT x FROM unnest(ARRAY[
    CASE WHEN TG_OP <> 'INSERT' THEN OLD.user_id END,
    CASE WHEN TG_OP <> 'DELETE' THEN NEW.user_id END]) x WHERE x IS NOT NULL ORDER BY x
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('staff-attendance:' || uid::text,0));
  END LOOP;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_lock_staff_attendance_assignment BEFORE INSERT OR UPDATE OR DELETE ON user_branches
  FOR EACH ROW EXECUTE FUNCTION app.lock_staff_attendance_assignment();
-- Employee operations acquire the employee lock before this branch lock.
-- Branch mutations acquire only the branch lock, so they never invert that order.
CREATE FUNCTION app.lock_staff_attendance_branch() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff-attendance-branch:' || OLD.id::text,0));
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_lock_staff_attendance_branch BEFORE UPDATE OR DELETE ON branches
  FOR EACH ROW EXECUTE FUNCTION app.lock_staff_attendance_branch();

ALTER TABLE files DROP CONSTRAINT files_purpose_check;
ALTER TABLE files ADD CONSTRAINT files_purpose_check CHECK (purpose IN (
  'student_photo','staff_photo','guardian_id','birth_certificate','payment_receipt',
  'expense_attachment','lms_lesson','lms_textbook'));
CREATE POLICY files_staff_photo_boundary ON files AS RESTRICTIVE FOR ALL
  USING (purpose <> 'staff_photo' OR (app.role() IN ('super_admin','branch_manager')
    AND (app.role()='super_admin' OR branch_id=ANY(app.branch_ids()))))
  WITH CHECK (purpose <> 'staff_photo' OR (app.role() IN ('super_admin','branch_manager')
    AND (app.role()='super_admin' OR branch_id=ANY(app.branch_ids()))
    AND mime IN ('image/jpeg','image/png','image/webp')));

CREATE TABLE staff_badge_profiles (
  organization_id uuid NOT NULL,
  user_id uuid PRIMARY KEY,
  photo_file_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid, updated_by uuid,
  FOREIGN KEY (organization_id,user_id) REFERENCES users(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,photo_file_id) REFERENCES files(organization_id,id) ON DELETE SET NULL (photo_file_id)
);
SELECT app.attach_standard_triggers('staff_badge_profiles');
SELECT app.enable_rls('staff_badge_profiles');
CREATE POLICY staff_badge_manager ON staff_badge_profiles FOR ALL
  USING (EXISTS (SELECT 1 FROM attendance_staff_branches b WHERE b.user_id=staff_badge_profiles.user_id
    AND b.organization_id=staff_badge_profiles.organization_id AND app.staff_attendance_manager_write_scope(b.branch_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM attendance_staff_branches b WHERE b.user_id=staff_badge_profiles.user_id
    AND b.organization_id=staff_badge_profiles.organization_id AND app.staff_attendance_manager_write_scope(b.branch_id)));
CREATE POLICY staff_badge_manager_read ON staff_badge_profiles FOR SELECT
  USING (EXISTS (SELECT 1 FROM attendance_staff_branches b WHERE b.user_id=staff_badge_profiles.user_id
    AND b.organization_id=staff_badge_profiles.organization_id AND app.staff_attendance_manager_scope(b.branch_id)));
GRANT SELECT,INSERT,UPDATE ON staff_badge_profiles TO app_user;
GRANT SELECT ON staff_badge_profiles TO app_readonly;
CREATE FUNCTION app.guard_staff_badge_photo() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff-attendance:' || NEW.user_id::text,0));
  IF NOT EXISTS (SELECT 1 FROM attendance_staff_branches b WHERE b.user_id=NEW.user_id
    AND b.organization_id=NEW.organization_id AND app.staff_attendance_manager_write_scope(b.branch_id)) THEN
    RAISE EXCEPTION 'only a scoped manager may attach a staff photograph' USING ERRCODE='insufficient_privilege';
  END IF;
  IF TG_OP='UPDATE' AND (NEW.user_id,NEW.organization_id) IS DISTINCT FROM (OLD.user_id,OLD.organization_id) THEN
    RAISE EXCEPTION 'a badge photo cannot be transferred' USING ERRCODE='restrict_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM attendance_staff_identities i WHERE i.id=NEW.user_id
    AND i.organization_id=NEW.organization_id AND i.role<>'parent' AND i.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'only staff may have a badge photograph' USING ERRCODE='check_violation';
  END IF;
  IF NEW.photo_file_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM files f JOIN attendance_staff_branches b
      ON b.organization_id=f.organization_id AND b.branch_id=f.branch_id
    WHERE f.id=NEW.photo_file_id AND f.organization_id=NEW.organization_id AND b.user_id=NEW.user_id
      AND f.purpose='staff_photo' AND f.mime IN ('image/jpeg','image/png','image/webp')
      AND f.scan_status IN ('pending','clean') AND f.deleted_at IS NULL
      AND app.staff_attendance_manager_write_scope(f.branch_id)
  ) THEN
    RAISE EXCEPTION 'badge photo must be an image uploaded to an assigned branch' USING ERRCODE='check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_badge_photo BEFORE INSERT OR UPDATE ON staff_badge_profiles
  FOR EACH ROW EXECUTE FUNCTION app.guard_staff_badge_photo();

CREATE TABLE staff_attendance_cards (
  id uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL,
  token_hash text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  issued_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid, updated_by uuid,
  UNIQUE (organization_id,id), UNIQUE (organization_id,id,user_id), UNIQUE (token_hash),
  FOREIGN KEY (organization_id,user_id) REFERENCES users(organization_id,id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX staff_attendance_cards_active_uk ON staff_attendance_cards(organization_id,user_id)
  WHERE revoked_at IS NULL;
SELECT app.attach_standard_triggers('staff_attendance_cards');
SELECT app.enable_rls('staff_attendance_cards');
CREATE POLICY staff_card_read ON staff_attendance_cards FOR SELECT
  USING (EXISTS (SELECT 1 FROM attendance_staff_branches b
    JOIN attendance_staff_identities i ON i.id=b.user_id AND i.organization_id=b.organization_id
    WHERE b.user_id=staff_attendance_cards.user_id AND b.organization_id=staff_attendance_cards.organization_id
      AND i.role<>'parent' AND app.staff_attendance_scope(b.branch_id)));
CREATE POLICY staff_card_write ON staff_attendance_cards FOR ALL
  USING (EXISTS (SELECT 1 FROM attendance_staff_branches b WHERE b.user_id=staff_attendance_cards.user_id
    AND b.organization_id=staff_attendance_cards.organization_id AND app.staff_attendance_manager_write_scope(b.branch_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM attendance_staff_branches b WHERE b.user_id=staff_attendance_cards.user_id
    AND b.organization_id=staff_attendance_cards.organization_id AND app.staff_attendance_manager_write_scope(b.branch_id)));
GRANT SELECT,INSERT,UPDATE ON staff_attendance_cards TO app_user;
GRANT SELECT ON staff_attendance_cards TO app_readonly;
CREATE FUNCTION app.guard_staff_attendance_card() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff-attendance:' || NEW.user_id::text,0));
  IF TG_OP='UPDATE' THEN
    IF (NEW.id,NEW.organization_id,NEW.user_id,NEW.token_hash,NEW.issued_at)
      IS DISTINCT FROM (OLD.id,OLD.organization_id,OLD.user_id,OLD.token_hash,OLD.issued_at)
      OR OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL THEN
      RAISE EXCEPTION 'an issued badge may only be revoked' USING ERRCODE='restrict_violation';
    END IF;
    NEW.revoked_at:=clock_timestamp();
  ELSE
    IF NOT EXISTS (SELECT 1 FROM attendance_staff_identities i WHERE i.id=NEW.user_id
      AND i.organization_id=NEW.organization_id AND i.role<>'parent' AND i.status='active' AND i.deleted_at IS NULL) THEN
      RAISE EXCEPTION 'only active staff may receive a badge' USING ERRCODE='check_violation';
    END IF;
    NEW.issued_at:=clock_timestamp();
    IF NEW.revoked_at IS NOT NULL THEN
      RAISE EXCEPTION 'a new badge must be active' USING ERRCODE='check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_staff_card BEFORE INSERT OR UPDATE ON staff_attendance_cards
  FOR EACH ROW EXECUTE FUNCTION app.guard_staff_attendance_card();

CREATE TABLE staff_attendance_movements (
  id uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  branch_id uuid NOT NULL,
  user_id uuid NOT NULL,
  work_date date NOT NULL,
  direction text NOT NULL CHECK (direction IN ('check_in','check_out')),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL CHECK (source IN ('qr','nfc','usb','review')),
  review_reason text,
  card_id uuid NOT NULL,
  session_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  UNIQUE (organization_id,id), UNIQUE (organization_id,user_id,work_date,direction),
  CHECK ((direction='check_in')=(session_id=id)),
  CHECK ((source='review' AND direction='check_out' AND review_reason IS NOT NULL AND length(btrim(review_reason)) BETWEEN 5 AND 1000)
    OR (source<>'review' AND review_reason IS NULL)),
  FOREIGN KEY (organization_id,branch_id) REFERENCES branches(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,user_id) REFERENCES users(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,actor_id) REFERENCES users(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,card_id,user_id) REFERENCES staff_attendance_cards(organization_id,id,user_id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,session_id) REFERENCES staff_attendance_movements(organization_id,id) ON DELETE RESTRICT
);
CREATE INDEX staff_attendance_movements_branch_date_idx ON staff_attendance_movements(organization_id,branch_id,work_date,id);
CREATE INDEX staff_attendance_movements_user_session_idx ON staff_attendance_movements(organization_id,user_id,session_id,direction);
SELECT app.make_append_only('staff_attendance_movements');
SELECT app.enable_rls('staff_attendance_movements');
CREATE POLICY staff_movement_read ON staff_attendance_movements FOR SELECT
  USING (user_id=app.user_id() OR app.staff_attendance_scope(branch_id));
CREATE POLICY staff_movement_insert ON staff_attendance_movements FOR INSERT
  WITH CHECK (app.staff_attendance_write_scope(branch_id) AND actor_id=app.user_id());
GRANT SELECT,INSERT ON staff_attendance_movements TO app_user;
GRANT SELECT ON staff_attendance_movements TO app_readonly;

-- One global current-session row closes the RLS visibility gap across branches.
-- It contains no history or account details and can only be changed by event triggers.
CREATE TABLE staff_attendance_open_sessions (
  organization_id uuid NOT NULL,
  user_id uuid PRIMARY KEY,
  session_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  work_date date NOT NULL,
  check_in timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  FOREIGN KEY (organization_id,user_id) REFERENCES users(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,session_id) REFERENCES staff_attendance_movements(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,branch_id) REFERENCES branches(organization_id,id) ON DELETE RESTRICT
);
CREATE TRIGGER trg_stamp_creator BEFORE INSERT ON staff_attendance_open_sessions
  FOR EACH ROW EXECUTE FUNCTION app.stamp_creator();
CREATE TRIGGER trg_guard_projection BEFORE INSERT OR UPDATE OR DELETE ON staff_attendance_open_sessions
  FOR EACH ROW EXECUTE FUNCTION app.guard_staff_identity_projection();
SELECT app.enable_rls('staff_attendance_open_sessions');
CREATE POLICY staff_open_session_read ON staff_attendance_open_sessions FOR SELECT
  USING (user_id=app.user_id() OR app.staff_attendance_manager_scope(branch_id)
    OR EXISTS (SELECT 1 FROM attendance_staff_branches b
    WHERE b.user_id=staff_attendance_open_sessions.user_id
      AND b.organization_id=staff_attendance_open_sessions.organization_id
      AND app.staff_attendance_scope(b.branch_id)));
CREATE POLICY staff_open_session_write ON staff_attendance_open_sessions FOR ALL
  USING (app.staff_attendance_manager_write_scope(branch_id)
    OR EXISTS (SELECT 1 FROM attendance_staff_branches b
    WHERE b.user_id=staff_attendance_open_sessions.user_id
      AND b.organization_id=staff_attendance_open_sessions.organization_id
      AND app.staff_attendance_write_scope(b.branch_id)))
  WITH CHECK (app.staff_attendance_manager_write_scope(branch_id)
    OR EXISTS (SELECT 1 FROM attendance_staff_branches b
    WHERE b.user_id=staff_attendance_open_sessions.user_id
      AND b.organization_id=staff_attendance_open_sessions.organization_id
      AND app.staff_attendance_write_scope(b.branch_id)));
GRANT SELECT,INSERT,DELETE ON staff_attendance_open_sessions TO app_user;
GRANT SELECT ON staff_attendance_open_sessions TO app_readonly;

CREATE FUNCTION app.guard_staff_attendance_movement() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE entered staff_attendance_open_sessions; org_timezone text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff-attendance:' || NEW.user_id::text,0));
  PERFORM pg_advisory_xact_lock(hashtextextended('staff-attendance-branch:' || NEW.branch_id::text,0));
  NEW.recorded_at:=clock_timestamp();
  NEW.actor_id:=app.user_id();
  IF NEW.source='review' THEN
    IF NOT app.staff_attendance_manager_write_scope(NEW.branch_id) THEN
      RAISE EXCEPTION 'only a scoped manager may review a clock session' USING ERRCODE='insufficient_privilege';
    END IF;
    IF NEW.direction<>'check_out' OR NEW.review_reason IS NULL
      OR length(btrim(NEW.review_reason)) NOT BETWEEN 5 AND 1000 THEN
      RAISE EXCEPTION 'a review requires clock-out and a reason' USING ERRCODE='check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM staff_attendance_movements i WHERE i.id=NEW.session_id
      AND i.organization_id=NEW.organization_id AND i.user_id=NEW.user_id
      AND i.branch_id=NEW.branch_id AND i.direction='check_in' AND i.card_id=NEW.card_id) THEN
      RAISE EXCEPTION 'a review must use the original session badge' USING ERRCODE='check_violation';
    END IF;
    NEW.review_reason:=btrim(NEW.review_reason);
  ELSIF NOT EXISTS (SELECT 1 FROM attendance_staff_identities i
    JOIN attendance_staff_branches b ON b.user_id=i.id AND b.organization_id=i.organization_id
    JOIN branches br ON br.id=b.branch_id AND br.organization_id=b.organization_id
    WHERE i.id=NEW.user_id AND i.organization_id=NEW.organization_id AND b.branch_id=NEW.branch_id
      AND i.role<>'parent' AND i.status='active' AND i.deleted_at IS NULL
      AND br.status='active' AND br.deleted_at IS NULL
      AND app.staff_attendance_write_scope(b.branch_id)) OR NOT EXISTS (
    SELECT 1 FROM staff_attendance_cards c WHERE c.id=NEW.card_id AND c.organization_id=NEW.organization_id
      AND c.user_id=NEW.user_id AND c.revoked_at IS NULL
  ) THEN
    RAISE EXCEPTION 'clock event requires active staff, assigned branch and badge' USING ERRCODE='check_violation';
  END IF;
  IF NEW.direction='check_in' THEN
    IF EXISTS (SELECT 1 FROM staff_attendance_open_sessions i WHERE i.user_id=NEW.user_id
      AND i.organization_id=NEW.organization_id) THEN
      RAISE EXCEPTION 'staff already has an open clock session' USING ERRCODE='restrict_violation';
    END IF;
    SELECT timezone INTO org_timezone FROM organizations WHERE id=NEW.organization_id;
    NEW.work_date:=(NEW.recorded_at AT TIME ZONE org_timezone)::date;
    NEW.session_id:=NEW.id;
  ELSE
    SELECT * INTO entered FROM staff_attendance_open_sessions i WHERE i.session_id=NEW.session_id
      AND i.organization_id=NEW.organization_id AND i.user_id=NEW.user_id
      AND i.branch_id=NEW.branch_id;
    IF NOT FOUND OR NEW.recorded_at < entered.check_in THEN
      RAISE EXCEPTION 'clock-out requires an open clock-in from the same branch' USING ERRCODE='restrict_violation';
    END IF;
    NEW.work_date:=entered.work_date;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_staff_movement BEFORE INSERT ON staff_attendance_movements
  FOR EACH ROW EXECUTE FUNCTION app.guard_staff_attendance_movement();
CREATE FUNCTION app.sync_staff_attendance_open_session() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF NEW.direction='check_in' THEN
    INSERT INTO staff_attendance_open_sessions(organization_id,user_id,session_id,branch_id,work_date,check_in)
      VALUES (NEW.organization_id,NEW.user_id,NEW.id,NEW.branch_id,NEW.work_date,NEW.recorded_at);
  ELSE
    DELETE FROM staff_attendance_open_sessions WHERE user_id=NEW.user_id
      AND organization_id=NEW.organization_id AND session_id=NEW.session_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_staff_open_session AFTER INSERT ON staff_attendance_movements
  FOR EACH ROW EXECUTE FUNCTION app.sync_staff_attendance_open_session();

-- Preserve historical names after a staff member is transferred to another branch.
CREATE POLICY staff_identity_history ON attendance_staff_identities FOR SELECT
  USING (EXISTS (SELECT 1 FROM staff_attendance_movements m WHERE m.user_id=attendance_staff_identities.id
    AND m.organization_id=attendance_staff_identities.organization_id AND app.staff_attendance_scope(m.branch_id)));
