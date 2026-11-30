-- 0126 — audit_logs. Anyone with an organization context can append an entry about
-- their own actions (or an anonymous one, e.g. a failed sign-in); only the super
-- admin (all) and branch managers (their branches) can read. No one updates or
-- deletes (grants, trigger and absence of policies).
--
-- Rollback (dev/test only): DROP POLICY ... ON audit_logs; ALTER TABLE audit_logs DISABLE ROW LEVEL SECURITY;

SELECT app.enable_rls('audit_logs');

CREATE POLICY audit_append ON audit_logs FOR INSERT
  WITH CHECK (actor_user_id IS NOT DISTINCT FROM app.user_id());

CREATE POLICY audit_read_admin ON audit_logs FOR SELECT
  USING (app.role() = 'super_admin');

CREATE POLICY audit_read_manager ON audit_logs FOR SELECT
  USING (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids()));
