-- Versioned policy documents. Administrative configuration only: no automatic
-- registration, billing or family-rights changes. No institutional defaults.
-- Recovery: retain this database and later writes; restore a verified complete
-- pre-0152 snapshot with matching code, or deploy a forward correction.
CREATE TABLE service_policies (
  id uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL,
  service_id uuid NOT NULL,
  branch_id uuid,
  name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 200),
  category text NOT NULL CHECK(category IN ('registration','billing','attendance','family_access','report_publishing','documents','other')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE(organization_id,id),
  FOREIGN KEY(organization_id,service_id) REFERENCES education_services(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(organization_id,branch_id) REFERENCES branches(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(organization_id,created_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX service_policy_name_key ON service_policies(organization_id,service_id,branch_id,app.normalize_arabic(name)) NULLS NOT DISTINCT;
SELECT app.make_append_only('service_policies');

CREATE TABLE service_policy_versions (
  id uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL,
  policy_id uuid NOT NULL,
  version_number integer NOT NULL CHECK(version_number > 0),
  revision bigint NOT NULL DEFAULT 1 CHECK(revision > 0),
  status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','submitted','returned','approved')),
  content text NOT NULL DEFAULT '' CHECK(length(content) <= 20000),
  owner_user_id uuid,
  effective_from date CHECK(effective_from >= DATE '0001-01-01'),
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
  approved_at timestamptz,
  approved_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  UNIQUE(organization_id,id), UNIQUE(organization_id,policy_id,version_number),
  FOREIGN KEY(organization_id,policy_id) REFERENCES service_policies(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(organization_id,owner_user_id) REFERENCES users(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(organization_id,created_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(organization_id,updated_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(organization_id,approved_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT,
  CHECK((status='approved')=(approved_at IS NOT NULL AND approved_by IS NOT NULL)),
  CHECK(status='approved' OR (approved_at IS NULL AND approved_by IS NULL))
);
CREATE UNIQUE INDEX service_policy_open_version_key ON service_policy_versions(organization_id,policy_id) WHERE status <> 'approved';
SELECT app.attach_standard_triggers('service_policy_versions');
SELECT app.enable_rls('service_policies');
SELECT app.enable_rls('service_policy_versions');
CREATE POLICY policy_admin ON service_policies FOR ALL USING(app.role()='super_admin') WITH CHECK(app.role()='super_admin');
CREATE POLICY policy_version_admin ON service_policy_versions FOR ALL USING(app.role()='super_admin') WITH CHECK(app.role()='super_admin');

CREATE FUNCTION app.guard_service_policy_version() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE parent service_policies%ROWTYPE; next_number integer;
BEGIN
  IF app.role() IS DISTINCT FROM 'super_admin' OR app.user_id() IS NULL OR NEW.organization_id IS DISTINCT FROM app.org_id() THEN
    RAISE EXCEPTION 'policies require the current administrator' USING ERRCODE='42501';
  END IF;
  SELECT * INTO parent FROM service_policies p WHERE p.organization_id=NEW.organization_id AND p.id=NEW.policy_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'policy not found' USING ERRCODE='23514'; END IF;
  IF TG_OP='INSERT' THEN
    SELECT coalesce(max(v.version_number),0)+1 INTO next_number FROM service_policy_versions v WHERE v.organization_id=NEW.organization_id AND v.policy_id=NEW.policy_id;
    IF NEW.version_number IS DISTINCT FROM next_number OR NEW.status <> 'draft' OR NEW.revision <> 1 OR NEW.approved_at IS NOT NULL OR NEW.approved_by IS NOT NULL THEN
      RAISE EXCEPTION 'new policy versions must be sequential drafts' USING ERRCODE='23514';
    END IF;
    NEW.created_by:=app.user_id(); NEW.created_at:=now();
  ELSE
    IF OLD.status='approved' THEN RAISE EXCEPTION 'approved policy versions are immutable' USING ERRCODE='23001'; END IF;
    IF (NEW.id,NEW.organization_id,NEW.policy_id,NEW.version_number,NEW.created_at,NEW.created_by)
       IS DISTINCT FROM (OLD.id,OLD.organization_id,OLD.policy_id,OLD.version_number,OLD.created_at,OLD.created_by)
       OR NEW.revision IS DISTINCT FROM OLD.revision+1 THEN
      RAISE EXCEPTION 'policy identity or revision changed' USING ERRCODE='23514';
    END IF;
    IF NOT ((OLD.status IN ('draft','returned') AND NEW.status IN (OLD.status,'submitted')) OR
            (OLD.status='submitted' AND NEW.status IN ('returned','approved'))) THEN
      RAISE EXCEPTION 'invalid policy transition' USING ERRCODE='23514';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status AND
       (NEW.content,NEW.owner_user_id,NEW.effective_from) IS DISTINCT FROM (OLD.content,OLD.owner_user_id,OLD.effective_from) THEN
      RAISE EXCEPTION 'save the draft before submitting it' USING ERRCODE='23514';
    END IF;
    IF OLD.status='submitted' AND (NEW.content,NEW.owner_user_id,NEW.effective_from) IS DISTINCT FROM (OLD.content,OLD.owner_user_id,OLD.effective_from) THEN
      RAISE EXCEPTION 'submitted policy content is locked' USING ERRCODE='23514';
    END IF;
  END IF;
  IF NEW.status IN ('submitted','approved') THEN
    IF length(btrim(NEW.content))=0 OR NEW.owner_user_id IS NULL OR NEW.effective_from IS NULL OR NEW.effective_from < app.organization_today() THEN
      RAISE EXCEPTION 'complete the policy content, owner and current or future effective date' USING ERRCODE='23514';
    END IF;
    PERFORM 1 FROM users u WHERE u.id=NEW.owner_user_id AND u.organization_id=NEW.organization_id AND u.role<>'parent' AND u.status='active' AND u.deleted_at IS NULL FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'policy owner must be active staff' USING ERRCODE='23514'; END IF;
    PERFORM 1 FROM education_services s WHERE s.id=parent.service_id AND s.organization_id=NEW.organization_id AND s.status='active' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'policy requires an active service' USING ERRCODE='23514'; END IF;
    IF parent.branch_id IS NOT NULL THEN
      PERFORM 1 FROM branches b WHERE b.id=parent.branch_id AND b.organization_id=NEW.organization_id AND b.status='active' AND b.deleted_at IS NULL FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'policy requires an active branch' USING ERRCODE='23514'; END IF;
    END IF;
  END IF;
  IF NEW.status='approved' THEN NEW.approved_at:=now(); NEW.approved_by:=app.user_id();
  ELSE NEW.approved_at:=NULL; NEW.approved_by:=NULL; END IF;
  NEW.updated_at:=now(); NEW.updated_by:=app.user_id(); NEW.reason:=btrim(NEW.reason);
  RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_policy_version BEFORE INSERT OR UPDATE ON service_policy_versions FOR EACH ROW EXECUTE FUNCTION app.guard_service_policy_version();
GRANT SELECT,INSERT ON service_policies TO app_user;
GRANT SELECT,INSERT,UPDATE ON service_policy_versions TO app_user;
GRANT SELECT ON service_policies,service_policy_versions TO app_readonly;
