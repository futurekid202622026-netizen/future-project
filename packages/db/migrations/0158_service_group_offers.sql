-- Group commercial configuration, not enrollment or an allocation of seats.
-- Recovery: retain later writes and restore a verified complete0157 snapshot
-- with matching code/profiles, or apply a forward correction. Never edit0157.
CREATE FUNCTION app.service_offer_definition_valid(v jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
DECLARE k text; n numeric;
BEGIN
 IF v IS NULL OR jsonb_typeof(v)<>'object' OR NOT v ?& ARRAY['levelName','startsOn','endsOn','ageOn','minAgeMonths','ageMaxMode','maxAgeMonths','capacity','paymentOptions','agreement']
 OR v-ARRAY['levelName','startsOn','endsOn','ageOn','minAgeMonths','ageMaxMode','maxAgeMonths','capacity','paymentOptions','agreement']<>'{}'::jsonb THEN RETURN false; END IF;
 IF jsonb_typeof(v->'levelName')<>'string' OR length(v->>'levelName')>100 OR NOT app.service_agreement_draft_valid(v->'agreement') THEN RETURN false; END IF;
 FOREACH k IN ARRAY ARRAY['startsOn','endsOn','ageOn'] LOOP
  IF v->k<>'null'::jsonb THEN
   IF jsonb_typeof(v->k)<>'string' OR v->>k!~'^\d{4}-\d{2}-\d{2}$' OR (v->>k)::date<DATE '0001-01-01' OR to_char((v->>k)::date,'YYYY-MM-DD')<>v->>k THEN RETURN false; END IF;
  END IF;
 END LOOP;
 FOREACH k IN ARRAY ARRAY['minAgeMonths','maxAgeMonths','capacity'] LOOP
  IF v->k<>'null'::jsonb THEN
   IF jsonb_typeof(v->k)<>'number' THEN RETURN false; END IF;
   n:=(v->>k)::numeric;
   IF n<>trunc(n) OR n<(CASE WHEN k='capacity' THEN 1 ELSE 0 END) OR n>(CASE WHEN k='capacity' THEN 10000 ELSE 1200 END) THEN RETURN false; END IF;
  END IF;
 END LOOP;
 IF v->'ageMaxMode' NOT IN('null'::jsonb,'"unbounded"'::jsonb,'"bounded"'::jsonb)
 OR v->'paymentOptions' NOT IN('null'::jsonb,'"full_only"'::jsonb,'"installments_only"'::jsonb,'"full_or_installments"'::jsonb)
 OR (v->>'ageMaxMode' IS DISTINCT FROM 'bounded' AND v->'maxAgeMonths'<>'null'::jsonb)
 OR (v->>'maxAgeMonths')::integer<(v->>'minAgeMonths')::integer
 OR (v->>'endsOn')::date<(v->>'startsOn')::date THEN RETURN false; END IF;
 RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
CREATE FUNCTION app.service_offer_complete(v jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
 SELECT coalesce(app.service_offer_definition_valid(v) AND length(btrim(v->>'levelName'))>0
 AND v->>'startsOn' IS NOT NULL AND v->>'ageOn' IS NOT NULL AND v->>'minAgeMonths' IS NOT NULL
 AND v->>'capacity' IS NOT NULL AND v->>'ageMaxMode' IS NOT NULL
 AND (v->>'ageMaxMode'='unbounded' OR v->>'maxAgeMonths' IS NOT NULL)
 AND v->'agreement'->>'billingModel' IS NOT NULL AND v->'agreement'->>'currency' IS NOT NULL
 AND v->'agreement'->>'amountMinor' IS NOT NULL AND v->'agreement'->>'paymentMode' IS NOT NULL
 AND (v->'agreement'->>'billingModel'<>'fixed_total' OR v->>'endsOn' IS NOT NULL)
 AND (v->'agreement'->>'billingModel'<>'monthly' OR (v->'agreement'->>'monthlyPeriod' IS NOT NULL AND v->>'paymentOptions'='full_only'))
 AND ((v->>'paymentOptions'='full_only' AND v->'agreement'->>'paymentMode'='full') OR
 (v->>'paymentOptions' IN('installments_only','full_or_installments') AND v->'agreement'->>'paymentMode'='installments'
  AND jsonb_array_length(v->'agreement'->'installments')>0
  AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v->'agreement'->'installments') i WHERE i->>'dueOn' IS NULL OR i->>'amountMinor' IS NULL)
  AND (SELECT sum((i->>'amountMinor')::numeric) FROM jsonb_array_elements(v->'agreement'->'installments') i)=(v->'agreement'->>'amountMinor')::numeric)),false)
$$;
CREATE FUNCTION app.service_registration_policy_current(pid uuid, vid uuid, sid uuid, bid uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM service_policies p JOIN service_policy_versions v ON v.organization_id=p.organization_id AND v.policy_id=p.id
 WHERE p.id=pid AND v.id=vid AND p.service_id=sid AND p.category='registration' AND (p.branch_id IS NULL OR p.branch_id=bid)
 AND v.status='approved' AND v.effective_from<=app.organization_today() AND app.course_registration_rules_complete(v.registration_rules)
 AND NOT EXISTS(SELECT 1 FROM service_policy_versions n WHERE n.organization_id=p.organization_id AND n.policy_id=p.id AND n.status='approved' AND n.effective_from<=app.organization_today() AND n.version_number>v.version_number))
$$;
CREATE TABLE service_offers(
 id uuid PRIMARY KEY DEFAULT app.uuid_v7(),organization_id uuid NOT NULL,service_id uuid NOT NULL,group_id uuid NOT NULL,branch_id uuid NOT NULL,
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 200),group_name text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),created_by uuid NOT NULL,
 UNIQUE(organization_id,id),UNIQUE(organization_id,group_id),
 FOREIGN KEY(organization_id,service_id) REFERENCES education_services(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,group_id) REFERENCES service_groups(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,branch_id) REFERENCES branches(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,created_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT
);
SELECT app.make_append_only('service_offers');SELECT app.enable_rls('service_offers');
CREATE POLICY service_offer_admin ON service_offers FOR ALL USING(app.role()='super_admin') WITH CHECK(app.role()='super_admin');
CREATE TABLE service_offer_versions(
 id uuid PRIMARY KEY DEFAULT app.uuid_v7(),organization_id uuid NOT NULL,offer_id uuid NOT NULL,
 version_number integer NOT NULL CHECK(version_number>0),revision bigint NOT NULL DEFAULT 1 CHECK(revision>0),
 status text NOT NULL DEFAULT 'draft' CHECK(status IN('draft','returned','submitted','approved')),
 definition jsonb NOT NULL CHECK(app.service_offer_definition_valid(definition)),
 policy_id uuid,policy_version_id uuid,policy_snapshot jsonb,effective_from date CHECK(effective_from>=DATE '0001-01-01'),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
 approved_at timestamptz,approved_by uuid,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),created_by uuid NOT NULL,updated_by uuid NOT NULL,
 UNIQUE(organization_id,id),UNIQUE(organization_id,offer_id,version_number),
 FOREIGN KEY(organization_id,offer_id) REFERENCES service_offers(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,policy_id) REFERENCES service_policies(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,policy_version_id) REFERENCES service_policy_versions(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,created_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,updated_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,approved_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT,
 CHECK((policy_id IS NULL)=(policy_version_id IS NULL)),CHECK((policy_id IS NULL)=(policy_snapshot IS NULL)),
 CHECK((status='approved')=(approved_at IS NOT NULL AND approved_by IS NOT NULL)),CHECK(status='approved' OR (approved_at IS NULL AND approved_by IS NULL))
);
CREATE UNIQUE INDEX service_offer_open_version ON service_offer_versions(organization_id,offer_id) WHERE status<>'approved';
SELECT app.attach_standard_triggers('service_offer_versions');SELECT app.enable_rls('service_offer_versions');
CREATE POLICY service_offer_version_admin ON service_offer_versions FOR ALL USING(app.role()='super_admin') WITH CHECK(app.role()='super_admin');
CREATE FUNCTION app.guard_service_offer() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF app.role() IS DISTINCT FROM 'super_admin' OR app.user_id() IS NULL OR NEW.organization_id IS DISTINCT FROM app.org_id() THEN RAISE EXCEPTION 'offers require the current administrator' USING ERRCODE='42501'; END IF;
 SELECT g.branch_id,g.name INTO NEW.branch_id,NEW.group_name FROM service_groups g WHERE g.organization_id=NEW.organization_id AND g.id=NEW.group_id AND g.service_id=NEW.service_id AND g.status='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'offer requires a matching active group' USING ERRCODE='23514'; END IF;
 NEW.created_by:=app.user_id();NEW.created_at:=now();RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_service_offer BEFORE INSERT ON service_offers FOR EACH ROW EXECUTE FUNCTION app.guard_service_offer();
CREATE FUNCTION app.guard_service_offer_version() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE parent service_offers%ROWTYPE; next_number integer;
BEGIN
 IF app.role() IS DISTINCT FROM 'super_admin' OR app.user_id() IS NULL OR NEW.organization_id IS DISTINCT FROM app.org_id() THEN RAISE EXCEPTION 'offers require the current administrator' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-offer:'||NEW.offer_id::text,0));
 SELECT * INTO parent FROM service_offers WHERE organization_id=NEW.organization_id AND id=NEW.offer_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'offer not found' USING ERRCODE='23514'; END IF;
 IF TG_OP='INSERT' THEN
  SELECT coalesce(max(version_number),0)+1 INTO next_number FROM service_offer_versions WHERE organization_id=NEW.organization_id AND offer_id=NEW.offer_id;
  IF NEW.version_number IS DISTINCT FROM next_number OR NEW.status<>'draft' OR NEW.revision<>1 OR NEW.approved_at IS NOT NULL OR NEW.approved_by IS NOT NULL THEN RAISE EXCEPTION 'new offer versions must be sequential drafts' USING ERRCODE='23514'; END IF;
  NEW.created_at:=now();NEW.created_by:=app.user_id();
 ELSE
  IF OLD.status='approved' THEN RAISE EXCEPTION 'approved offer versions are immutable' USING ERRCODE='23001'; END IF;
  IF (NEW.id,NEW.organization_id,NEW.offer_id,NEW.version_number,NEW.created_at,NEW.created_by) IS DISTINCT FROM (OLD.id,OLD.organization_id,OLD.offer_id,OLD.version_number,OLD.created_at,OLD.created_by) OR NEW.revision IS DISTINCT FROM OLD.revision+1 THEN RAISE EXCEPTION 'offer identity or revision changed' USING ERRCODE='23514'; END IF;
  IF NOT ((OLD.status IN('draft','returned') AND NEW.status IN(OLD.status,'submitted')) OR (OLD.status='submitted' AND NEW.status IN('returned','approved'))) THEN RAISE EXCEPTION 'invalid offer transition' USING ERRCODE='23514'; END IF;
  IF (OLD.status='submitted' OR NEW.status IS DISTINCT FROM OLD.status) AND (NEW.definition,NEW.policy_id,NEW.policy_version_id,NEW.effective_from,NEW.policy_snapshot) IS DISTINCT FROM (OLD.definition,OLD.policy_id,OLD.policy_version_id,OLD.effective_from,OLD.policy_snapshot) THEN RAISE EXCEPTION 'save the offer draft before submitting; submitted content is locked' USING ERRCODE='23514'; END IF;
 END IF;
 NEW.policy_snapshot:=NULL;
 IF NEW.policy_id IS NOT NULL THEN
  SELECT jsonb_build_object('name',p.name,'content',v.content,'registrationRules',v.registration_rules) INTO NEW.policy_snapshot FROM service_policies p JOIN service_policy_versions v ON v.organization_id=p.organization_id AND v.policy_id=p.id
  WHERE p.organization_id=NEW.organization_id AND p.id=NEW.policy_id AND v.id=NEW.policy_version_id AND p.service_id=parent.service_id AND p.category='registration' AND (p.branch_id IS NULL OR p.branch_id=parent.branch_id) FOR SHARE OF v;
  IF NOT FOUND THEN RAISE EXCEPTION 'offer policy does not match its service and branch' USING ERRCODE='23514'; END IF;
 END IF;
 IF NEW.status IN('submitted','approved') THEN
  IF NOT app.service_offer_complete(NEW.definition) OR NEW.effective_from IS NULL OR NEW.effective_from<app.organization_today() THEN RAISE EXCEPTION 'complete the offer and current or future effective date' USING ERRCODE='23514'; END IF;
  IF NOT app.service_registration_policy_current(NEW.policy_id,NEW.policy_version_id,parent.service_id,parent.branch_id) THEN RAISE EXCEPTION 'offer requires current approved registration rules' USING ERRCODE='23514'; END IF;
  PERFORM 1 FROM education_services s JOIN service_groups g ON g.service_id=s.id AND g.organization_id=s.organization_id JOIN branches b ON b.id=g.branch_id AND b.organization_id=g.organization_id
   WHERE s.organization_id=NEW.organization_id AND s.id=parent.service_id AND s.status='active' AND g.id=parent.group_id AND g.branch_id=parent.branch_id AND g.status='active' AND b.status='active' AND b.deleted_at IS NULL FOR SHARE OF s,g,b;
  IF NOT FOUND THEN RAISE EXCEPTION 'offer requires active service, group and branch' USING ERRCODE='23514'; END IF;
  IF NEW.definition->'agreement'->>'currency' IS DISTINCT FROM (SELECT currency FROM organizations WHERE id=NEW.organization_id) THEN RAISE EXCEPTION 'offer currency must match the organization currency' USING ERRCODE='23514'; END IF;
 END IF;
 IF NEW.status='approved' THEN NEW.approved_at:=now();NEW.approved_by:=app.user_id();ELSE NEW.approved_at:=NULL;NEW.approved_by:=NULL;END IF;
 NEW.updated_at:=now();NEW.updated_by:=app.user_id();NEW.reason:=btrim(NEW.reason);RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_service_offer_version BEFORE INSERT OR UPDATE ON service_offer_versions FOR EACH ROW EXECUTE FUNCTION app.guard_service_offer_version();
CREATE FUNCTION app.service_offer_current(vid uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM service_offer_versions v JOIN service_offers o ON o.organization_id=v.organization_id AND o.id=v.offer_id
 JOIN education_services s ON s.organization_id=o.organization_id AND s.id=o.service_id JOIN service_groups g ON g.organization_id=o.organization_id AND g.id=o.group_id JOIN branches b ON b.organization_id=o.organization_id AND b.id=o.branch_id
 WHERE v.id=vid AND v.status='approved' AND v.effective_from<=app.organization_today() AND s.status='active' AND g.status='active' AND g.service_id=o.service_id AND g.branch_id=o.branch_id AND b.status='active' AND b.deleted_at IS NULL
 AND v.definition->'agreement'->>'currency'=(SELECT currency FROM organizations WHERE id=o.organization_id)
 AND app.service_registration_policy_current(v.policy_id,v.policy_version_id,o.service_id,o.branch_id)
 AND NOT EXISTS(SELECT 1 FROM service_offer_versions n WHERE n.organization_id=v.organization_id AND n.offer_id=v.offer_id AND n.status='approved' AND n.effective_from<=app.organization_today() AND n.version_number>v.version_number))
$$;
CREATE FUNCTION app.completed_age_months(dob date, on_date date) RETURNS integer LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
DECLARE months integer;
BEGIN
 IF dob IS NULL OR on_date IS NULL THEN RETURN NULL; END IF;
 IF on_date<dob THEN RETURN -1; END IF;
 months:=(extract(year FROM on_date)::integer-extract(year FROM dob)::integer)*12+extract(month FROM on_date)::integer-extract(month FROM dob)::integer;
 IF (dob+make_interval(months=>months))::date>on_date THEN months:=months-1; END IF;
 RETURN months;
END $$;
ALTER TABLE service_registration_request_versions ADD COLUMN offer_version_id uuid,ADD COLUMN offer_snapshot jsonb,
 ADD FOREIGN KEY(organization_id,offer_version_id) REFERENCES service_offer_versions(organization_id,id) ON DELETE RESTRICT,
 ADD CHECK((offer_version_id IS NULL)=(offer_snapshot IS NULL));
CREATE FUNCTION app.guard_request_offer_reference() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE v service_offer_versions%ROWTYPE; o service_offers%ROWTYPE; r service_registration_requests%ROWTYPE; expected jsonb; mode text;
BEGIN
 NEW.offer_snapshot:=NULL;
 IF NEW.offer_version_id IS NULL THEN RETURN NEW; END IF;
 SELECT * INTO v FROM service_offer_versions WHERE organization_id=NEW.organization_id AND id=NEW.offer_version_id AND status='approved' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'request requires an approved offer version' USING ERRCODE='23514'; END IF;
 SELECT * INTO o FROM service_offers WHERE organization_id=NEW.organization_id AND id=v.offer_id;
 SELECT * INTO r FROM service_registration_requests WHERE organization_id=NEW.organization_id AND id=NEW.request_id;
 IF (r.service_id,r.branch_id,NEW.group_id,NEW.policy_id,NEW.policy_version_id,NEW.level_name) IS DISTINCT FROM (o.service_id,o.branch_id,o.group_id,v.policy_id,v.policy_version_id,v.definition->>'levelName') THEN RAISE EXCEPTION 'request does not match the approved offer' USING ERRCODE='23514'; END IF;
 mode:=NEW.agreement->>'paymentMode';expected:=v.definition->'agreement';
 IF mode='full' AND v.definition->>'paymentOptions' IN('full_only','full_or_installments') THEN expected:=jsonb_set(jsonb_set(expected,'{paymentMode}','"full"'::jsonb),'{installments}','[]'::jsonb);
 ELSIF mode='installments' AND v.definition->>'paymentOptions' IN('installments_only','full_or_installments') THEN NULL;
 ELSE RAISE EXCEPTION 'payment mode is not offered' USING ERRCODE='23514'; END IF;
 IF NEW.agreement IS DISTINCT FROM expected THEN RAISE EXCEPTION 'detach the offer before changing its price or schedule' USING ERRCODE='23514'; END IF;
 NEW.offer_snapshot:=jsonb_build_object('id',o.id,'name',o.name,'versionId',v.id,'versionNumber',v.version_number,'definition',v.definition,'effectiveFrom',v.effective_from);
 RETURN NEW;
END $$;
-- Trigger order: the existing0157 guard validates and derives policy/group first.
CREATE TRIGGER trg_zz_request_offer_reference BEFORE INSERT ON service_registration_request_versions FOR EACH ROW EXECUTE FUNCTION app.guard_request_offer_reference();
GRANT SELECT,INSERT ON service_offers TO app_user;
GRANT SELECT,INSERT,UPDATE ON service_offer_versions TO app_user;
GRANT SELECT ON service_offers,service_offer_versions TO app_readonly;
