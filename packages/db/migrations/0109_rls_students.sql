-- 0109 — students. The reference table most other policies are built on.
--   super_admin  everything in the organization
--   manager      read/write students of their branches
--   accountant   read students of their branches (billing)
--   teacher      read students of the classes they teach
--   parent       read their own (active-linked) children
--
-- Rollback (dev/test only): DROP POLICY ... ON students; ALTER TABLE students DISABLE ROW LEVEL SECURITY;

SELECT app.enable_rls('students');

CREATE POLICY students_admin ON students FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

CREATE POLICY students_manager ON students FOR ALL
  USING (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids()))
  WITH CHECK (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids()));

CREATE POLICY students_accountant_read ON students FOR SELECT
  USING (app.role() = 'accountant' AND branch_id = ANY (app.branch_ids()));

CREATE POLICY students_teacher_read ON students FOR SELECT
  USING (app.role() = 'teacher' AND class_id = ANY (app.class_ids()));

CREATE POLICY students_parent_read ON students FOR SELECT
  USING (app.role() = 'parent' AND id = ANY (app.student_ids()));
