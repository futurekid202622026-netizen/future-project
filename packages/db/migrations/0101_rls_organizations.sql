-- 0101 — organizations. Everyone with a context reads their own organization;
-- the owner role provisions new ones; only super_admin renames.
--
-- Rollback (dev/test only): DROP POLICY ... ON organizations; ALTER TABLE organizations DISABLE ROW LEVEL SECURITY;

ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizations FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_boundary ON organizations AS RESTRICTIVE FOR ALL
  USING (id = app.org_id()) WITH CHECK (id = app.org_id());

CREATE POLICY organizations_read ON organizations FOR SELECT
  USING (app.role() IS NOT NULL);

CREATE POLICY organizations_update_admin ON organizations FOR UPDATE
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

-- Provisioning (CLI, as app_owner). The restrictive policy still requires the
-- new organization's id to be set as app.org_id for the insert.
CREATE POLICY organizations_provision ON organizations FOR INSERT TO app_owner
  WITH CHECK (true);
CREATE POLICY organizations_provision_read ON organizations FOR SELECT TO app_owner
  USING (true);
