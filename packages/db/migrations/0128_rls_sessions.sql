-- 0128 — sessions (refresh-token families). Before anyone is identified the refresh
-- cookie is looked up by its hash (narrow, read-only policy); everything after that
-- runs as the session's own user. A manager can end the sessions of their own
-- staff (deactivation), the super admin of anyone.
--
-- Rollback (dev/test only): DROP POLICY ... ON sessions; ALTER TABLE sessions DISABLE ROW LEVEL SECURITY;

ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_boundary ON sessions AS RESTRICTIVE FOR ALL
  USING (organization_id = app.org_id()
         OR (app.org_id() IS NULL AND token_hash = app.lookup_token()))
  WITH CHECK (organization_id = app.org_id());

CREATE POLICY sessions_lookup ON sessions FOR SELECT
  USING (token_hash = app.lookup_token());

CREATE POLICY sessions_self ON sessions FOR ALL
  USING (user_id = app.user_id()) WITH CHECK (user_id = app.user_id());

CREATE POLICY sessions_admin ON sessions FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

CREATE POLICY sessions_manager_read ON sessions FOR SELECT
  USING (app.role() = 'branch_manager'
         AND EXISTS (SELECT 1 FROM users u WHERE u.id = sessions.user_id AND u.role IN ('teacher', 'accountant')));

CREATE POLICY sessions_manager_revoke ON sessions FOR UPDATE
  USING (app.role() = 'branch_manager'
         AND EXISTS (SELECT 1 FROM users u WHERE u.id = sessions.user_id AND u.role IN ('teacher', 'accountant')))
  WITH CHECK (app.role() = 'branch_manager'
         AND EXISTS (SELECT 1 FROM users u WHERE u.id = sessions.user_id AND u.role IN ('teacher', 'accountant')));
