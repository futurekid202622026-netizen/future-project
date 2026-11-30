-- 0122 — meetings. Managers schedule for their branches; teachers and parents see
-- the meetings meant for them.
--
-- Rollback (dev/test only): DROP POLICY ... ON meetings; ALTER TABLE meetings DISABLE ROW LEVEL SECURITY;

SELECT app.enable_rls('meetings');

CREATE POLICY meetings_admin ON meetings FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

CREATE POLICY meetings_manager ON meetings FOR ALL
  USING (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids()))
  WITH CHECK (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids()));

CREATE POLICY meetings_teacher_read ON meetings FOR SELECT
  USING (app.role() = 'teacher' AND branch_id = ANY (app.branch_ids())
         AND audience IN ('teachers', 'both') AND deleted_at IS NULL);

CREATE POLICY meetings_parent_read ON meetings FOR SELECT
  USING (app.role() = 'parent' AND audience IN ('parents', 'both') AND deleted_at IS NULL
         AND EXISTS (SELECT 1 FROM students s WHERE s.branch_id = meetings.branch_id));
