-- 0103 — users. The account-takeover findings (C2) are closed here, in the database:
--   * a branch manager only ever sees and edits teachers/accountants of their own
--     branches (plus parent accounts of children in them), and cannot create or
--     promote anyone to manager/super_admin;
--   * nobody can change their own role;
--   * a manager cannot attach a foreign user to their branch to "adopt" them
--     (see user_branches: the target must already be visible to the manager).
--
-- Rollback (dev/test only): DROP POLICY ... ON users; ALTER TABLE users DISABLE ROW LEVEL SECURITY;
--   DROP FUNCTION app.parent_user_in_my_branches(uuid), app.guard_user_update();

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;

-- Organization boundary, with two narrow pre-context exceptions used while a
-- request is being authenticated: the account itself (known user id) and the
-- sign-in lookup (known identifier). Neither works once an organization is set
-- for a different one.
CREATE POLICY tenant_boundary ON users AS RESTRICTIVE FOR ALL
  USING (
    organization_id = app.org_id()
    OR (app.org_id() IS NULL AND (
          id = app.user_id()
          OR (app.login_identifier() IS NOT NULL
              AND (email = app.login_identifier() OR phone_e164 = app.login_identifier()))))
  )
  WITH CHECK (organization_id = app.org_id());

-- Parent accounts of children in my branches (used by the policy below). Runs as
-- the caller, so it only sees what the caller's role may see.
CREATE FUNCTION app.parent_user_in_my_branches(uid uuid) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT EXISTS (
    SELECT 1
    FROM guardians g
    JOIN student_guardians sg ON sg.guardian_id = g.id
    JOIN students s ON s.id = sg.student_id
    WHERE g.user_id = uid
  )
$$;

CREATE POLICY users_admin ON users FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

CREATE POLICY users_self_read ON users FOR SELECT
  USING (id = app.user_id());

CREATE POLICY users_self_update ON users FOR UPDATE
  USING (id = app.user_id()) WITH CHECK (id = app.user_id());

-- Sign-in: the lookup context exposes only the matching, non-deleted account.
CREATE POLICY users_login_lookup ON users FOR SELECT
  USING (app.login_identifier() IS NOT NULL
         AND deleted_at IS NULL
         AND (email = app.login_identifier() OR phone_e164 = app.login_identifier()));

CREATE POLICY users_manager_staff ON users FOR ALL
  USING (app.role() = 'branch_manager'
         AND role IN ('teacher', 'accountant')
         AND (app.staff_in_my_branches(id) OR created_by = app.user_id()))
  WITH CHECK (app.role() = 'branch_manager' AND role IN ('teacher', 'accountant'));

CREATE POLICY users_manager_parents ON users FOR ALL
  USING (app.role() = 'branch_manager'
         AND role = 'parent'
         AND (created_by = app.user_id() OR app.parent_user_in_my_branches(id)))
  WITH CHECK (app.role() = 'branch_manager' AND role = 'parent');

-- Accountants read the staff of their branches (payroll).
CREATE POLICY users_accountant_read ON users FOR SELECT
  USING (app.role() = 'accountant'
         AND role IN ('teacher', 'accountant', 'branch_manager')
         AND app.staff_in_my_branches(id));

-- Roles and tenancy never change through a normal update.
CREATE FUNCTION app.guard_user_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
    RAISE EXCEPTION 'a user cannot be moved to another organization' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.role IS DISTINCT FROM OLD.role AND OLD.id = app.user_id() THEN
    RAISE EXCEPTION 'you cannot change your own role' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.role IS DISTINCT FROM OLD.role AND app.role() IS DISTINCT FROM 'super_admin'
     AND (OLD.role IN ('branch_manager', 'super_admin', 'parent') OR NEW.role IN ('branch_manager', 'super_admin', 'parent')) THEN
    RAISE EXCEPTION 'only a super admin can change a user to or from this role' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER trg_guard_update BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION app.guard_user_update();
