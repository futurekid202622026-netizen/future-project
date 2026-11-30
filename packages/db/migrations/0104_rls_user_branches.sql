-- 0104 — user_branches. Who works where. A manager can only add/remove links for
-- their own branches and only for users they can already see (so a foreign user
-- cannot be "adopted" into the branch to gain control over them).
--
-- Rollback (dev/test only): DROP POLICY ... ON user_branches; ALTER TABLE user_branches DISABLE ROW LEVEL SECURITY;

SELECT app.enable_rls('user_branches');

-- Reads must not reference `users` (users' own policies read this table).
CREATE POLICY user_branches_read_self ON user_branches FOR SELECT
  USING (user_id = app.user_id());

CREATE POLICY user_branches_read_admin ON user_branches FOR SELECT
  USING (app.role() = 'super_admin');

CREATE POLICY user_branches_read_branch_staff ON user_branches FOR SELECT
  USING (app.role() IN ('branch_manager', 'accountant') AND branch_id = ANY (app.branch_ids()));

CREATE POLICY user_branches_write_admin ON user_branches FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

CREATE POLICY user_branches_manager_insert ON user_branches FOR INSERT
  WITH CHECK (app.role() = 'branch_manager'
              AND branch_id = ANY (app.branch_ids())
              AND EXISTS (SELECT 1 FROM users u WHERE u.id = user_branches.user_id AND u.role IN ('teacher', 'accountant')));

CREATE POLICY user_branches_manager_update ON user_branches FOR UPDATE
  USING (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids()))
  WITH CHECK (app.role() = 'branch_manager'
              AND branch_id = ANY (app.branch_ids())
              AND EXISTS (SELECT 1 FROM users u WHERE u.id = user_branches.user_id AND u.role IN ('teacher', 'accountant')));

CREATE POLICY user_branches_manager_delete ON user_branches FOR DELETE
  USING (app.role() = 'branch_manager'
         AND branch_id = ANY (app.branch_ids())
         AND EXISTS (SELECT 1 FROM users u WHERE u.id = user_branches.user_id AND u.role IN ('teacher', 'accountant')));
