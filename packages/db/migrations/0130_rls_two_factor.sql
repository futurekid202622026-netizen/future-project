-- 0130 — user_totp and user_recovery_codes. Only the owner of the factor touches
-- it. A super admin can remove a locked-out user's second factor (so they can
-- enrol again). Deleting needs row visibility, so the admin can also read the
-- row, but the secret is application-encrypted ciphertext bound to the row id:
-- without DATA_ENCRYPTION_KEY it is useless.
--
-- Rollback (dev/test only): DROP POLICY ... ON user_totp, user_recovery_codes; ... DISABLE ROW LEVEL SECURITY;

SELECT app.enable_rls('user_totp');
CREATE POLICY user_totp_self ON user_totp FOR ALL
  USING (user_id = app.user_id()) WITH CHECK (user_id = app.user_id());
CREATE POLICY user_totp_admin_reset ON user_totp FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (false);

SELECT app.enable_rls('user_recovery_codes');
CREATE POLICY recovery_codes_self ON user_recovery_codes FOR ALL
  USING (user_id = app.user_id()) WITH CHECK (user_id = app.user_id());
CREATE POLICY recovery_codes_admin_reset ON user_recovery_codes FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (false);
