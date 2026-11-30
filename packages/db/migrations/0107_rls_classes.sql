-- 0107 — classes. Managers run the classes of their branches; accountants and
-- teachers read (teachers: only the classes they teach); parents see the classes
-- their children are in.
--
-- Rollback (dev/test only): DROP POLICY ... ON classes; ALTER TABLE classes DISABLE ROW LEVEL SECURITY;

SELECT app.enable_rls('classes');

CREATE POLICY classes_admin ON classes FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

CREATE POLICY classes_manager ON classes FOR ALL
  USING (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids()))
  WITH CHECK (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids()));

CREATE POLICY classes_accountant_read ON classes FOR SELECT
  USING (app.role() = 'accountant' AND branch_id = ANY (app.branch_ids()));

CREATE POLICY classes_teacher_read ON classes FOR SELECT
  USING (app.role() = 'teacher' AND id = ANY (app.class_ids()));

CREATE POLICY classes_parent_read ON classes FOR SELECT
  USING (app.role() = 'parent' AND EXISTS (SELECT 1 FROM students s WHERE s.class_id = classes.id));
