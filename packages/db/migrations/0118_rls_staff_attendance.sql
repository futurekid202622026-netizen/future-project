-- 0118 — staff_attendance. Managers record it for their branches; accountants
-- read it (payroll absences); each person reads their own.
--
-- Rollback (dev/test only): DROP POLICY ... ON staff_attendance; ALTER TABLE staff_attendance DISABLE ROW LEVEL SECURITY;

SELECT app.enable_rls('staff_attendance');

CREATE POLICY staff_attendance_admin ON staff_attendance FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

CREATE POLICY staff_attendance_manager ON staff_attendance FOR ALL
  USING (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids()))
  WITH CHECK (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids())
              AND app.staff_in_my_branches(user_id));

CREATE POLICY staff_attendance_accountant_read ON staff_attendance FOR SELECT
  USING (app.role() = 'accountant' AND branch_id = ANY (app.branch_ids()));

CREATE POLICY staff_attendance_self_read ON staff_attendance FOR SELECT
  USING (user_id = app.user_id());
