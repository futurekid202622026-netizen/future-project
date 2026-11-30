-- 0119 — evaluations and their scores. Teachers evaluate the children they can see
-- (their classes); managers their branches; parents read their children's.
--
-- Rollback (dev/test only): DROP POLICY ... ON evaluations, evaluation_scores; ... DISABLE ROW LEVEL SECURITY;

SELECT app.enable_rls('evaluations');

CREATE POLICY evaluations_admin ON evaluations FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

CREATE POLICY evaluations_manager ON evaluations FOR ALL
  USING (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids()))
  WITH CHECK (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids())
              AND app.student_visible(student_id));

CREATE POLICY evaluations_teacher ON evaluations FOR ALL
  USING (app.role() = 'teacher' AND app.student_visible(student_id))
  WITH CHECK (app.role() = 'teacher' AND branch_id = ANY (app.branch_ids())
              AND app.student_visible(student_id));

CREATE POLICY evaluations_parent_read ON evaluations FOR SELECT
  USING (app.role() = 'parent' AND student_id = ANY (app.student_ids()) AND deleted_at IS NULL);

CREATE POLICY evaluations_delete_restricted ON evaluations AS RESTRICTIVE FOR DELETE
  USING (app.role() IN ('super_admin', 'branch_manager'));

-- Scores inherit the visibility of their evaluation.
SELECT app.enable_rls('evaluation_scores');

CREATE POLICY scores_via_evaluation ON evaluation_scores FOR ALL
  USING (app.role() IN ('super_admin', 'branch_manager', 'teacher', 'parent')
         AND EXISTS (SELECT 1 FROM evaluations e WHERE e.id = evaluation_scores.evaluation_id))
  WITH CHECK (app.role() IN ('super_admin', 'branch_manager', 'teacher')
         AND EXISTS (SELECT 1 FROM evaluations e WHERE e.id = evaluation_scores.evaluation_id));

-- Parents read scores but never write or delete them (INSERT/UPDATE are already
-- excluded by the WITH CHECK above; DELETE has no WITH CHECK, hence this policy).
CREATE POLICY scores_delete_restricted ON evaluation_scores AS RESTRICTIVE FOR DELETE
  USING (app.role() IN ('super_admin', 'branch_manager', 'teacher'));
