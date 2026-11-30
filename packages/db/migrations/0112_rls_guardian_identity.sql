-- 0112 — guardian_identity (encrypted national id, ID-card images). Admin and the
-- branch manager only: not accountants, not teachers, not parents.
--
-- Rollback (dev/test only): DROP POLICY ... ON guardian_identity; ALTER TABLE guardian_identity DISABLE ROW LEVEL SECURITY;

SELECT app.enable_rls('guardian_identity');

CREATE POLICY guardian_identity_admin ON guardian_identity FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

CREATE POLICY guardian_identity_manager ON guardian_identity FOR ALL
  USING (app.role() = 'branch_manager' AND app.guardian_visible(guardian_id))
  WITH CHECK (app.role() = 'branch_manager' AND app.guardian_visible(guardian_id));
