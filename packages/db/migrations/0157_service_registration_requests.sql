-- Administrative service-registration drafts and immutable proposed agreements.
-- No enrollment confirmation, capacity allocation, debt, payment or portal grant.
-- Recovery: retain0157 and later writes for reconciliation; restore a verified
-- complete0156 snapshot with matching code/profiles, or apply a forward fix.
CREATE FUNCTION app.service_draft_minor_valid(value jsonb, positive boolean DEFAULT false) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
DECLARE amount numeric;
BEGIN
 IF value='null'::jsonb THEN RETURN true; END IF;
 IF value IS NULL OR jsonb_typeof(value)<>'number' THEN RETURN false; END IF;
 amount:=value::text::numeric;
 RETURN amount=trunc(amount) AND amount>=CASE WHEN positive THEN 1 ELSE 0 END AND amount<=100000000000;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
CREATE FUNCTION app.service_agreement_draft_valid(value jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
DECLARE item jsonb;
BEGIN
 IF value IS NULL OR jsonb_typeof(value)<>'object' THEN RETURN false; END IF;
 IF NOT value ?& ARRAY['billingModel','currency','amountMinor','paymentMode','monthlyPeriod','installments','terms']
  OR value-ARRAY['billingModel','currency','amountMinor','paymentMode','monthlyPeriod','installments','terms']<>'{}'::jsonb THEN RETURN false; END IF;
 IF NOT coalesce(value->'billingModel' IN('null'::jsonb,'"fixed_total"'::jsonb,'"monthly"'::jsonb),false)
  OR NOT coalesce(value->'paymentMode' IN('null'::jsonb,'"full"'::jsonb,'"installments"'::jsonb),false)
  OR NOT coalesce(value->'monthlyPeriod' IN('null'::jsonb,'"calendar"'::jsonb,'"subscription_date"'::jsonb),false)
  OR NOT app.service_draft_minor_valid(value->'amountMinor') THEN RETURN false; END IF;
 IF value->'currency'<>'null'::jsonb AND (jsonb_typeof(value->'currency')<>'string' OR value->>'currency'!~'^[A-Z]{3}$') THEN RETURN false; END IF;
 IF jsonb_typeof(value->'terms')<>'string' OR length(value->>'terms')>5000 OR jsonb_typeof(value->'installments')<>'array' THEN RETURN false; END IF;
 IF jsonb_array_length(value->'installments')>24
  OR (value->>'paymentMode' IS DISTINCT FROM 'installments' AND jsonb_array_length(value->'installments')>0)
  OR (value->>'billingModel'='monthly' AND value->>'paymentMode'='installments')
  OR (value->>'billingModel' IS DISTINCT FROM 'monthly' AND value->'monthlyPeriod'<>'null'::jsonb) THEN RETURN false; END IF;
 FOR item IN SELECT jsonb_array_elements(value->'installments') LOOP
  IF jsonb_typeof(item)<>'object' OR NOT item ?& ARRAY['dueOn','amountMinor'] OR item-ARRAY['dueOn','amountMinor']<>'{}'::jsonb
   OR NOT app.service_draft_minor_valid(item->'amountMinor',true) THEN RETURN false; END IF;
  IF item->'dueOn'<>'null'::jsonb THEN
   IF jsonb_typeof(item->'dueOn')<>'string' OR item->>'dueOn'!~'^\d{4}-\d{2}-\d{2}$' OR (item->>'dueOn')::date<DATE '0001-01-01' OR to_char((item->>'dueOn')::date,'YYYY-MM-DD')<>item->>'dueOn' THEN RETURN false; END IF;
  END IF;
 END LOOP;
 RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
CREATE TABLE service_registration_requests(
 id uuid PRIMARY KEY DEFAULT app.uuid_v7(),organization_id uuid NOT NULL,learner_id uuid NOT NULL,service_id uuid NOT NULL,branch_id uuid NOT NULL,
 request_key uuid NOT NULL,request_hash text NOT NULL CHECK(request_hash~'^[0-9a-f]{64}$'),
 service_name text NOT NULL,branch_name text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),created_by uuid NOT NULL,
 UNIQUE(organization_id,id),UNIQUE(organization_id,created_by,request_key),
 FOREIGN KEY(organization_id,learner_id) REFERENCES learners(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,service_id) REFERENCES education_services(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,branch_id) REFERENCES branches(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,created_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT
);
CREATE TABLE service_registration_request_versions(
 organization_id uuid NOT NULL,request_id uuid NOT NULL,revision bigint NOT NULL CHECK(revision>0),
 group_id uuid,group_name text,policy_id uuid,policy_version_id uuid,policy_snapshot jsonb,
 level_name text NOT NULL CHECK(length(level_name)<=100),starts_on date CHECK(starts_on>=DATE '0001-01-01'),ends_on date CHECK(ends_on>=DATE '0001-01-01'),
 agreement jsonb NOT NULL CHECK(app.service_agreement_draft_valid(agreement)),reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
 created_at timestamptz NOT NULL DEFAULT now(),created_by uuid NOT NULL,
 PRIMARY KEY(organization_id,request_id,revision),
 FOREIGN KEY(organization_id,request_id) REFERENCES service_registration_requests(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,group_id) REFERENCES service_groups(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,policy_id) REFERENCES service_policies(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,policy_version_id) REFERENCES service_policy_versions(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,created_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT,
 CHECK((group_id IS NULL)=(group_name IS NULL)),CHECK((policy_id IS NULL)=(policy_version_id IS NULL)),CHECK((policy_id IS NULL)=(policy_snapshot IS NULL)),
 CHECK(starts_on IS NULL OR ends_on IS NULL OR ends_on>=starts_on)
);
SELECT app.make_append_only('service_registration_requests');SELECT app.make_append_only('service_registration_request_versions');
SELECT app.enable_rls('service_registration_requests');SELECT app.enable_rls('service_registration_request_versions');
CREATE POLICY service_request_read ON service_registration_requests FOR SELECT USING(app.learner_identity_read() AND app.role()='super_admin');
CREATE POLICY service_request_write ON service_registration_requests FOR INSERT WITH CHECK(app.learner_identity_write() AND app.role()='super_admin');
CREATE POLICY service_request_version_read ON service_registration_request_versions FOR SELECT USING(app.learner_identity_read() AND app.role()='super_admin');
CREATE POLICY service_request_version_write ON service_registration_request_versions FOR INSERT WITH CHECK(app.learner_identity_write() AND app.role()='super_admin');
CREATE INDEX service_request_learner_list ON service_registration_requests(organization_id,learner_id,id DESC);
CREATE FUNCTION app.guard_service_registration_request() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF NOT app.learner_identity_write() OR app.role() IS DISTINCT FROM 'super_admin' OR NEW.organization_id IS DISTINCT FROM app.org_id() THEN RAISE EXCEPTION 'service request changes require the administrator' USING ERRCODE='42501'; END IF;
 SELECT name INTO NEW.service_name FROM education_services WHERE organization_id=NEW.organization_id AND id=NEW.service_id AND status='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'service request requires an active service' USING ERRCODE='23514'; END IF;
 SELECT name INTO NEW.branch_name FROM branches WHERE organization_id=NEW.organization_id AND id=NEW.branch_id AND status='active' AND deleted_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'service request requires an active branch' USING ERRCODE='23514'; END IF;
 NEW.created_by:=app.user_id();NEW.created_at:=now();RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_service_registration_request BEFORE INSERT ON service_registration_requests FOR EACH ROW EXECUTE FUNCTION app.guard_service_registration_request();
CREATE FUNCTION app.guard_service_registration_request_version() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE parent service_registration_requests%ROWTYPE;next_revision bigint;
BEGIN
 IF NOT app.learner_identity_write() OR app.role() IS DISTINCT FROM 'super_admin' OR NEW.organization_id IS DISTINCT FROM app.org_id() THEN RAISE EXCEPTION 'service request changes require the administrator' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-request:'||NEW.request_id::text,0));
 SELECT * INTO parent FROM service_registration_requests WHERE organization_id=NEW.organization_id AND id=NEW.request_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'service request not found' USING ERRCODE='23514'; END IF;
 SELECT coalesce(max(revision),0)+1 INTO next_revision FROM service_registration_request_versions WHERE organization_id=NEW.organization_id AND request_id=NEW.request_id;
 IF NEW.revision IS DISTINCT FROM next_revision THEN RAISE EXCEPTION 'service request revision changed' USING ERRCODE='23514'; END IF;
 PERFORM 1 FROM education_services WHERE organization_id=NEW.organization_id AND id=parent.service_id AND status='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'service request requires an active service' USING ERRCODE='23514'; END IF;
 PERFORM 1 FROM branches WHERE organization_id=NEW.organization_id AND id=parent.branch_id AND status='active' AND deleted_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'service request requires an active branch' USING ERRCODE='23514'; END IF;
 NEW.group_name:=NULL;
 IF NEW.group_id IS NOT NULL THEN
  SELECT name INTO NEW.group_name FROM service_groups WHERE organization_id=NEW.organization_id AND id=NEW.group_id AND service_id=parent.service_id AND branch_id=parent.branch_id AND status='active' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'service request group does not match its service and branch' USING ERRCODE='23514'; END IF;
 END IF;
 NEW.policy_snapshot:=NULL;
 IF NEW.policy_id IS NOT NULL THEN
  SELECT jsonb_build_object('id',p.id,'name',p.name,'versionId',v.id,'versionNumber',v.version_number,'revision',v.revision::text,'status',v.status,'effectiveFrom',v.effective_from,'content',v.content,'registrationRules',v.registration_rules)
   INTO NEW.policy_snapshot FROM service_policies p JOIN service_policy_versions v ON v.organization_id=p.organization_id AND v.policy_id=p.id
   WHERE p.organization_id=NEW.organization_id AND p.id=NEW.policy_id AND v.id=NEW.policy_version_id AND p.service_id=parent.service_id AND p.category='registration' AND (p.branch_id IS NULL OR p.branch_id=parent.branch_id) FOR SHARE OF v;
  IF NOT FOUND THEN RAISE EXCEPTION 'service request policy version does not match its service and branch' USING ERRCODE='23514'; END IF;
 END IF;
 NEW.created_by:=app.user_id();NEW.created_at:=now();NEW.reason:=btrim(NEW.reason);RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_service_registration_request_version BEFORE INSERT ON service_registration_request_versions FOR EACH ROW EXECUTE FUNCTION app.guard_service_registration_request_version();
CREATE FUNCTION app.check_service_request_initial_version() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM service_registration_request_versions WHERE organization_id=NEW.organization_id AND request_id=NEW.id AND revision=1) THEN RAISE EXCEPTION 'service request initial draft is missing' USING ERRCODE='23514'; END IF;RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER trg_service_request_initial_version AFTER INSERT ON service_registration_requests DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.check_service_request_initial_version();
GRANT SELECT,INSERT ON service_registration_requests,service_registration_request_versions TO app_user;
GRANT SELECT ON service_registration_requests,service_registration_request_versions TO app_readonly;
