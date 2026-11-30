-- 0121 — curriculum: subjects, textbooks and lessons. Teachers manage the content
-- of their own classes (never delete); managers their branches; parents read only
-- published content of their children's classes.
--
-- Rollback (dev/test only): DROP POLICY ... ON lms_subjects, lms_textbooks, lms_lessons; ... DISABLE ROW LEVEL SECURITY;

SELECT app.enable_rls('lms_subjects');
CREATE POLICY lms_subjects_admin ON lms_subjects FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');
CREATE POLICY lms_subjects_manager ON lms_subjects FOR ALL
  USING (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids()))
  WITH CHECK (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids()));
CREATE POLICY lms_subjects_teacher ON lms_subjects FOR ALL
  USING (app.role() = 'teacher' AND class_id = ANY (app.class_ids()))
  WITH CHECK (app.role() = 'teacher' AND class_id = ANY (app.class_ids()));
CREATE POLICY lms_subjects_parent_read ON lms_subjects FOR SELECT
  USING (app.role() = 'parent' AND status = 'active' AND deleted_at IS NULL
         AND EXISTS (SELECT 1 FROM students s WHERE s.class_id = lms_subjects.class_id));
CREATE POLICY lms_subjects_delete_restricted ON lms_subjects AS RESTRICTIVE FOR DELETE
  USING (app.role() IN ('super_admin', 'branch_manager'));

SELECT app.enable_rls('lms_textbooks');
CREATE POLICY lms_textbooks_admin ON lms_textbooks FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');
CREATE POLICY lms_textbooks_manager ON lms_textbooks FOR ALL
  USING (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids()))
  WITH CHECK (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids()));
CREATE POLICY lms_textbooks_teacher ON lms_textbooks FOR ALL
  USING (app.role() = 'teacher' AND class_id = ANY (app.class_ids()))
  WITH CHECK (app.role() = 'teacher' AND class_id = ANY (app.class_ids()));
CREATE POLICY lms_textbooks_parent_read ON lms_textbooks FOR SELECT
  USING (app.role() = 'parent' AND deleted_at IS NULL
         AND EXISTS (SELECT 1 FROM students s WHERE s.class_id = lms_textbooks.class_id));
CREATE POLICY lms_textbooks_delete_restricted ON lms_textbooks AS RESTRICTIVE FOR DELETE
  USING (app.role() IN ('super_admin', 'branch_manager'));

SELECT app.enable_rls('lms_lessons');
CREATE POLICY lms_lessons_admin ON lms_lessons FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');
CREATE POLICY lms_lessons_manager ON lms_lessons FOR ALL
  USING (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids()))
  WITH CHECK (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids()));
CREATE POLICY lms_lessons_teacher ON lms_lessons FOR ALL
  USING (app.role() = 'teacher' AND class_id = ANY (app.class_ids()))
  WITH CHECK (app.role() = 'teacher' AND class_id = ANY (app.class_ids()));
CREATE POLICY lms_lessons_parent_read ON lms_lessons FOR SELECT
  USING (app.role() = 'parent' AND published AND deleted_at IS NULL
         AND EXISTS (SELECT 1 FROM students s WHERE s.class_id = lms_lessons.class_id));
CREATE POLICY lms_lessons_delete_restricted ON lms_lessons AS RESTRICTIVE FOR DELETE
  USING (app.role() IN ('super_admin', 'branch_manager'));
