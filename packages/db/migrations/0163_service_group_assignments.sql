-- Actual billed registration may wait for its first staff-assigned group.
-- Existing financial/identity facts and migrations <=0162 remain immutable.
-- Recovery: verified complete0162 restore plus later writes, or forward repair.
ALTER TABLE service_enrollments ALTER COLUMN group_id DROP NOT NULL,
 ALTER COLUMN capacity_version_id DROP NOT NULL,ALTER COLUMN capacity_limit DROP NOT NULL,
 ADD CONSTRAINT service_enrollment_group_capacity CHECK(
 (group_id IS NULL AND capacity_version_id IS NULL AND capacity_limit IS NULL) OR
 (group_id IS NOT NULL AND capacity_version_id IS NOT NULL AND capacity_limit IS NOT NULL));

CREATE TABLE service_group_assignments(
 id uuid PRIMARY KEY DEFAULT app.uuid_v7(),organization_id uuid NOT NULL,
 enrollment_id uuid NOT NULL,request_id uuid NOT NULL,request_revision bigint NOT NULL,
 learner_id uuid NOT NULL,service_id uuid NOT NULL,branch_id uuid NOT NULL,group_id uuid NOT NULL,
 group_name text NOT NULL,delivery_mode text NOT NULL CHECK(delivery_mode IN('in_person','online')),
 starts_on date NOT NULL,ends_on date CHECK(ends_on>=starts_on),
 capacity_version_id uuid NOT NULL,capacity_limit integer NOT NULL CHECK(capacity_limit BETWEEN 1 AND 10000),
 assigned_at timestamptz NOT NULL DEFAULT now(),assigned_by uuid NOT NULL,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
 created_at timestamptz NOT NULL DEFAULT now(),created_by uuid NOT NULL,
 UNIQUE(organization_id,id),UNIQUE(organization_id,enrollment_id),
 FOREIGN KEY(organization_id,enrollment_id) REFERENCES service_enrollments(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,request_id,request_revision) REFERENCES service_registration_request_versions(organization_id,request_id,revision) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,learner_id) REFERENCES learners(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,service_id) REFERENCES education_services(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,branch_id) REFERENCES branches(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,group_id) REFERENCES service_groups(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,capacity_version_id) REFERENCES service_offer_versions(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,assigned_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,created_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT
);
CREATE INDEX service_group_assignment_dates ON service_group_assignments(organization_id,group_id,starts_on,ends_on);
SELECT app.make_append_only('service_group_assignments');SELECT app.enable_rls('service_group_assignments');
CREATE POLICY service_group_assignment_read ON service_group_assignments FOR SELECT USING(app.role()='super_admin' AND app.learner_identity_read() AND app.has_permission('services.read') AND app.has_permission('finance') AND app.has_permission('finance.read'));
CREATE POLICY service_group_assignment_insert ON service_group_assignments FOR INSERT WITH CHECK(app.role()='super_admin' AND app.learner_identity_read() AND app.learner_identity_write() AND app.has_permission('services.read') AND app.has_permission('finance') AND app.has_permission('finance.read'));
GRANT SELECT,INSERT ON service_group_assignments TO app_user;

-- Operational group changes only through the immutable first-assignment fact.
CREATE FUNCTION app.service_request_operational_group(rid uuid,rev bigint) RETURNS uuid
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT coalesce(a.group_id,v.group_id,CASE WHEN v.policy_snapshot->'registrationRules'->>'groupSelection'='staff_assignment' THEN (v.offer_snapshot->>'sourceGroupId')::uuid END)
 FROM service_registration_request_versions v LEFT JOIN service_group_assignments a ON a.organization_id=v.organization_id AND a.request_id=v.request_id AND a.request_revision=v.revision
 WHERE v.organization_id=app.org_id() AND v.request_id=rid AND v.revision=rev
$$;

CREATE OR REPLACE FUNCTION app.guard_request_offer_reference() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE v service_offer_versions%ROWTYPE; o service_offers%ROWTYPE; r service_registration_requests%ROWTYPE; expected jsonb; mode text; g service_groups%ROWTYPE;
BEGIN
 NEW.offer_snapshot:=NULL;
 IF NEW.offer_version_id IS NULL THEN RETURN NEW; END IF;
 SELECT * INTO v FROM service_offer_versions WHERE organization_id=NEW.organization_id AND id=NEW.offer_version_id AND status='approved' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'request requires an approved offer version' USING ERRCODE='23514'; END IF;
 SELECT * INTO o FROM service_offers WHERE organization_id=NEW.organization_id AND id=v.offer_id;
 SELECT * INTO r FROM service_registration_requests WHERE organization_id=NEW.organization_id AND id=NEW.request_id;
 IF (r.service_id,r.branch_id,NEW.policy_id,NEW.policy_version_id,NEW.level_name) IS DISTINCT FROM (o.service_id,o.branch_id,v.policy_id,v.policy_version_id,v.definition->>'levelName') OR (NEW.group_id IS NOT NULL AND NEW.group_id IS DISTINCT FROM o.group_id) OR (NEW.group_id IS NULL AND NEW.policy_snapshot->'registrationRules'->>'groupSelection' IS DISTINCT FROM 'staff_assignment') THEN RAISE EXCEPTION 'request does not match the approved offer' USING ERRCODE='23514'; END IF;
 mode:=NEW.agreement->>'paymentMode';expected:=v.definition->'agreement';
 IF mode='full' AND v.definition->>'paymentOptions' IN('full_only','full_or_installments') THEN expected:=jsonb_set(jsonb_set(expected,'{paymentMode}','"full"'::jsonb),'{installments}','[]'::jsonb);
 ELSIF mode='installments' AND v.definition->>'paymentOptions' IN('installments_only','full_or_installments') THEN NULL;
 ELSE RAISE EXCEPTION 'payment mode is not offered' USING ERRCODE='23514'; END IF;
 IF NEW.agreement IS DISTINCT FROM expected THEN RAISE EXCEPTION 'detach the offer before changing its price or schedule' USING ERRCODE='23514'; END IF;
 SELECT * INTO g FROM service_groups WHERE organization_id=NEW.organization_id AND id=o.group_id FOR SHARE;
 NEW.offer_snapshot:=jsonb_build_object('id',o.id,'name',o.name,'versionId',v.id,'versionNumber',v.version_number,'definition',v.definition,'effectiveFrom',v.effective_from,'sourceGroupId',g.id,'sourceGroupName',g.name,'deliveryMode',g.delivery_mode);
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION app.guard_service_invoice_issue() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE r service_registration_requests%ROWTYPE;v service_registration_request_versions%ROWTYPE;a finance_ledger_accounts%ROWTYPE;
 o service_offer_versions%ROWTYPE;d jsonb;age_months integer;mode text;
BEGIN
 IF NEW.organization_id IS DISTINCT FROM app.org_id() OR app.role() IS DISTINCT FROM 'super_admin' OR app.user_id() IS NULL
  OR NOT app.learner_identity_read() OR NOT app.has_permission('services.read') OR NOT app.can_finance_operation('finance.issue') THEN RAISE EXCEPTION 'service invoice issue requires the authorized administrator' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-request:'||NEW.request_id::text,0));
 SELECT * INTO r FROM service_registration_requests WHERE organization_id=NEW.organization_id AND id=NEW.request_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'service invoice request not found' USING ERRCODE='23514';END IF;
 SELECT * INTO v FROM service_registration_request_versions WHERE organization_id=NEW.organization_id AND request_id=r.id ORDER BY revision DESC LIMIT 1;
 IF v.revision IS DISTINCT FROM NEW.request_revision THEN RAISE EXCEPTION 'service invoice request revision changed' USING ERRCODE='23514';END IF;
 SELECT * INTO o FROM service_offer_versions WHERE organization_id=NEW.organization_id AND id=v.offer_version_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'service invoice requires a current approved plan' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-policy:'||o.policy_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('service-offer:'||o.offer_id::text,0));
 PERFORM 1 FROM education_services s JOIN service_groups g ON g.organization_id=s.organization_id AND g.service_id=s.id JOIN branches b ON b.organization_id=g.organization_id AND b.id=g.branch_id
  WHERE s.organization_id=NEW.organization_id AND s.id=r.service_id AND s.status='active' AND g.id=app.service_request_operational_group(v.request_id,v.revision) AND g.branch_id=r.branch_id AND g.status='active' AND b.status='active' AND b.deleted_at IS NULL FOR SHARE OF s,g,b;
 IF NOT FOUND OR NOT app.service_offer_current(v.offer_version_id) THEN RAISE EXCEPTION 'service invoice requires a current approved plan' USING ERRCODE='23514';END IF;
 d:=o.definition;
 SELECT app.completed_age_months(dob,(d->>'ageOn')::date) INTO age_months FROM learners WHERE organization_id=NEW.organization_id AND id=r.learner_id FOR SHARE;
 IF age_months IS NULL OR age_months<(d->>'minAgeMonths')::integer OR (d->>'ageMaxMode'='bounded' AND age_months>(d->>'maxAgeMonths')::integer) THEN RAISE EXCEPTION 'learner age is outside the approved plan' USING ERRCODE='23514';END IF;
 IF v.agreement->>'billingModel' IS DISTINCT FROM 'fixed_total' OR (v.agreement->>'amountMinor')::bigint IS NULL OR (v.agreement->>'amountMinor')::bigint<=0 THEN RAISE EXCEPTION 'service invoices currently require a positive fixed total agreement' USING ERRCODE='23514';END IF;
 IF v.starts_on IS NULL OR v.ends_on IS NULL OR (v.starts_on,v.ends_on) IS DISTINCT FROM ((d->>'startsOn')::date,(d->>'endsOn')::date) THEN RAISE EXCEPTION 'service request period does not match the approved plan' USING ERRCODE='23514';END IF;
 mode:=v.agreement->>'paymentMode';
 IF mode='full' THEN
  IF NEW.due_on IS NULL OR NEW.due_on<app.organization_today() THEN RAISE EXCEPTION 'choose a current or future invoice due date' USING ERRCODE='23514';END IF;
 ELSIF mode='installments' THEN
  IF NEW.due_on IS NOT NULL OR jsonb_array_length(v.agreement->'installments')=0
   OR EXISTS(SELECT 1 FROM jsonb_array_elements(v.agreement->'installments') i WHERE i->>'dueOn' IS NULL OR (i->>'dueOn')::date<app.organization_today() OR (i->>'amountMinor')::bigint IS NULL OR (i->>'amountMinor')::bigint<=0)
   OR (SELECT sum((i->>'amountMinor')::bigint) FROM jsonb_array_elements(v.agreement->'installments') i) IS DISTINCT FROM (v.agreement->>'amountMinor')::bigint THEN RAISE EXCEPTION 'complete a current or future installment schedule before issuance' USING ERRCODE='23514';END IF;
 ELSE RAISE EXCEPTION 'choose an agreed payment mode before issuance' USING ERRCODE='23514';END IF;
 SELECT * INTO a FROM finance_ledger_accounts WHERE organization_id=NEW.organization_id AND id=NEW.account_id;
 IF NOT FOUND OR a.kind<>'service' OR (a.learner_id,a.service_id,a.branch_id,a.currency::text) IS DISTINCT FROM (r.learner_id,r.service_id,r.branch_id,v.agreement->>'currency') THEN RAISE EXCEPTION 'service invoice account does not match the agreement' USING ERRCODE='23514';END IF;
 NEW.created_by:=app.user_id();NEW.created_at:=now();NEW.reason:=btrim(NEW.reason);RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION app.guard_service_monthly_agreement() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE r service_registration_requests%ROWTYPE;v service_registration_request_versions%ROWTYPE;o service_offer_versions%ROWTYPE;a finance_ledger_accounts%ROWTYPE;age_months integer;d jsonb;
BEGIN
 IF NEW.organization_id IS DISTINCT FROM app.org_id() OR app.role() IS DISTINCT FROM 'super_admin' OR app.user_id() IS NULL OR NOT app.learner_identity_read() OR NOT app.has_permission('services.read') OR NOT app.can_finance_operation('finance.issue') THEN RAISE EXCEPTION 'monthly billing requires the authorized administrator' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-request:'||NEW.request_id::text,0));
 SELECT * INTO r FROM service_registration_requests WHERE organization_id=NEW.organization_id AND id=NEW.request_id;
 SELECT * INTO v FROM service_registration_request_versions WHERE organization_id=NEW.organization_id AND request_id=NEW.request_id ORDER BY revision DESC LIMIT 1;
 IF r.id IS NULL OR v.revision IS DISTINCT FROM NEW.request_revision THEN RAISE EXCEPTION 'monthly agreement request revision changed' USING ERRCODE='23514';END IF;
 IF EXISTS(SELECT 1 FROM service_invoice_issues WHERE request_id=r.id) THEN RAISE EXCEPTION 'request already has a fixed total issuance' USING ERRCODE='23514';END IF;
 SELECT * INTO o FROM service_offer_versions WHERE organization_id=NEW.organization_id AND id=v.offer_version_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'monthly agreement requires a current approved plan' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-policy:'||o.policy_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('service-offer:'||o.offer_id::text,0));
 IF NOT app.service_offer_current(v.offer_version_id) OR NOT app.service_offer_complete(o.definition) THEN RAISE EXCEPTION 'monthly agreement requires a current approved complete plan' USING ERRCODE='23514';END IF;
 d:=o.definition;
 IF v.agreement->>'billingModel' IS DISTINCT FROM 'monthly' OR v.starts_on IS NULL OR v.starts_on<(d->>'startsOn')::date
  OR ((d->>'endsOn') IS NOT NULL AND (v.starts_on>(d->>'endsOn')::date OR v.ends_on IS NULL OR v.ends_on>(d->>'endsOn')::date)) THEN RAISE EXCEPTION 'monthly agreement dates do not match the saved plan' USING ERRCODE='23514';END IF;
 PERFORM 1 FROM education_services s JOIN service_groups g ON g.organization_id=s.organization_id AND g.service_id=s.id JOIN branches b ON b.organization_id=g.organization_id AND b.id=g.branch_id WHERE s.organization_id=NEW.organization_id AND s.id=r.service_id AND s.status='active' AND g.id=app.service_request_operational_group(v.request_id,v.revision) AND g.branch_id=r.branch_id AND g.status='active' AND b.status='active' AND b.deleted_at IS NULL FOR SHARE OF s,g,b;
 IF NOT FOUND THEN RAISE EXCEPTION 'monthly billing requires active service group and branch' USING ERRCODE='23514';END IF;
 SELECT app.completed_age_months(dob,(d->>'ageOn')::date) INTO age_months FROM learners WHERE organization_id=NEW.organization_id AND id=r.learner_id FOR SHARE;
 IF age_months IS NULL OR age_months<(d->>'minAgeMonths')::integer OR (d->>'ageMaxMode'='bounded' AND age_months>(d->>'maxAgeMonths')::integer) THEN RAISE EXCEPTION 'learner age is outside the saved monthly plan' USING ERRCODE='23514';END IF;
 PERFORM app.service_monthly_period(r.id,v.revision,0);
 SELECT * INTO a FROM finance_ledger_accounts WHERE organization_id=NEW.organization_id AND id=NEW.account_id;
 IF NOT FOUND OR a.kind<>'service' OR (a.learner_id,a.service_id,a.branch_id,a.currency::text) IS DISTINCT FROM (r.learner_id,r.service_id,r.branch_id,v.agreement->>'currency') THEN RAISE EXCEPTION 'monthly account does not match the saved agreement' USING ERRCODE='23514';END IF;
 NEW.reason:=btrim(NEW.reason);NEW.created_at:=now();NEW.created_by:=app.user_id();RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION app.guard_service_monthly_period() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE h service_monthly_agreements%ROWTYPE;r service_registration_requests%ROWTYPE;v service_registration_request_versions%ROWTYPE;p jsonb;next_index integer;
BEGIN
 IF NEW.organization_id IS DISTINCT FROM app.org_id() OR app.role() IS DISTINCT FROM 'super_admin' OR app.user_id() IS NULL OR NOT app.learner_identity_read() OR NOT app.has_permission('services.read') OR NOT app.can_finance_operation('finance.issue') THEN RAISE EXCEPTION 'monthly billing requires the authorized administrator' USING ERRCODE='42501';END IF;
 SELECT * INTO h FROM service_monthly_agreements WHERE organization_id=NEW.organization_id AND id=NEW.agreement_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'monthly agreement not found' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-request:'||h.request_id::text,0));
 SELECT coalesce(max(period_index)+1,0) INTO next_index FROM service_monthly_invoice_periods WHERE organization_id=NEW.organization_id AND agreement_id=h.id;
 IF NEW.period_index IS DISTINCT FROM next_index THEN RAISE EXCEPTION 'issue the next monthly period without skipping or repeating a period' USING ERRCODE='23514';END IF;
 IF NEW.due_on IS NULL OR NEW.due_on<app.organization_today() THEN RAISE EXCEPTION 'choose a current or future monthly invoice due date' USING ERRCODE='23514';END IF;
 SELECT * INTO r FROM service_registration_requests WHERE organization_id=NEW.organization_id AND id=h.request_id;
 SELECT * INTO v FROM service_registration_request_versions WHERE organization_id=NEW.organization_id AND request_id=h.request_id AND revision=h.request_revision;
 PERFORM 1 FROM education_services s JOIN service_groups g ON g.organization_id=s.organization_id AND g.service_id=s.id JOIN branches b ON b.organization_id=g.organization_id AND b.id=g.branch_id WHERE s.organization_id=NEW.organization_id AND s.id=r.service_id AND s.status='active' AND g.id=app.service_request_operational_group(v.request_id,v.revision) AND g.branch_id=r.branch_id AND g.status='active' AND b.status='active' AND b.deleted_at IS NULL FOR SHARE OF s,g,b;
 IF NOT FOUND THEN RAISE EXCEPTION 'monthly billing requires active service group and branch' USING ERRCODE='23514';END IF;
 p:=app.service_monthly_period(h.request_id,h.request_revision,NEW.period_index);
 IF (NEW.canonical_start IS NOT NULL AND NEW.canonical_start IS DISTINCT FROM (p->>'canonicalStart')::date)
 OR (NEW.canonical_end IS NOT NULL AND NEW.canonical_end IS DISTINCT FROM (p->>'canonicalEnd')::date)
 OR (NEW.starts_on IS NOT NULL AND NEW.starts_on IS DISTINCT FROM (p->>'startsOn')::date)
 OR (NEW.ends_on IS NOT NULL AND NEW.ends_on IS DISTINCT FROM (p->>'endsOn')::date)
 OR (NEW.amount_minor IS NOT NULL AND NEW.amount_minor IS DISTINCT FROM (p->>'amountMinor')::bigint) THEN RAISE EXCEPTION 'monthly period money and dates are derived from the saved agreement' USING ERRCODE='23514';END IF;
 NEW.canonical_start:=(p->>'canonicalStart')::date;NEW.canonical_end:=(p->>'canonicalEnd')::date;NEW.starts_on:=(p->>'startsOn')::date;NEW.ends_on:=(p->>'endsOn')::date;NEW.amount_minor:=(p->>'amountMinor')::bigint;
 NEW.reason:=btrim(NEW.reason);NEW.created_at:=now();NEW.created_by:=app.user_id();RETURN NEW;
END $$;

-- Peak simultaneous occupancy, including assigned pending registrations once.
CREATE OR REPLACE FUNCTION app.service_group_seat_usage(gid uuid,from_date date,to_date date) RETURNS integer
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 WITH seats AS(
  SELECT e.starts_on,e.ends_on FROM service_enrollments e WHERE e.organization_id=app.org_id() AND e.group_id=gid
  UNION ALL SELECT a.starts_on,a.ends_on FROM service_group_assignments a WHERE a.organization_id=app.org_id() AND a.group_id=gid
 ),points AS(
  SELECT from_date AS day UNION SELECT starts_on FROM seats WHERE starts_on>=from_date AND starts_on<=coalesce(to_date,'infinity'::date)
 ),occupancy AS(
  SELECT (SELECT count(*) FROM seats s WHERE s.starts_on<=p.day AND coalesce(s.ends_on,'infinity'::date)>=p.day) AS used FROM points p
 ) SELECT coalesce(max(used),0)::integer FROM occupancy
$$;

CREATE OR REPLACE FUNCTION app.guard_service_enrollment() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE r service_registration_requests%ROWTYPE;v service_registration_request_versions%ROWTYPE;
 monthly service_monthly_agreements%ROWTYPE;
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
 IF v.agreement->>'billingModel'='monthly' THEN
  SELECT * INTO monthly FROM service_monthly_agreements WHERE organization_id=NEW.organization_id AND request_id=r.id AND request_revision=v.revision;
  IF NOT FOUND THEN RAISE EXCEPTION 'issue the first monthly period before confirming registration' USING ERRCODE='23514';END IF;
 ELSIF v.agreement->>'billingModel' IS DISTINCT FROM 'fixed_total' OR issue.id IS NULL THEN RAISE EXCEPTION 'issue the fixed total agreement before confirming registration' USING ERRCODE='23514';END IF;
 IF v.starts_on IS NULL OR (v.ends_on IS NULL AND monthly.id IS NULL) OR (v.ends_on IS NOT NULL AND v.ends_on<app.organization_today()) THEN RAISE EXCEPTION 'service confirmation requires a current or future dated group' USING ERRCODE='23514';END IF;
 rules:=v.policy_snapshot->'registrationRules';
 IF NOT coalesce(app.course_registration_rules_complete(rules),false) THEN RAISE EXCEPTION 'service confirmation requires saved complete registration rules' USING ERRCODE='23514';END IF;
 IF v.group_id IS NULL AND (rules->>'groupSelection' IS DISTINCT FROM 'staff_assignment' OR v.offer_snapshot->>'sourceGroupId' IS NULL OR v.offer_snapshot->>'deliveryMode' IS NULL) THEN RAISE EXCEPTION 'unassigned confirmation requires saved staff assignment rules and pricing source' USING ERRCODE='23514';END IF;
 -- A billed agreement's immutable approved snapshots remain authoritative even
 -- after a new price/rules version. Only operational capacity is read live.
 IF v.offer_snapshot IS NULL OR v.policy_snapshot->>'status' IS DISTINCT FROM 'approved'
  OR NOT EXISTS(SELECT 1 FROM service_offer_versions WHERE organization_id=NEW.organization_id AND id=v.offer_version_id AND status='approved') THEN RAISE EXCEPTION 'service confirmation requires an approved billed agreement' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-enrollment-learner:'||NEW.organization_id::text||':'||r.learner_id::text||':'||r.service_id::text,0));
 IF v.group_id IS NOT NULL THEN
 PERFORM pg_advisory_xact_lock(hashtextextended('service-group-seats:'||NEW.organization_id::text||':'||v.group_id::text,0));
 SELECT o.id INTO live_offer FROM service_offers o WHERE o.organization_id=NEW.organization_id AND o.group_id=v.group_id AND o.service_id=r.service_id AND o.branch_id=r.branch_id;
 IF live_offer IS NULL THEN RAISE EXCEPTION 'service confirmation requires an active group plan' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-offer:'||live_offer::text,0));
 SELECT * INTO live FROM service_offer_versions WHERE organization_id=NEW.organization_id AND offer_id=live_offer AND status='approved' AND effective_from<=app.organization_today() ORDER BY version_number DESC LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'service confirmation requires an effective capacity plan' USING ERRCODE='23514';END IF;
 END IF;
 PERFORM 1 FROM education_services s JOIN service_groups g ON g.organization_id=s.organization_id AND g.service_id=s.id JOIN branches b ON b.organization_id=g.organization_id AND b.id=g.branch_id
  WHERE s.organization_id=NEW.organization_id AND s.id=r.service_id AND s.status='active' AND g.id=app.service_request_operational_group(v.request_id,v.revision) AND g.branch_id=r.branch_id AND g.status='active' AND b.status='active' AND b.deleted_at IS NULL FOR SHARE OF s,g,b;
 IF NOT FOUND THEN RAISE EXCEPTION 'service confirmation requires active service group and branch' USING ERRCODE='23514';END IF;
 SELECT dob INTO learner_dob FROM learners WHERE organization_id=NEW.organization_id AND id=r.learner_id FOR SHARE;
 age_months:=app.completed_age_months(learner_dob,(v.offer_snapshot->'definition'->>'ageOn')::date);
 IF age_months IS NULL OR age_months<(v.offer_snapshot->'definition'->>'minAgeMonths')::integer OR (v.offer_snapshot->'definition'->>'ageMaxMode'='bounded' AND age_months>(v.offer_snapshot->'definition'->>'maxAgeMonths')::integer) THEN RAISE EXCEPTION 'learner age is outside the saved plan' USING ERRCODE='23514';END IF;
 IF EXISTS(SELECT 1 FROM service_enrollments e WHERE e.organization_id=NEW.organization_id AND e.learner_id=r.learner_id AND e.service_id=r.service_id AND e.starts_on<=coalesce(v.ends_on,'infinity'::date) AND coalesce(e.ends_on,'infinity'::date)>=v.starts_on) THEN RAISE EXCEPTION 'learner already has an overlapping registration for this service' USING ERRCODE='23514';END IF;
 IF v.group_id IS NOT NULL THEN
 used:=app.service_group_seat_usage(v.group_id,v.starts_on,v.ends_on);
 IF used>=(live.definition->>'capacity')::integer THEN RAISE EXCEPTION 'no service group seats remain for this period' USING ERRCODE='23514';END IF;
 END IF;
 IF monthly.id IS NOT NULL THEN
  SELECT i.* INTO first_invoice FROM service_monthly_invoice_periods p JOIN invoices i ON i.organization_id=p.organization_id AND i.service_monthly_period_id=p.id WHERE p.organization_id=NEW.organization_id AND p.agreement_id=monthly.id AND p.period_index=0 AND i.reverses_invoice_id IS NULL;
 ELSE
  SELECT * INTO first_invoice FROM invoices WHERE organization_id=NEW.organization_id AND service_issue_id=issue.id AND service_line=1 AND reverses_invoice_id IS NULL;
 END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'service confirmation invoice is missing' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(first_invoice.id::text,0));
 required:=CASE WHEN rules->>'seatConfirmation'='after_payment' THEN first_invoice.amount_minor ELSE 0 END;
 SELECT coalesce(sum(amount_minor),0) INTO paid FROM payment_allocations WHERE organization_id=NEW.organization_id AND invoice_id=first_invoice.id;
 IF paid<required THEN RAISE EXCEPTION 'pay the first agreed installment or full one time invoice before confirmation' USING ERRCODE='23514';END IF;
 IF (NEW.invoice_issue_id IS NOT NULL AND NEW.invoice_issue_id IS DISTINCT FROM issue.id)
  OR (NEW.monthly_agreement_id IS NOT NULL AND NEW.monthly_agreement_id IS DISTINCT FROM monthly.id)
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
 NEW.invoice_issue_id:=issue.id;NEW.monthly_agreement_id:=monthly.id;NEW.learner_id:=r.learner_id;NEW.service_id:=r.service_id;NEW.group_id:=v.group_id;NEW.branch_id:=r.branch_id;
 NEW.starts_on:=v.starts_on;NEW.ends_on:=v.ends_on;NEW.registration_rules:=rules;NEW.required_invoice_id:=first_invoice.id;NEW.required_payment_minor:=required;
 NEW.capacity_version_id:=live.id;NEW.capacity_limit:=(live.definition->>'capacity')::integer;NEW.confirmed_at:=now();NEW.confirmed_by:=app.user_id();NEW.reason:=btrim(NEW.reason);
 NEW.created_at:=now();NEW.created_by:=app.user_id();
 RETURN NEW;
END $$;

-- A first assignment is a new operational fact over the frozen agreement.
-- Lock order matches direct confirmation: request, learner/service, group,
-- offer, invoice. Group row SHARE locks also serialize contextual mutations.
CREATE FUNCTION app.guard_service_group_assignment() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE e service_enrollments%ROWTYPE;v service_registration_request_versions%ROWTYPE;
 g service_groups%ROWTYPE;live service_offer_versions%ROWTYPE;live_offer uuid;
 age_months integer;paid bigint;used integer;
BEGIN
 IF NEW.organization_id IS DISTINCT FROM app.org_id() OR app.role() IS DISTINCT FROM 'super_admin' OR app.user_id() IS NULL
  OR NOT app.learner_identity_read() OR NOT app.learner_identity_write() OR NOT app.has_permission('services.read') OR NOT app.has_permission('finance') OR NOT app.has_permission('finance.read') THEN RAISE EXCEPTION 'service assignment requires the authorized administrator' USING ERRCODE='42501';END IF;
 SELECT * INTO e FROM service_enrollments WHERE organization_id=NEW.organization_id AND id=NEW.enrollment_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'confirmed registration not found' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-request:'||e.request_id::text,0));
 IF e.group_id IS NOT NULL OR EXISTS(SELECT 1 FROM service_group_assignments WHERE organization_id=NEW.organization_id AND enrollment_id=e.id) THEN RAISE EXCEPTION 'registration already has an assigned group' USING ERRCODE='23514';END IF;
 SELECT * INTO v FROM service_registration_request_versions WHERE organization_id=NEW.organization_id AND request_id=e.request_id ORDER BY revision DESC LIMIT 1;
 IF v.revision IS DISTINCT FROM e.request_revision OR v.group_id IS NOT NULL OR e.registration_rules->>'groupSelection' IS DISTINCT FROM 'staff_assignment' OR v.offer_snapshot->>'sourceGroupId' IS NULL OR v.offer_snapshot->>'deliveryMode' IS NULL THEN RAISE EXCEPTION 'registration does not permit a first staff assignment' USING ERRCODE='23514';END IF;
 IF e.ends_on IS NOT NULL AND e.ends_on<app.organization_today() THEN RAISE EXCEPTION 'registration period has ended' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-enrollment-learner:'||NEW.organization_id::text||':'||e.learner_id::text||':'||e.service_id::text,0));
 IF NEW.group_id IS NULL OR NEW.capacity_version_id IS NULL THEN RAISE EXCEPTION 'choose a group and its current capacity version' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-group-seats:'||NEW.organization_id::text||':'||NEW.group_id::text,0));
 SELECT o.id INTO live_offer FROM service_offers o WHERE o.organization_id=NEW.organization_id AND o.group_id=NEW.group_id AND o.service_id=e.service_id AND o.branch_id=e.branch_id;
 IF live_offer IS NULL THEN RAISE EXCEPTION 'destination group requires a plan in the same service and branch' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-offer:'||live_offer::text,0));
 SELECT * INTO live FROM service_offer_versions WHERE organization_id=NEW.organization_id AND offer_id=live_offer AND status='approved' AND effective_from<=app.organization_today() ORDER BY version_number DESC LIMIT 1;
 IF NOT FOUND OR NEW.capacity_version_id IS DISTINCT FROM live.id THEN RAISE EXCEPTION 'destination capacity plan changed; refresh the available groups' USING ERRCODE='23514';END IF;
 SELECT g0.* INTO g FROM education_services s JOIN service_groups g0 ON g0.organization_id=s.organization_id AND g0.service_id=s.id JOIN branches b ON b.organization_id=g0.organization_id AND b.id=g0.branch_id
  WHERE s.organization_id=NEW.organization_id AND s.id=e.service_id AND s.status='active' AND g0.id=NEW.group_id AND g0.branch_id=e.branch_id AND g0.status='active' AND b.status='active' AND b.deleted_at IS NULL FOR SHARE OF s,g0,b;
 IF NOT FOUND THEN RAISE EXCEPTION 'assignment requires active service group and branch' USING ERRCODE='23514';END IF;
 IF g.delivery_mode IS DISTINCT FROM v.offer_snapshot->>'deliveryMode' THEN RAISE EXCEPTION 'destination delivery mode does not match the saved agreement' USING ERRCODE='23514';END IF;
 IF live.definition->>'levelName' IS DISTINCT FROM v.level_name THEN RAISE EXCEPTION 'destination level does not match the saved agreement' USING ERRCODE='23514';END IF;
 IF (live.definition->>'startsOn')::date>e.starts_on OR ((live.definition->>'endsOn') IS NOT NULL AND (e.ends_on IS NULL OR (live.definition->>'endsOn')::date<e.ends_on)) THEN RAISE EXCEPTION 'destination plan does not cover the saved registration period' USING ERRCODE='23514';END IF;
 SELECT app.completed_age_months(dob,(live.definition->>'ageOn')::date) INTO age_months FROM learners WHERE organization_id=NEW.organization_id AND id=e.learner_id FOR SHARE;
 IF age_months IS NULL OR age_months<(live.definition->>'minAgeMonths')::integer OR (live.definition->>'ageMaxMode'='bounded' AND age_months>(live.definition->>'maxAgeMonths')::integer) THEN RAISE EXCEPTION 'learner age is outside the destination plan' USING ERRCODE='23514';END IF;
 used:=app.service_group_seat_usage(g.id,e.starts_on,e.ends_on);
 IF used>=(live.definition->>'capacity')::integer THEN RAISE EXCEPTION 'no service group seats remain for this period' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(e.required_invoice_id::text,0));
 SELECT coalesce(sum(amount_minor),0) INTO paid FROM payment_allocations WHERE organization_id=NEW.organization_id AND invoice_id=e.required_invoice_id;
 IF paid<e.required_payment_minor THEN RAISE EXCEPTION 'pay the first agreed installment or full one time invoice before assignment' USING ERRCODE='23514';END IF;
 IF (NEW.request_id IS NOT NULL AND NEW.request_id IS DISTINCT FROM e.request_id)
  OR (NEW.request_revision IS NOT NULL AND NEW.request_revision IS DISTINCT FROM e.request_revision)
  OR (NEW.learner_id IS NOT NULL AND NEW.learner_id IS DISTINCT FROM e.learner_id)
  OR (NEW.service_id IS NOT NULL AND NEW.service_id IS DISTINCT FROM e.service_id)
  OR (NEW.branch_id IS NOT NULL AND NEW.branch_id IS DISTINCT FROM e.branch_id)
  OR (NEW.group_name IS NOT NULL AND NEW.group_name IS DISTINCT FROM g.name)
  OR (NEW.delivery_mode IS NOT NULL AND NEW.delivery_mode IS DISTINCT FROM g.delivery_mode)
  OR (NEW.starts_on IS NOT NULL AND NEW.starts_on IS DISTINCT FROM e.starts_on)
  OR (NEW.ends_on IS NOT NULL AND NEW.ends_on IS DISTINCT FROM e.ends_on)
  OR (NEW.capacity_limit IS NOT NULL AND NEW.capacity_limit IS DISTINCT FROM (live.definition->>'capacity')::integer)
  OR (NEW.assigned_by IS NOT NULL AND NEW.assigned_by IS DISTINCT FROM app.user_id())
  OR NEW.assigned_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'assignment facts are derived from the confirmed registration' USING ERRCODE='23514';END IF;
 NEW.request_id:=e.request_id;NEW.request_revision:=e.request_revision;NEW.learner_id:=e.learner_id;NEW.service_id:=e.service_id;NEW.branch_id:=e.branch_id;
 NEW.group_name:=g.name;NEW.delivery_mode:=g.delivery_mode;NEW.starts_on:=e.starts_on;NEW.ends_on:=e.ends_on;
 NEW.capacity_limit:=(live.definition->>'capacity')::integer;NEW.assigned_at:=now();NEW.assigned_by:=app.user_id();
 NEW.reason:=btrim(NEW.reason);NEW.created_at:=now();NEW.created_by:=app.user_id();RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_service_group_assignment BEFORE INSERT ON service_group_assignments FOR EACH ROW EXECUTE FUNCTION app.guard_service_group_assignment();
