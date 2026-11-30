-- Explicit monthly agreements and canonical recurring periods use the existing ledger.
-- Prior entries stay unchanged. Recovery requires a complete0161 baseline and later writes,
-- or a forward correction. Never edit0161 or earlier applied migrations.
CREATE OR REPLACE FUNCTION app.service_agreement_draft_valid(value jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
DECLARE item jsonb;
BEGIN
 IF value IS NULL OR jsonb_typeof(value)<>'object' THEN RETURN false; END IF;
 IF NOT value ?& ARRAY['billingModel','currency','amountMinor','paymentMode','monthlyPeriod','installments','terms']
  OR value-ARRAY['billingModel','currency','amountMinor','paymentMode','monthlyPeriod','installments','terms','partialMonthBilling']<>'{}'::jsonb THEN RETURN false; END IF;
 IF NOT coalesce(value->'billingModel' IN('null'::jsonb,'"fixed_total"'::jsonb,'"monthly"'::jsonb),false)
  OR NOT coalesce(value->'paymentMode' IN('null'::jsonb,'"full"'::jsonb,'"installments"'::jsonb),false)
  OR NOT coalesce(value->'monthlyPeriod' IN('null'::jsonb,'"calendar"'::jsonb,'"subscription_date"'::jsonb),false)
  OR NOT app.service_draft_minor_valid(value->'amountMinor') THEN RETURN false; END IF;
 IF value ? 'partialMonthBilling' AND (NOT coalesce(value->'partialMonthBilling' IN('null'::jsonb,'"full"'::jsonb,'"prorated"'::jsonb),false) OR (value->>'billingModel' IS DISTINCT FROM 'monthly' AND value->'partialMonthBilling'<>'null'::jsonb)) THEN RETURN false; END IF;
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
CREATE OR REPLACE FUNCTION app.service_offer_complete(v jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
 SELECT coalesce(app.service_offer_definition_valid(v) AND length(btrim(v->>'levelName'))>0
 AND v->>'startsOn' IS NOT NULL AND v->>'ageOn' IS NOT NULL AND v->>'minAgeMonths' IS NOT NULL
 AND v->>'capacity' IS NOT NULL AND v->>'ageMaxMode' IS NOT NULL
 AND (v->>'ageMaxMode'='unbounded' OR v->>'maxAgeMonths' IS NOT NULL)
 AND v->'agreement'->>'billingModel' IS NOT NULL AND v->'agreement'->>'currency' IS NOT NULL
 AND v->'agreement'->>'amountMinor' IS NOT NULL AND v->'agreement'->>'paymentMode' IS NOT NULL
 AND (v->'agreement'->>'billingModel'<>'fixed_total' OR v->>'endsOn' IS NOT NULL)
 AND (v->'agreement'->>'billingModel'<>'monthly' OR (v->'agreement'->>'monthlyPeriod' IS NOT NULL AND v->'agreement'->>'partialMonthBilling' IN('full','prorated') AND v->>'paymentOptions'='full_only'))
 AND ((v->>'paymentOptions'='full_only' AND v->'agreement'->>'paymentMode'='full') OR
 (v->>'paymentOptions' IN('installments_only','full_or_installments') AND v->'agreement'->>'paymentMode'='installments'
  AND jsonb_array_length(v->'agreement'->'installments')>0
  AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v->'agreement'->'installments') i WHERE i->>'dueOn' IS NULL OR i->>'amountMinor' IS NULL)
  AND (SELECT sum((i->>'amountMinor')::numeric) FROM jsonb_array_elements(v->'agreement'->'installments') i)=(v->'agreement'->>'amountMinor')::numeric)),false)
$$;
CREATE TABLE service_monthly_agreements(
 id uuid PRIMARY KEY DEFAULT app.uuid_v7(),organization_id uuid NOT NULL,
 request_id uuid NOT NULL,request_revision bigint NOT NULL,account_id uuid NOT NULL,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
 created_at timestamptz NOT NULL DEFAULT now(),created_by uuid NOT NULL,
 UNIQUE(organization_id,id),UNIQUE(organization_id,request_id),
 FOREIGN KEY(organization_id,request_id,request_revision) REFERENCES service_registration_request_versions(organization_id,request_id,revision) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,account_id) REFERENCES finance_ledger_accounts(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,created_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT
);
CREATE TABLE service_monthly_invoice_periods(
 id uuid PRIMARY KEY DEFAULT app.uuid_v7(),organization_id uuid NOT NULL,agreement_id uuid NOT NULL,
 period_index integer NOT NULL CHECK(period_index BETWEEN 0 AND 1200),
 canonical_start date NOT NULL,canonical_end date NOT NULL CHECK(canonical_end>=canonical_start),
 starts_on date NOT NULL,ends_on date NOT NULL CHECK(ends_on>=starts_on),
 amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 1 AND 100000000000),due_on date NOT NULL,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
 created_at timestamptz NOT NULL DEFAULT now(),created_by uuid NOT NULL,
 UNIQUE(organization_id,id),UNIQUE(organization_id,agreement_id,period_index),
 FOREIGN KEY(organization_id,agreement_id) REFERENCES service_monthly_agreements(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,created_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT
);
SELECT app.make_append_only('service_monthly_agreements');SELECT app.enable_rls('service_monthly_agreements');
SELECT app.make_append_only('service_monthly_invoice_periods');SELECT app.enable_rls('service_monthly_invoice_periods');
CREATE POLICY monthly_agreement_read ON service_monthly_agreements FOR SELECT USING(app.role()='super_admin' AND app.learner_identity_read());
CREATE POLICY monthly_agreement_insert ON service_monthly_agreements FOR INSERT WITH CHECK(app.role()='super_admin' AND app.learner_identity_read() AND app.has_permission('services.read') AND app.can_finance_operation('finance.issue'));
CREATE POLICY monthly_period_read ON service_monthly_invoice_periods FOR SELECT USING(app.role()='super_admin' AND app.learner_identity_read() AND app.has_permission('finance') AND app.has_permission('finance.read'));
CREATE POLICY monthly_period_insert ON service_monthly_invoice_periods FOR INSERT WITH CHECK(app.role()='super_admin' AND app.learner_identity_read() AND app.has_permission('services.read') AND app.can_finance_operation('finance.issue'));
GRANT SELECT,INSERT ON service_monthly_agreements,service_monthly_invoice_periods TO app_user;

CREATE FUNCTION app.service_monthly_period(rid uuid,request_revision bigint,p_index integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE v service_registration_request_versions%ROWTYPE;anchor date;base_month date;next_month date;
 canonical_start date;next_start date;covered_start date;covered_end date;full_days integer;covered_days integer;amount bigint;price bigint;
BEGIN
 IF p_index IS NULL OR p_index<0 OR p_index>1200 THEN RAISE EXCEPTION 'invalid monthly period index' USING ERRCODE='23514';END IF;
 SELECT * INTO v FROM service_registration_request_versions WHERE organization_id=app.org_id() AND request_id=rid AND revision=request_revision;
 IF NOT FOUND OR v.starts_on IS NULL OR v.agreement->>'billingModel' IS DISTINCT FROM 'monthly' OR v.agreement->>'paymentMode' IS DISTINCT FROM 'full'
  OR v.agreement->>'partialMonthBilling' IS NULL OR v.agreement->>'partialMonthBilling' NOT IN('full','prorated')
  OR (v.agreement->>'amountMinor')::bigint IS NULL OR (v.agreement->>'amountMinor')::bigint<=0 THEN RAISE EXCEPTION 'complete the monthly agreement and partial period rule before billing' USING ERRCODE='23514';END IF;
 anchor:=v.starts_on;price:=(v.agreement->>'amountMinor')::bigint;
 base_month:=(date_trunc('month',anchor)+make_interval(months=>p_index))::date;next_month:=(base_month+interval '1 month')::date;
 IF v.agreement->>'monthlyPeriod'='calendar' THEN canonical_start:=base_month;next_start:=next_month;
 ELSIF v.agreement->>'monthlyPeriod'='subscription_date' THEN
  canonical_start:=base_month+least(extract(day FROM anchor)::integer,extract(day FROM (base_month+interval '1 month'-interval '1 day'))::integer)-1;
  next_start:=next_month+least(extract(day FROM anchor)::integer,extract(day FROM (next_month+interval '1 month'-interval '1 day'))::integer)-1;
 ELSE RAISE EXCEPTION 'choose a monthly period basis before billing' USING ERRCODE='23514';END IF;
 IF canonical_start>DATE '9999-12-31' OR next_start>=DATE '10000-01-01' THEN RAISE EXCEPTION 'monthly period is outside the supported date range' USING ERRCODE='23514';END IF;
 covered_start:=greatest(canonical_start,anchor);covered_end:=least(next_start-1,coalesce(v.ends_on,next_start-1));
 IF covered_start>covered_end THEN RAISE EXCEPTION 'monthly period is outside the saved agreement dates' USING ERRCODE='23514';END IF;
 full_days:=next_start-canonical_start;covered_days:=covered_end-covered_start+1;
 amount:=CASE WHEN v.agreement->>'partialMonthBilling'='prorated' THEN floor((price::numeric*covered_days*2+full_days)/(full_days*2))::bigint ELSE price END;
 IF amount<=0 THEN RAISE EXCEPTION 'monthly partial period rounds below one minor unit; review the plan' USING ERRCODE='23514';END IF;
 RETURN jsonb_build_object('canonicalStart',canonical_start,'canonicalEnd',next_start-1,'startsOn',covered_start,'endsOn',covered_end,'fullDays',full_days,'coveredDays',covered_days,'amountMinor',amount,'isPartial',covered_days<>full_days);
END $$;

CREATE FUNCTION app.guard_service_monthly_agreement() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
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
 PERFORM 1 FROM education_services s JOIN service_groups g ON g.organization_id=s.organization_id AND g.service_id=s.id JOIN branches b ON b.organization_id=g.organization_id AND b.id=g.branch_id WHERE s.organization_id=NEW.organization_id AND s.id=r.service_id AND s.status='active' AND g.id=v.group_id AND g.branch_id=r.branch_id AND g.status='active' AND b.status='active' AND b.deleted_at IS NULL FOR SHARE OF s,g,b;
 IF NOT FOUND THEN RAISE EXCEPTION 'monthly billing requires active service group and branch' USING ERRCODE='23514';END IF;
 SELECT app.completed_age_months(dob,(d->>'ageOn')::date) INTO age_months FROM learners WHERE organization_id=NEW.organization_id AND id=r.learner_id FOR SHARE;
 IF age_months IS NULL OR age_months<(d->>'minAgeMonths')::integer OR (d->>'ageMaxMode'='bounded' AND age_months>(d->>'maxAgeMonths')::integer) THEN RAISE EXCEPTION 'learner age is outside the saved monthly plan' USING ERRCODE='23514';END IF;
 PERFORM app.service_monthly_period(r.id,v.revision,0);
 SELECT * INTO a FROM finance_ledger_accounts WHERE organization_id=NEW.organization_id AND id=NEW.account_id;
 IF NOT FOUND OR a.kind<>'service' OR (a.learner_id,a.service_id,a.branch_id,a.currency::text) IS DISTINCT FROM (r.learner_id,r.service_id,r.branch_id,v.agreement->>'currency') THEN RAISE EXCEPTION 'monthly account does not match the saved agreement' USING ERRCODE='23514';END IF;
 NEW.reason:=btrim(NEW.reason);NEW.created_at:=now();NEW.created_by:=app.user_id();RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_service_monthly_agreement BEFORE INSERT ON service_monthly_agreements FOR EACH ROW EXECUTE FUNCTION app.guard_service_monthly_agreement();

CREATE FUNCTION app.guard_service_monthly_period() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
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
 PERFORM 1 FROM education_services s JOIN service_groups g ON g.organization_id=s.organization_id AND g.service_id=s.id JOIN branches b ON b.organization_id=g.organization_id AND b.id=g.branch_id WHERE s.organization_id=NEW.organization_id AND s.id=r.service_id AND s.status='active' AND g.id=v.group_id AND g.branch_id=r.branch_id AND g.status='active' AND b.status='active' AND b.deleted_at IS NULL FOR SHARE OF s,g,b;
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
CREATE TRIGGER trg_guard_service_monthly_period BEFORE INSERT ON service_monthly_invoice_periods FOR EACH ROW EXECUTE FUNCTION app.guard_service_monthly_period();

ALTER TABLE invoices ADD COLUMN service_monthly_period_id uuid,
 ADD CONSTRAINT invoices_monthly_period_fk FOREIGN KEY(organization_id,service_monthly_period_id) REFERENCES service_monthly_invoice_periods(organization_id,id) ON DELETE RESTRICT;
ALTER TABLE invoices DROP CONSTRAINT invoices_service_context_check;
ALTER TABLE invoices ADD CONSTRAINT invoices_service_context_check CHECK(
 (student_id IS NOT NULL AND service_issue_id IS NULL AND service_line IS NULL AND service_account_id IS NULL AND service_monthly_period_id IS NULL)
 OR (student_id IS NULL AND service_account_id IS NOT NULL AND fee_type='other' AND source='manual' AND billing_period IS NULL AND
  ((service_issue_id IS NOT NULL AND service_line IS NOT NULL AND service_line BETWEEN 1 AND 24 AND service_monthly_period_id IS NULL)
   OR (service_issue_id IS NULL AND service_line IS NULL AND service_monthly_period_id IS NOT NULL))));
CREATE UNIQUE INDEX invoices_monthly_period_original ON invoices(organization_id,service_monthly_period_id) WHERE service_monthly_period_id IS NOT NULL AND reverses_invoice_id IS NULL;

CREATE OR REPLACE FUNCTION app.guard_service_invoice_line() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE issue service_invoice_issues%ROWTYPE;v service_registration_request_versions%ROWTYPE;a finance_ledger_accounts%ROWTYPE;original invoices%ROWTYPE;
 monthly service_monthly_invoice_periods%ROWTYPE;monthly_head service_monthly_agreements%ROWTYPE;
 line jsonb;expected_amount bigint;expected_due date;
BEGIN
 IF NEW.reverses_invoice_id IS NOT NULL THEN
  SELECT * INTO original FROM invoices WHERE organization_id=NEW.organization_id AND id=NEW.reverses_invoice_id;
  IF NOT FOUND OR (NEW.student_id,NEW.service_issue_id,NEW.service_line,NEW.service_account_id,NEW.service_monthly_period_id) IS DISTINCT FROM (original.student_id,original.service_issue_id,original.service_line,original.service_account_id,original.service_monthly_period_id) THEN RAISE EXCEPTION 'credit note service context must match the original invoice' USING ERRCODE='23514';END IF;
  RETURN NEW;
 END IF;
 IF NEW.service_monthly_period_id IS NOT NULL THEN
  SELECT * INTO monthly FROM service_monthly_invoice_periods WHERE organization_id=NEW.organization_id AND id=NEW.service_monthly_period_id;
  IF NOT FOUND OR monthly.created_at IS DISTINCT FROM now() OR monthly.created_by IS DISTINCT FROM app.user_id() THEN RAISE EXCEPTION 'monthly period and invoice must be issued together by their administrator' USING ERRCODE='23514';END IF;
  SELECT * INTO monthly_head FROM service_monthly_agreements WHERE organization_id=NEW.organization_id AND id=monthly.agreement_id;
  SELECT * INTO a FROM finance_ledger_accounts WHERE organization_id=NEW.organization_id AND id=monthly_head.account_id;
  IF (NEW.student_id,NEW.service_issue_id,NEW.service_line,NEW.service_account_id,NEW.branch_id,NEW.currency::text,NEW.fee_type,NEW.amount_minor,NEW.due_on,NEW.issued_on,NEW.source,NEW.billing_period)
   IS DISTINCT FROM (NULL::uuid,NULL::uuid,NULL::integer,a.id,a.branch_id,a.currency::text,'other'::text,monthly.amount_minor,monthly.due_on,app.organization_today(),'manual'::text,NULL::date) THEN RAISE EXCEPTION 'monthly invoice does not match its canonical period and account' USING ERRCODE='23514';END IF;
  NEW.description:=left(a.service_name||' - اشتراك شهري '||monthly.starts_on::text||' / '||monthly.ends_on::text,500);RETURN NEW;
 END IF;
 IF NEW.service_issue_id IS NULL THEN RETURN NEW;END IF;
 SELECT * INTO issue FROM service_invoice_issues WHERE organization_id=NEW.organization_id AND id=NEW.service_issue_id;
 IF NOT FOUND OR issue.created_at IS DISTINCT FROM now() OR issue.created_by IS DISTINCT FROM app.user_id() THEN RAISE EXCEPTION 'service invoice lines must be issued together by their administrator' USING ERRCODE='23514';END IF;
 SELECT * INTO v FROM service_registration_request_versions WHERE organization_id=NEW.organization_id AND request_id=issue.request_id AND revision=issue.request_revision;
 SELECT * INTO a FROM finance_ledger_accounts WHERE organization_id=NEW.organization_id AND id=issue.account_id;
 IF v.agreement->>'paymentMode'='full' THEN
  IF NEW.service_line IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'invalid service invoice line' USING ERRCODE='23514';END IF;
  expected_amount:=(v.agreement->>'amountMinor')::bigint;expected_due:=issue.due_on;
 ELSE
  line:=v.agreement->'installments'->(NEW.service_line-1);
  expected_amount:=(line->>'amountMinor')::bigint;expected_due:=(line->>'dueOn')::date;
 END IF;
 IF expected_amount IS NULL OR expected_due IS NULL OR (NEW.student_id,NEW.service_account_id,NEW.branch_id,NEW.currency::text,NEW.fee_type,NEW.amount_minor,NEW.due_on,NEW.issued_on,NEW.source,NEW.billing_period)
  IS DISTINCT FROM (NULL::uuid,a.id,a.branch_id,a.currency::text,'other'::text,expected_amount,expected_due,app.organization_today(),'manual'::text,NULL::date) THEN RAISE EXCEPTION 'service invoice line does not match the agreed amount or context' USING ERRCODE='23514';END IF;
 -- The description is financial context only, never private agreement/policy text.
 NEW.description:=left(a.service_name||CASE WHEN v.agreement->>'paymentMode'='installments' THEN ' - قسط '||NEW.service_line::text ELSE ' - اشتراك الخدمة' END,500);
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION app.freeze_billed_service_request() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('service-request:'||NEW.request_id::text,0));
 IF EXISTS(SELECT 1 FROM service_invoice_issues WHERE organization_id=NEW.organization_id AND request_id=NEW.request_id) OR EXISTS(SELECT 1 FROM service_monthly_agreements WHERE organization_id=NEW.organization_id AND request_id=NEW.request_id) THEN RAISE EXCEPTION 'the billed service agreement is locked' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;
ALTER TABLE service_enrollments ALTER COLUMN invoice_issue_id DROP NOT NULL,ALTER COLUMN ends_on DROP NOT NULL,
 ADD COLUMN monthly_agreement_id uuid,
 ADD CONSTRAINT enrollment_monthly_agreement_fk FOREIGN KEY(organization_id,monthly_agreement_id) REFERENCES service_monthly_agreements(organization_id,id) ON DELETE RESTRICT,
 ADD CONSTRAINT enrollment_billing_context_check CHECK(
 (invoice_issue_id IS NOT NULL AND monthly_agreement_id IS NULL AND ends_on IS NOT NULL)
 OR (invoice_issue_id IS NULL AND monthly_agreement_id IS NOT NULL));

CREATE OR REPLACE FUNCTION app.service_group_seat_usage(gid uuid,from_date date,to_date date) RETURNS integer
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 WITH points AS(
  SELECT from_date AS day UNION
  SELECT e.starts_on FROM service_enrollments e WHERE e.organization_id=app.org_id() AND e.group_id=gid AND e.starts_on>=from_date AND e.starts_on<=coalesce(to_date,'infinity'::date)
 ),occupancy AS(
  SELECT (SELECT count(*) FROM service_enrollments e WHERE e.organization_id=app.org_id() AND e.group_id=gid AND e.starts_on<=p.day AND coalesce(e.ends_on,'infinity'::date)>=p.day) AS used FROM points p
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
 IF v.group_id IS NULL OR v.starts_on IS NULL OR (v.ends_on IS NULL AND monthly.id IS NULL) OR (v.ends_on IS NOT NULL AND v.ends_on<app.organization_today()) THEN RAISE EXCEPTION 'service confirmation requires a current or future dated group' USING ERRCODE='23514';END IF;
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
 IF EXISTS(SELECT 1 FROM service_enrollments e WHERE e.organization_id=NEW.organization_id AND e.learner_id=r.learner_id AND e.service_id=r.service_id AND e.starts_on<=coalesce(v.ends_on,'infinity'::date) AND coalesce(e.ends_on,'infinity'::date)>=v.starts_on) THEN RAISE EXCEPTION 'learner already has an overlapping registration for this service' USING ERRCODE='23514';END IF;
 used:=app.service_group_seat_usage(v.group_id,v.starts_on,v.ends_on);
 IF used>=(live.definition->>'capacity')::integer THEN RAISE EXCEPTION 'no service group seats remain for this period' USING ERRCODE='23514';END IF;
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
CREATE FUNCTION app.check_monthly_agreement_initial_period() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM service_monthly_invoice_periods p JOIN invoices i ON i.organization_id=p.organization_id AND i.service_monthly_period_id=p.id WHERE p.organization_id=NEW.organization_id AND p.agreement_id=NEW.id AND p.period_index=0 AND i.reverses_invoice_id IS NULL) THEN RAISE EXCEPTION 'monthly agreement and its first invoice must be saved atomically' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER trg_monthly_agreement_initial_period AFTER INSERT ON service_monthly_agreements DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.check_monthly_agreement_initial_period();
CREATE FUNCTION app.check_monthly_period_invoice() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF (SELECT count(*) FROM invoices WHERE organization_id=NEW.organization_id AND service_monthly_period_id=NEW.id AND reverses_invoice_id IS NULL)<>1 THEN RAISE EXCEPTION 'monthly period and its invoice must be saved atomically' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER trg_monthly_period_invoice AFTER INSERT ON service_monthly_invoice_periods DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.check_monthly_period_invoice();
