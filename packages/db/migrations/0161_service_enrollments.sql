-- Confirm an issued service agreement and allocate a dated seat atomically.
-- No existing financial entry or nursery enrollment is changed. Refunds do not
-- remove seats: cancellation/release is a separate, explicitly authorized flow.
-- Recovery requires a verified complete0160 snapshot plus later-write recovery,
-- or a forward correction. Never rewrite0160 or earlier applied migrations.
CREATE TABLE service_enrollments(
 id uuid PRIMARY KEY DEFAULT app.uuid_v7(),organization_id uuid NOT NULL,
 request_id uuid NOT NULL,request_revision bigint NOT NULL,invoice_issue_id uuid NOT NULL,
 learner_id uuid NOT NULL,service_id uuid NOT NULL,group_id uuid NOT NULL,branch_id uuid NOT NULL,
 starts_on date NOT NULL,ends_on date NOT NULL CHECK(ends_on>=starts_on),
 registration_rules jsonb NOT NULL CHECK(app.course_registration_rules_complete(registration_rules)),
 required_invoice_id uuid NOT NULL,required_payment_minor bigint NOT NULL CHECK(required_payment_minor>=0),
 capacity_version_id uuid NOT NULL,capacity_limit integer NOT NULL CHECK(capacity_limit BETWEEN 1 AND 10000),
 confirmed_at timestamptz NOT NULL DEFAULT now(),confirmed_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),created_by uuid NOT NULL,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
 UNIQUE(organization_id,id),UNIQUE(organization_id,request_id),
 FOREIGN KEY(organization_id,request_id,request_revision) REFERENCES service_registration_request_versions(organization_id,request_id,revision) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,invoice_issue_id) REFERENCES service_invoice_issues(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,learner_id) REFERENCES learners(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,service_id) REFERENCES education_services(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,group_id) REFERENCES service_groups(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,branch_id) REFERENCES branches(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,required_invoice_id) REFERENCES invoices(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,capacity_version_id) REFERENCES service_offer_versions(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,confirmed_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,created_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT
);
CREATE INDEX service_enrollment_group_dates ON service_enrollments(organization_id,group_id,starts_on,ends_on);
CREATE INDEX service_enrollment_learner_dates ON service_enrollments(organization_id,learner_id,service_id,starts_on,ends_on);
SELECT app.make_append_only('service_enrollments');SELECT app.enable_rls('service_enrollments');
CREATE POLICY service_enrollment_read ON service_enrollments FOR SELECT USING(app.role()='super_admin' AND app.learner_identity_read());
CREATE POLICY service_enrollment_insert ON service_enrollments FOR INSERT WITH CHECK(app.role()='super_admin' AND app.learner_identity_read() AND app.learner_identity_write() AND app.has_permission('services.read') AND app.has_permission('finance') AND app.has_permission('finance.read'));
GRANT SELECT,INSERT ON service_enrollments TO app_user;

-- Occupancy peaks at the candidate start or an existing enrollment's start.
-- Counting all overlaps would reject valid disjoint seats within a longer term.
CREATE FUNCTION app.service_group_seat_usage(gid uuid,from_date date,to_date date) RETURNS integer
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 WITH points AS(
  SELECT from_date AS day UNION
  SELECT e.starts_on FROM service_enrollments e WHERE e.organization_id=app.org_id() AND e.group_id=gid AND e.starts_on BETWEEN from_date AND to_date
 ),occupancy AS(
  SELECT (SELECT count(*) FROM service_enrollments e WHERE e.organization_id=app.org_id() AND e.group_id=gid AND e.starts_on<=p.day AND e.ends_on>=p.day) AS used FROM points p
 ) SELECT coalesce(max(used),0)::integer FROM occupancy
$$;

CREATE FUNCTION app.guard_service_enrollment() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE r service_registration_requests%ROWTYPE;v service_registration_request_versions%ROWTYPE;
 issue service_invoice_issues%ROWTYPE;live service_offer_versions%ROWTYPE;first_invoice invoices%ROWTYPE;
 rules jsonb;required bigint;paid bigint;used integer;live_offer uuid;learner_dob date;age_months integer;
BEGIN
 IF NEW.organization_id IS DISTINCT FROM app.org_id() OR app.role() IS DISTINCT FROM 'super_admin' OR app.user_id() IS NULL
  OR NOT app.learner_identity_read() OR NOT app.learner_identity_write() OR NOT app.has_permission('services.read') OR NOT app.has_permission('finance') OR NOT app.has_permission('finance.read') THEN RAISE EXCEPTION 'service confirmation requires the authorized administrator' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-request:'||NEW.request_id::text,0));
 SELECT * INTO r FROM service_registration_requests WHERE organization_id=NEW.organization_id AND id=NEW.request_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'service confirmation request not found' USING ERRCODE='23514';END IF;
 SELECT * INTO v FROM service_registration_request_versions WHERE organization_id=NEW.organization_id AND request_id=r.id ORDER BY revision DESC LIMIT 1;
 IF v.revision IS DISTINCT FROM NEW.request_revision THEN RAISE EXCEPTION 'service confirmation request revision changed' USING ERRCODE='23514';END IF;
 SELECT * INTO issue FROM service_invoice_issues WHERE organization_id=NEW.organization_id AND request_id=r.id AND request_revision=v.revision;
 IF NOT FOUND OR v.agreement->>'billingModel' IS DISTINCT FROM 'fixed_total' THEN RAISE EXCEPTION 'issue the fixed total agreement before confirming registration' USING ERRCODE='23514';END IF;
 IF v.group_id IS NULL OR v.starts_on IS NULL OR v.ends_on IS NULL OR v.ends_on<app.organization_today() THEN RAISE EXCEPTION 'service confirmation requires a current or future dated group' USING ERRCODE='23514';END IF;
 rules:=v.policy_snapshot->'registrationRules';
 IF NOT coalesce(app.course_registration_rules_complete(rules),false) THEN RAISE EXCEPTION 'service confirmation requires saved complete registration rules' USING ERRCODE='23514';END IF;
 -- A billed agreement's immutable approved snapshots remain authoritative even
 -- after a new price/rules version. Only operational capacity is read live.
 IF v.offer_snapshot IS NULL OR v.policy_snapshot->>'status' IS DISTINCT FROM 'approved'
  OR NOT EXISTS(SELECT 1 FROM service_offer_versions WHERE organization_id=NEW.organization_id AND id=v.offer_version_id AND status='approved') THEN RAISE EXCEPTION 'service confirmation requires an approved billed agreement' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-enrollment-learner:'||NEW.organization_id::text||':'||r.learner_id::text||':'||r.service_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('service-group-seats:'||NEW.organization_id::text||':'||v.group_id::text,0));
 SELECT o.id INTO live_offer FROM service_offers o WHERE o.organization_id=NEW.organization_id AND o.group_id=v.group_id AND o.service_id=r.service_id AND o.branch_id=r.branch_id;
 IF live_offer IS NULL THEN RAISE EXCEPTION 'service confirmation requires an active group plan' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-offer:'||live_offer::text,0));
 SELECT * INTO live FROM service_offer_versions WHERE organization_id=NEW.organization_id AND offer_id=live_offer AND status='approved' AND effective_from<=app.organization_today() ORDER BY version_number DESC LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'service confirmation requires an effective capacity plan' USING ERRCODE='23514';END IF;
 PERFORM 1 FROM education_services s JOIN service_groups g ON g.organization_id=s.organization_id AND g.service_id=s.id JOIN branches b ON b.organization_id=g.organization_id AND b.id=g.branch_id
  WHERE s.organization_id=NEW.organization_id AND s.id=r.service_id AND s.status='active' AND g.id=v.group_id AND g.branch_id=r.branch_id AND g.status='active' AND b.status='active' AND b.deleted_at IS NULL FOR SHARE OF s,g,b;
 IF NOT FOUND THEN RAISE EXCEPTION 'service confirmation requires active service group and branch' USING ERRCODE='23514';END IF;
 SELECT dob INTO learner_dob FROM learners WHERE organization_id=NEW.organization_id AND id=r.learner_id FOR SHARE;
 age_months:=app.completed_age_months(learner_dob,(v.offer_snapshot->'definition'->>'ageOn')::date);
 IF age_months IS NULL OR age_months<(v.offer_snapshot->'definition'->>'minAgeMonths')::integer OR (v.offer_snapshot->'definition'->>'ageMaxMode'='bounded' AND age_months>(v.offer_snapshot->'definition'->>'maxAgeMonths')::integer) THEN RAISE EXCEPTION 'learner age is outside the saved plan' USING ERRCODE='23514';END IF;
 IF EXISTS(SELECT 1 FROM service_enrollments e WHERE e.organization_id=NEW.organization_id AND e.learner_id=r.learner_id AND e.service_id=r.service_id AND e.starts_on<=v.ends_on AND e.ends_on>=v.starts_on) THEN RAISE EXCEPTION 'learner already has an overlapping registration for this service' USING ERRCODE='23514';END IF;
 used:=app.service_group_seat_usage(v.group_id,v.starts_on,v.ends_on);
 IF used>=(live.definition->>'capacity')::integer THEN RAISE EXCEPTION 'no service group seats remain for this period' USING ERRCODE='23514';END IF;
 SELECT * INTO first_invoice FROM invoices WHERE organization_id=NEW.organization_id AND service_issue_id=issue.id AND service_line=1 AND reverses_invoice_id IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'service confirmation invoice is missing' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(first_invoice.id::text,0));
 required:=CASE WHEN rules->>'seatConfirmation'='after_payment' THEN first_invoice.amount_minor ELSE 0 END;
 SELECT coalesce(sum(amount_minor),0) INTO paid FROM payment_allocations WHERE organization_id=NEW.organization_id AND invoice_id=first_invoice.id;
 IF paid<required THEN RAISE EXCEPTION 'pay the first agreed installment or full one time invoice before confirmation' USING ERRCODE='23514';END IF;
 IF (NEW.invoice_issue_id IS NOT NULL AND NEW.invoice_issue_id IS DISTINCT FROM issue.id)
  OR (NEW.learner_id IS NOT NULL AND NEW.learner_id IS DISTINCT FROM r.learner_id)
  OR (NEW.service_id IS NOT NULL AND NEW.service_id IS DISTINCT FROM r.service_id)
  OR (NEW.group_id IS NOT NULL AND NEW.group_id IS DISTINCT FROM v.group_id)
  OR (NEW.branch_id IS NOT NULL AND NEW.branch_id IS DISTINCT FROM r.branch_id)
  OR (NEW.starts_on IS NOT NULL AND NEW.starts_on IS DISTINCT FROM v.starts_on)
  OR (NEW.ends_on IS NOT NULL AND NEW.ends_on IS DISTINCT FROM v.ends_on)
  OR (NEW.registration_rules IS NOT NULL AND NEW.registration_rules IS DISTINCT FROM rules)
  OR (NEW.required_invoice_id IS NOT NULL AND NEW.required_invoice_id IS DISTINCT FROM first_invoice.id)
  OR (NEW.required_payment_minor IS NOT NULL AND NEW.required_payment_minor IS DISTINCT FROM required)
  OR (NEW.capacity_version_id IS NOT NULL AND NEW.capacity_version_id IS DISTINCT FROM live.id)
  OR (NEW.capacity_limit IS NOT NULL AND NEW.capacity_limit IS DISTINCT FROM (live.definition->>'capacity')::integer)
  OR (NEW.confirmed_by IS NOT NULL AND NEW.confirmed_by IS DISTINCT FROM app.user_id())
  OR NEW.confirmed_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'service confirmation facts are derived from the saved agreement' USING ERRCODE='23514';END IF;
 NEW.invoice_issue_id:=issue.id;NEW.learner_id:=r.learner_id;NEW.service_id:=r.service_id;NEW.group_id:=v.group_id;NEW.branch_id:=r.branch_id;
 NEW.starts_on:=v.starts_on;NEW.ends_on:=v.ends_on;NEW.registration_rules:=rules;NEW.required_invoice_id:=first_invoice.id;NEW.required_payment_minor:=required;
 NEW.capacity_version_id:=live.id;NEW.capacity_limit:=(live.definition->>'capacity')::integer;NEW.confirmed_at:=now();NEW.confirmed_by:=app.user_id();NEW.reason:=btrim(NEW.reason);
 NEW.created_at:=now();NEW.created_by:=app.user_id();
 RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_service_enrollment BEFORE INSERT ON service_enrollments FOR EACH ROW EXECUTE FUNCTION app.guard_service_enrollment();

CREATE FUNCTION app.freeze_confirmed_service_request() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('service-request:'||NEW.request_id::text,0));
 IF EXISTS(SELECT 1 FROM service_enrollments WHERE organization_id=NEW.organization_id AND request_id=NEW.request_id) THEN RAISE EXCEPTION 'the confirmed service agreement is locked' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_aaa_freeze_confirmed_service_request BEFORE INSERT ON service_registration_request_versions FOR EACH ROW EXECUTE FUNCTION app.freeze_confirmed_service_request();
