-- 0131 — share_links. Created and revoked by the super admin and the branch
-- manager (for their branch). The public endpoint finds a link by the hash of its
-- token before any identity exists, then works in a narrowly scoped context.
--
-- Rollback (dev/test only): DROP POLICY ... ON share_links; ALTER TABLE share_links DISABLE ROW LEVEL SECURITY;

ALTER TABLE share_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE share_links FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_boundary ON share_links AS RESTRICTIVE FOR ALL
  USING (organization_id = app.org_id()
         OR (app.org_id() IS NULL AND token_hash = app.lookup_token()))
  WITH CHECK (organization_id = app.org_id());

CREATE POLICY share_links_lookup ON share_links FOR SELECT
  USING (token_hash = app.lookup_token());

CREATE POLICY share_links_admin ON share_links FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

CREATE POLICY share_links_manager ON share_links FOR ALL
  USING (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids()))
  WITH CHECK (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids())
              AND app.student_visible(student_id));
