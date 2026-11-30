-- 0115 — pickup_authorizations. Staff who hand the child over (teacher) and the
-- child's parent can read; managers maintain.
--
-- Rollback (dev/test only): DROP POLICY ... ON pickup_authorizations; ALTER TABLE pickup_authorizations DISABLE ROW LEVEL SECURITY;

SELECT app.enable_rls('pickup_authorizations');

CREATE POLICY pickup_admin ON pickup_authorizations FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

CREATE POLICY pickup_manager ON pickup_authorizations FOR ALL
  USING (app.role() = 'branch_manager' AND app.student_visible(student_id))
  WITH CHECK (app.role() = 'branch_manager' AND app.student_visible(student_id));

CREATE POLICY pickup_teacher_read ON pickup_authorizations FOR SELECT
  USING (app.role() = 'teacher' AND app.student_visible(student_id));

CREATE POLICY pickup_parent_read ON pickup_authorizations FOR SELECT
  USING (app.role() = 'parent' AND student_id = ANY (app.student_ids()));
