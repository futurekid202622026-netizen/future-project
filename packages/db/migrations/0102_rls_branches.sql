-- 0102 — branches. Only super_admin manages branches; everyone else sees the
-- branches they work in (parents: the branches their children attend).
--
-- Rollback (dev/test only): DROP POLICY ... ON branches; ALTER TABLE branches DISABLE ROW LEVEL SECURITY;

SELECT app.enable_rls('branches');

CREATE POLICY branches_admin ON branches FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

CREATE POLICY branches_staff_read ON branches FOR SELECT
  USING (app.role() IN ('branch_manager', 'accountant', 'teacher') AND id = ANY (app.branch_ids()));

CREATE POLICY branches_parent_read ON branches FOR SELECT
  USING (app.role() = 'parent'
         AND EXISTS (SELECT 1 FROM students s WHERE s.branch_id = branches.id));
