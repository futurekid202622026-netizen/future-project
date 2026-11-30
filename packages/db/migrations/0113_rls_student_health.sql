-- 0113 — student_health (encrypted). Admin and manager manage it; the teacher of
-- the child's class can read it (allergies matter in the classroom); nobody else.
--
-- Rollback (dev/test only): DROP POLICY ... ON student_health; ALTER TABLE student_health DISABLE ROW LEVEL SECURITY;

SELECT app.enable_rls('student_health');

CREATE POLICY student_health_admin ON student_health FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

CREATE POLICY student_health_manager ON student_health FOR ALL
  USING (app.role() = 'branch_manager' AND app.student_visible(student_id))
  WITH CHECK (app.role() = 'branch_manager' AND app.student_visible(student_id));

CREATE POLICY student_health_teacher_read ON student_health FOR SELECT
  USING (app.role() = 'teacher' AND app.student_visible(student_id));
