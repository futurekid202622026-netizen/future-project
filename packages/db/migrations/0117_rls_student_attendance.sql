-- 0117 — student_attendance. Teachers record and correct attendance for their own
-- classes (never delete); managers for their branches; parents read their
-- children. Writing for a student requires being able to see that student.
--
-- Rollback (dev/test only): DROP POLICY ... ON student_attendance; ALTER TABLE student_attendance DISABLE ROW LEVEL SECURITY;

SELECT app.enable_rls('student_attendance');

CREATE POLICY attendance_admin ON student_attendance FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

CREATE POLICY attendance_manager ON student_attendance FOR ALL
  USING (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids()))
  WITH CHECK (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids())
              AND app.student_visible(student_id));

CREATE POLICY attendance_teacher ON student_attendance FOR ALL
  USING (app.role() = 'teacher' AND class_id = ANY (app.class_ids()))
  WITH CHECK (app.role() = 'teacher' AND class_id = ANY (app.class_ids())
              AND app.student_visible(student_id));

CREATE POLICY attendance_parent_read ON student_attendance FOR SELECT
  USING (app.role() = 'parent' AND student_id = ANY (app.student_ids()));

-- Corrections are fine, erasing history is not: only admin/manager delete.
CREATE POLICY attendance_delete_restricted ON student_attendance AS RESTRICTIVE FOR DELETE
  USING (app.role() IN ('super_admin', 'branch_manager'));
