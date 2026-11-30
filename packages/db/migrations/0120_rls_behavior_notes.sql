-- 0120 — behavior_notes. Same shape as evaluations: teachers note behavior of the
-- children they can see, managers per branch, parents read their children's.
--
-- Rollback (dev/test only): DROP POLICY ... ON behavior_notes; ALTER TABLE behavior_notes DISABLE ROW LEVEL SECURITY;

SELECT app.enable_rls('behavior_notes');

CREATE POLICY behavior_admin ON behavior_notes FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

CREATE POLICY behavior_manager ON behavior_notes FOR ALL
  USING (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids()))
  WITH CHECK (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids())
              AND app.student_visible(student_id));

CREATE POLICY behavior_teacher ON behavior_notes FOR ALL
  USING (app.role() = 'teacher' AND app.student_visible(student_id))
  WITH CHECK (app.role() = 'teacher' AND branch_id = ANY (app.branch_ids())
              AND app.student_visible(student_id));

CREATE POLICY behavior_parent_read ON behavior_notes FOR SELECT
  USING (app.role() = 'parent' AND student_id = ANY (app.student_ids()) AND deleted_at IS NULL);

CREATE POLICY behavior_delete_restricted ON behavior_notes AS RESTRICTIVE FOR DELETE
  USING (app.role() IN ('super_admin', 'branch_manager'));
