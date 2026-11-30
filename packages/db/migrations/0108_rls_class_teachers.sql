-- 0108 — class_teachers. Managers assign teachers to classes of their branches
-- (visibility of the class is the check); teachers see their own assignments and
-- those of their classes.
--
-- Rollback (dev/test only): DROP POLICY ... ON class_teachers; ALTER TABLE class_teachers DISABLE ROW LEVEL SECURITY;

SELECT app.enable_rls('class_teachers');

CREATE POLICY class_teachers_admin ON class_teachers FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

CREATE POLICY class_teachers_manager ON class_teachers FOR ALL
  USING (app.role() = 'branch_manager'
         AND EXISTS (SELECT 1 FROM classes c WHERE c.id = class_teachers.class_id))
  WITH CHECK (app.role() = 'branch_manager'
         AND EXISTS (SELECT 1 FROM classes c WHERE c.id = class_teachers.class_id));

CREATE POLICY class_teachers_teacher_read ON class_teachers FOR SELECT
  USING (app.role() = 'teacher'
         AND (user_id = app.user_id() OR class_id = ANY (app.class_ids())));
