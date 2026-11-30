-- 0105 — user_permission_overrides. A manager adjusts the permissions of their
-- own teachers/accountants but can never touch the locked keys (branches, users,
-- permissions), as in the legacy permission model.
--
-- Rollback (dev/test only): DROP POLICY ... ON user_permission_overrides; ALTER TABLE ... DISABLE ROW LEVEL SECURITY;

SELECT app.enable_rls('user_permission_overrides');

CREATE POLICY overrides_admin ON user_permission_overrides FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

CREATE POLICY overrides_self_read ON user_permission_overrides FOR SELECT
  USING (user_id = app.user_id());

CREATE POLICY overrides_manager ON user_permission_overrides FOR ALL
  USING (app.role() = 'branch_manager'
         AND permission NOT IN ('branches', 'users', 'permissions')
         AND EXISTS (SELECT 1 FROM users u WHERE u.id = user_permission_overrides.user_id AND u.role IN ('teacher', 'accountant')))
  WITH CHECK (app.role() = 'branch_manager'
         AND permission NOT IN ('branches', 'users', 'permissions')
         AND EXISTS (SELECT 1 FROM users u WHERE u.id = user_permission_overrides.user_id AND u.role IN ('teacher', 'accountant')));
