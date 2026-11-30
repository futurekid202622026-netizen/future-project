-- 0114 — student_enrollment (fees, documents received). Not visible to teachers
-- or parents; accountants read it for billing.
--
-- Rollback (dev/test only): DROP POLICY ... ON student_enrollment; ALTER TABLE student_enrollment DISABLE ROW LEVEL SECURITY;

SELECT app.enable_rls('student_enrollment');

CREATE POLICY student_enrollment_admin ON student_enrollment FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

CREATE POLICY student_enrollment_manager ON student_enrollment FOR ALL
  USING (app.role() = 'branch_manager' AND app.student_visible(student_id))
  WITH CHECK (app.role() = 'branch_manager' AND app.student_visible(student_id));

CREATE POLICY student_enrollment_accountant_read ON student_enrollment FOR SELECT
  USING (app.role() = 'accountant' AND app.student_visible(student_id));
