-- 0106 — staff_profiles (hire date, salary). Super admin everywhere; managers and
-- accountants for the staff of their branches; each person reads their own.
--
-- Rollback (dev/test only): DROP POLICY ... ON staff_profiles; ALTER TABLE staff_profiles DISABLE ROW LEVEL SECURITY;

SELECT app.enable_rls('staff_profiles');

CREATE POLICY staff_profiles_admin ON staff_profiles FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

CREATE POLICY staff_profiles_self_read ON staff_profiles FOR SELECT
  USING (user_id = app.user_id());

CREATE POLICY staff_profiles_manager ON staff_profiles FOR ALL
  USING (app.role() = 'branch_manager'
         AND EXISTS (SELECT 1 FROM users u WHERE u.id = staff_profiles.user_id AND u.role IN ('teacher', 'accountant')))
  WITH CHECK (app.role() = 'branch_manager'
         AND EXISTS (SELECT 1 FROM users u WHERE u.id = staff_profiles.user_id AND u.role IN ('teacher', 'accountant')));

CREATE POLICY staff_profiles_accountant_read ON staff_profiles FOR SELECT
  USING (app.role() = 'accountant' AND app.staff_in_my_branches(user_id));
