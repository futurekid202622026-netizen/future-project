-- 0129 — auth_tokens (activation and password-reset links). Looked up by hash
-- before sign-in; a person can request a reset for themselves; admin and the
-- branch manager issue activation/reset links for accounts they manage.
--
-- Rollback (dev/test only): DROP POLICY ... ON auth_tokens; ALTER TABLE auth_tokens DISABLE ROW LEVEL SECURITY;

ALTER TABLE auth_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_tokens FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_boundary ON auth_tokens AS RESTRICTIVE FOR ALL
  USING (organization_id = app.org_id()
         OR (app.org_id() IS NULL AND token_hash = app.lookup_token()))
  WITH CHECK (organization_id = app.org_id());

CREATE POLICY auth_tokens_lookup ON auth_tokens FOR SELECT
  USING (token_hash = app.lookup_token());

CREATE POLICY auth_tokens_self_read ON auth_tokens FOR SELECT USING (user_id = app.user_id());
CREATE POLICY auth_tokens_self_use ON auth_tokens FOR UPDATE
  USING (user_id = app.user_id()) WITH CHECK (user_id = app.user_id());
CREATE POLICY auth_tokens_self_reset ON auth_tokens FOR INSERT
  WITH CHECK (user_id = app.user_id() AND purpose = 'password_reset');

CREATE POLICY auth_tokens_admin ON auth_tokens FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

CREATE POLICY auth_tokens_manager ON auth_tokens FOR ALL
  USING (app.role() = 'branch_manager'
         AND EXISTS (SELECT 1 FROM users u WHERE u.id = auth_tokens.user_id AND u.role IN ('teacher', 'accountant', 'parent')))
  WITH CHECK (app.role() = 'branch_manager'
         AND EXISTS (SELECT 1 FROM users u WHERE u.id = auth_tokens.user_id AND u.role IN ('teacher', 'accountant', 'parent')));
