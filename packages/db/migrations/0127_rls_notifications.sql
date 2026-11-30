-- 0127 — notifications. Each person reads and marks their own; staff can notify
-- others in the organization (the application decides who gets what).
--
-- Rollback (dev/test only): DROP POLICY ... ON notifications; ALTER TABLE notifications DISABLE ROW LEVEL SECURITY;

SELECT app.enable_rls('notifications');

CREATE POLICY notifications_own ON notifications FOR ALL
  USING (user_id = app.user_id()) WITH CHECK (user_id = app.user_id());

CREATE POLICY notifications_staff_send ON notifications FOR INSERT
  WITH CHECK (app.role() IN ('super_admin', 'branch_manager', 'accountant', 'teacher'));
