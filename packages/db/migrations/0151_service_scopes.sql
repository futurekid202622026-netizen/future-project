-- Independent course catalog and dated service scopes. No nursery projections,
-- enrollment, pricing, policy approval or financial writes are introduced here.
-- Rollback: restore the complete pre-0151 clone with matching code, retain this
-- database and reconcile later writes. Shared environments use a forward fix.

CREATE OR REPLACE FUNCTION app.known_permission(permission_key text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT coalesce(permission_key IN (
    'dashboard','users','permissions','branches','classes','students','attendance',
    'teachers','payroll','finance','reports','lms','meetings','transport',
    'finance.collect','finance.issue','finance.credit','finance.reverse',
    'finance.expenses','finance.expenses.reverse','finance.receipts','finance.export',
    'classes.read','classes.write','students.read','students.write',
    'students.guardians.read','students.guardians.write','students.enrollment.read','students.enrollment.write',
    'students.health.read','students.health.write','students.identity.read','students.identity.write',
    'students.pickup.read','students.pickup.write','students.documents.read','students.documents.write','students.export',
    'attendance.read','attendance.write','attendance.export','attendance.scan','attendance.staff.scan',
    'teachers.read','payroll.read','payroll.write','finance.read','reports.read',
    'lms.read','lms.write','meetings.read','meetings.write','transport.read','transport.write',
    'files.read','files.write','roles.manage','learners','learners.read','learners.write',
    'services','services.read'
  ),false)
$$;
CREATE POLICY service_override_admin_boundary ON user_permission_overrides AS RESTRICTIVE
  FOR ALL USING (permission NOT IN ('services','services.read') OR app.role() IN ('super_admin') OR user_id=app.user_id())
  WITH CHECK (permission NOT IN ('services','services.read') OR app.role()='super_admin');
-- SELECT self remains possible, but the permissive manager DELETE/UPDATE must
-- not let a manager alter even their own service capability.
CREATE POLICY service_override_update_boundary ON user_permission_overrides AS RESTRICTIVE
  FOR UPDATE USING (permission NOT IN ('services','services.read') OR app.role()='super_admin');
CREATE POLICY service_override_delete_boundary ON user_permission_overrides AS RESTRICTIVE
  FOR DELETE USING (permission NOT IN ('services','services.read') OR app.role()='super_admin');

CREATE TABLE education_services (
  id uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','inactive')),
  revision bigint NOT NULL DEFAULT 1 CHECK(revision>0),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid, updated_by uuid,
  UNIQUE(organization_id,id)
);
CREATE UNIQUE INDEX education_services_name_key ON education_services(organization_id,app.normalize_arabic(name));
CREATE TABLE service_groups (
  id uuid PRIMARY KEY DEFAULT app.uuid_v7(), organization_id uuid NOT NULL,
  service_id uuid NOT NULL, branch_id uuid NOT NULL,
  name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 200),
  delivery_mode text NOT NULL CHECK(delivery_mode IN ('in_person','online')),
  status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','inactive')),
  revision bigint NOT NULL DEFAULT 1 CHECK(revision>0),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid, updated_by uuid,
  UNIQUE(organization_id,id), UNIQUE(organization_id,service_id,branch_id,id),
  FOREIGN KEY(organization_id,service_id) REFERENCES education_services(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(organization_id,branch_id) REFERENCES branches(organization_id,id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX service_groups_name_key ON service_groups(organization_id,service_id,branch_id,delivery_mode,app.normalize_arabic(name));
CREATE TABLE staff_service_assignment_versions (
  organization_id uuid NOT NULL, user_id uuid NOT NULL, revision bigint NOT NULL CHECK(revision>0),
  role text NOT NULL CHECK(role IN ('branch_manager','teacher','accountant','custom_staff')),
  custom_role_id uuid, scope_mode text NOT NULL CHECK(scope_mode IN ('branches','classes')),
  entry_count integer NOT NULL CHECK(entry_count BETWEEN 0 AND 100),
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid NOT NULL,
  PRIMARY KEY(organization_id,user_id,revision),
  FOREIGN KEY(organization_id,user_id) REFERENCES users(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(organization_id,custom_role_id) REFERENCES organization_roles(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(organization_id,created_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT,
  CHECK((role='custom_staff')=(custom_role_id IS NOT NULL)),
  CHECK(role='custom_staff' OR scope_mode=CASE WHEN role='teacher' THEN 'classes' ELSE 'branches' END)
);
CREATE TABLE staff_service_assignment_entries (
  organization_id uuid NOT NULL, user_id uuid NOT NULL, revision bigint NOT NULL,
  entry_index integer NOT NULL CHECK(entry_index BETWEEN 0 AND 99),
  service_id uuid NOT NULL, branch_id uuid NOT NULL, group_id uuid,
  valid_from date NOT NULL CHECK(valid_from>=DATE '0001-01-01'), valid_until date,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid NOT NULL,
  PRIMARY KEY(organization_id,user_id,revision,entry_index),
  FOREIGN KEY(organization_id,user_id,revision) REFERENCES staff_service_assignment_versions(organization_id,user_id,revision) ON DELETE RESTRICT,
  FOREIGN KEY(organization_id,service_id) REFERENCES education_services(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(organization_id,branch_id) REFERENCES branches(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(organization_id,service_id,branch_id,group_id) REFERENCES service_groups(organization_id,service_id,branch_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(organization_id,created_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT,
  CHECK(valid_until IS NULL OR valid_until>=valid_from)
);
CREATE INDEX staff_service_entries_scope_idx ON staff_service_assignment_entries(organization_id,user_id,revision,service_id,branch_id,group_id);
SELECT app.make_append_only('staff_service_assignment_versions');
SELECT app.make_append_only('staff_service_assignment_entries');
SELECT app.enable_rls('education_services');
SELECT app.enable_rls('service_groups');
SELECT app.enable_rls('staff_service_assignment_versions');
SELECT app.enable_rls('staff_service_assignment_entries');
CREATE POLICY service_versions_read ON staff_service_assignment_versions FOR SELECT USING(app.role()='super_admin' OR user_id=app.user_id());
CREATE POLICY service_versions_insert ON staff_service_assignment_versions FOR INSERT WITH CHECK(app.role()='super_admin' AND created_by=app.user_id());
CREATE POLICY service_entries_read ON staff_service_assignment_entries FOR SELECT USING(app.role()='super_admin' OR user_id=app.user_id());
CREATE POLICY service_entries_insert ON staff_service_assignment_entries FOR INSERT WITH CHECK(app.role()='super_admin' AND created_by=app.user_id());

-- Reads only the caller's own private snapshot and current role. This helper
-- intentionally does not read catalog tables, avoiding recursive RLS. A null
-- requested group means branch-wide authority, never any matching group.
CREATE FUNCTION app.staff_service_scope(sid uuid,bid uuid DEFAULT NULL,gid uuid DEFAULT NULL,catalog_only boolean DEFAULT false) RETURNS boolean
LANGUAGE plpgsql STABLE PARALLEL SAFE SET search_path=pg_catalog,public AS $$
DECLARE staff users%ROWTYPE; head staff_service_assignment_versions%ROWTYPE; current_scope text;
BEGIN
  IF app.role() NOT IN ('branch_manager','teacher','accountant','custom_staff') OR app.user_id() IS NULL
    OR NOT app.has_permission('services') OR NOT app.has_permission('services.read') THEN RETURN false; END IF;
  SELECT * INTO staff FROM users u WHERE u.id=app.user_id() AND u.organization_id=app.org_id()
    AND u.status='active' AND u.deleted_at IS NULL;
  IF NOT FOUND OR staff.role IS DISTINCT FROM app.role() THEN RETURN false; END IF;
  IF staff.role='custom_staff' THEN
    SELECT r.scope_mode INTO current_scope FROM organization_roles r WHERE r.id=staff.custom_role_id
      AND r.status='active' AND r.id=app.custom_role_id();
    IF NOT FOUND OR current_scope IS DISTINCT FROM app.scope_mode() THEN RETURN false; END IF;
  ELSE current_scope:=CASE WHEN staff.role='teacher' THEN 'classes' ELSE 'branches' END; END IF;
  SELECT * INTO head FROM staff_service_assignment_versions v WHERE v.user_id=staff.id AND v.organization_id=app.org_id()
    ORDER BY v.revision DESC LIMIT 1;
  IF NOT FOUND OR head.role IS DISTINCT FROM staff.role OR head.custom_role_id IS DISTINCT FROM staff.custom_role_id
    OR head.scope_mode IS DISTINCT FROM current_scope THEN RETURN false; END IF;
  RETURN EXISTS(SELECT 1 FROM staff_service_assignment_entries e
    WHERE e.organization_id=app.org_id() AND e.user_id=staff.id AND e.revision=head.revision AND e.service_id=sid
      AND e.valid_from<=app.organization_today() AND (e.valid_until IS NULL OR e.valid_until>=app.organization_today())
      AND (catalog_only OR (e.branch_id=bid AND (e.group_id IS NULL OR (gid IS NOT NULL AND e.group_id=gid)))));
END $$;
CREATE POLICY service_catalog_read ON education_services FOR SELECT USING(app.role()='super_admin' OR (status='active' AND app.staff_service_scope(id,NULL,NULL,true)));
CREATE POLICY service_catalog_insert ON education_services FOR INSERT WITH CHECK(app.role()='super_admin');
CREATE POLICY service_catalog_update ON education_services FOR UPDATE USING(app.role()='super_admin') WITH CHECK(app.role()='super_admin');
CREATE POLICY service_group_read ON service_groups FOR SELECT USING(app.role()='super_admin' OR (status='active'
  AND app.staff_service_scope(service_id,branch_id,id) AND EXISTS(SELECT 1 FROM education_services s WHERE s.id=service_id AND s.status='active')));
CREATE POLICY service_group_insert ON service_groups FOR INSERT WITH CHECK(app.role()='super_admin');
CREATE POLICY service_group_update ON service_groups FOR UPDATE USING(app.role()='super_admin') WITH CHECK(app.role()='super_admin');

CREATE FUNCTION app.guard_service_catalog() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'archive service definitions instead of deleting them' USING ERRCODE='23001'; END IF;
  IF app.role() IS DISTINCT FROM 'super_admin' OR app.user_id() IS NULL OR NEW.organization_id IS DISTINCT FROM app.org_id()
    THEN RAISE EXCEPTION 'service definitions require the current administrator' USING ERRCODE='42501'; END IF;
  NEW.name:=btrim(NEW.name); NEW.updated_at:=now(); NEW.updated_by:=app.user_id();
  IF TG_OP='INSERT' THEN NEW.revision:=1; NEW.created_at:=now(); NEW.created_by:=app.user_id();
  ELSE
    IF ROW(NEW.id,NEW.organization_id,NEW.created_at,NEW.created_by) IS DISTINCT FROM ROW(OLD.id,OLD.organization_id,OLD.created_at,OLD.created_by)
      THEN RAISE EXCEPTION 'service catalog identity is immutable' USING ERRCODE='23001'; END IF;
    NEW.revision:=OLD.revision+1;
  END IF;
  IF TG_TABLE_NAME='service_groups' THEN
    IF TG_OP='UPDATE' AND ROW(NEW.service_id,NEW.branch_id,NEW.delivery_mode) IS DISTINCT FROM ROW(OLD.service_id,OLD.branch_id,OLD.delivery_mode)
      THEN RAISE EXCEPTION 'group location and mode are immutable' USING ERRCODE='23001'; END IF;
    IF TG_OP='INSERT' THEN
      PERFORM 1 FROM education_services s WHERE s.id=NEW.service_id AND s.organization_id=NEW.organization_id AND s.status='active' FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'group requires an active service' USING ERRCODE='23514'; END IF;
      PERFORM 1 FROM branches b WHERE b.id=NEW.branch_id AND b.organization_id=NEW.organization_id AND b.status='active' AND b.deleted_at IS NULL FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'group requires an active branch' USING ERRCODE='23514'; END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_service_catalog BEFORE INSERT OR UPDATE OR DELETE ON education_services FOR EACH ROW EXECUTE FUNCTION app.guard_service_catalog();
CREATE TRIGGER trg_guard_service_catalog BEFORE INSERT OR UPDATE OR DELETE ON service_groups FOR EACH ROW EXECUTE FUNCTION app.guard_service_catalog();
REVOKE DELETE,TRUNCATE ON education_services,service_groups FROM app_user;

CREATE FUNCTION app.guard_service_assignment_version() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE staff users%ROWTYPE; target_scope text; next_revision bigint;
BEGIN
  IF app.role() IS DISTINCT FROM 'super_admin' OR app.user_id() IS NULL OR NEW.organization_id IS DISTINCT FROM app.org_id()
    THEN RAISE EXCEPTION 'service assignments require the current administrator' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff-attendance:'||NEW.user_id::text,0));
  SELECT * INTO staff FROM users u WHERE u.id=NEW.user_id AND u.organization_id=NEW.organization_id AND u.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR staff.role NOT IN ('branch_manager','teacher','accountant','custom_staff')
    THEN RAISE EXCEPTION 'service assignments require a staff account' USING ERRCODE='23514'; END IF;
  IF staff.role='custom_staff' THEN
    SELECT r.scope_mode INTO target_scope FROM organization_roles r WHERE r.id=staff.custom_role_id AND r.status='active' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'service assignments require an active custom role' USING ERRCODE='23514'; END IF;
  ELSE target_scope:=CASE WHEN staff.role='teacher' THEN 'classes' ELSE 'branches' END; END IF;
  IF NEW.role IS DISTINCT FROM staff.role OR NEW.custom_role_id IS DISTINCT FROM staff.custom_role_id OR NEW.scope_mode IS DISTINCT FROM target_scope
    THEN RAISE EXCEPTION 'service assignment role changed' USING ERRCODE='23514'; END IF;
  SELECT coalesce(max(v.revision),0)+1 INTO next_revision FROM staff_service_assignment_versions v WHERE v.organization_id=NEW.organization_id AND v.user_id=NEW.user_id;
  IF NEW.revision IS DISTINCT FROM next_revision THEN RAISE EXCEPTION 'service assignment revision changed' USING ERRCODE='23514'; END IF;
  NEW.reason:=btrim(NEW.reason); NEW.created_at:=now(); NEW.created_by:=app.user_id(); RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_service_version BEFORE INSERT ON staff_service_assignment_versions FOR EACH ROW EXECUTE FUNCTION app.guard_service_assignment_version();
CREATE FUNCTION app.guard_service_assignment_entry() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE head staff_service_assignment_versions%ROWTYPE;
BEGIN
  IF app.role() IS DISTINCT FROM 'super_admin' OR app.user_id() IS NULL OR NEW.organization_id IS DISTINCT FROM app.org_id()
    THEN RAISE EXCEPTION 'service assignments require the current administrator' USING ERRCODE='42501'; END IF;
  SELECT * INTO head FROM staff_service_assignment_versions v WHERE v.organization_id=NEW.organization_id AND v.user_id=NEW.user_id AND v.revision=NEW.revision;
  IF NOT FOUND OR NEW.entry_index<0 OR NEW.entry_index>=head.entry_count THEN RAISE EXCEPTION 'entry exceeds its snapshot' USING ERRCODE='23514'; END IF;
  IF (head.scope_mode='classes')<>(NEW.group_id IS NOT NULL) THEN RAISE EXCEPTION 'entry exceeds role scope ceiling' USING ERRCODE='23514'; END IF;
  PERFORM 1 FROM education_services s WHERE s.id=NEW.service_id AND s.organization_id=NEW.organization_id AND s.status='active' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'assignment requires an active service' USING ERRCODE='23514'; END IF;
  PERFORM 1 FROM branches b WHERE b.id=NEW.branch_id AND b.organization_id=NEW.organization_id AND b.status='active' AND b.deleted_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'assignment requires an active branch' USING ERRCODE='23514'; END IF;
  IF NEW.group_id IS NOT NULL THEN
    PERFORM 1 FROM service_groups g WHERE g.id=NEW.group_id AND g.organization_id=NEW.organization_id AND g.service_id=NEW.service_id AND g.branch_id=NEW.branch_id AND g.status='active' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'assignment requires an active group in its service and branch' USING ERRCODE='23514'; END IF;
  END IF;
  IF EXISTS(SELECT 1 FROM staff_service_assignment_entries e WHERE e.organization_id=NEW.organization_id AND e.user_id=NEW.user_id AND e.revision=NEW.revision
    AND e.service_id=NEW.service_id AND e.branch_id=NEW.branch_id AND e.group_id IS NOT DISTINCT FROM NEW.group_id AND e.valid_from=NEW.valid_from AND e.valid_until IS NOT DISTINCT FROM NEW.valid_until)
    THEN RAISE EXCEPTION 'duplicate service assignment' USING ERRCODE='23514'; END IF;
  NEW.created_at:=now(); NEW.created_by:=app.user_id(); RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_service_entry BEFORE INSERT ON staff_service_assignment_entries FOR EACH ROW EXECUTE FUNCTION app.guard_service_assignment_entry();
CREATE FUNCTION app.check_service_assignment_complete() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE actual_count integer;
BEGIN
  SELECT count(*) INTO actual_count FROM staff_service_assignment_entries e WHERE e.organization_id=NEW.organization_id AND e.user_id=NEW.user_id AND e.revision=NEW.revision;
  IF actual_count<>NEW.entry_count THEN RAISE EXCEPTION 'service snapshot entries are incomplete' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER trg_complete_service_snapshot AFTER INSERT ON staff_service_assignment_versions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.check_service_assignment_complete();

GRANT SELECT,INSERT,UPDATE ON education_services,service_groups TO app_user;
GRANT SELECT,INSERT ON staff_service_assignment_versions,staff_service_assignment_entries TO app_user;
GRANT SELECT ON education_services,service_groups,staff_service_assignment_versions,staff_service_assignment_entries TO app_readonly;
