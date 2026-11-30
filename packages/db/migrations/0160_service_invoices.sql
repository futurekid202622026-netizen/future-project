-- Fixed-total service agreements use the existing immutable money ledger.
-- Historical amounts, identifiers, allocations and nursery references stay intact.
-- Monthly billing and seat confirmation are separate workflows, not inferred here.
-- Recovery: preserve later writes and restore a verified complete0159 snapshot
-- with matching code/profiles, or apply a forward correction. Never edit0159.
CREATE TABLE service_invoice_issues(
 id uuid PRIMARY KEY DEFAULT app.uuid_v7(),organization_id uuid NOT NULL,
 request_id uuid NOT NULL,request_revision bigint NOT NULL,account_id uuid NOT NULL,
 due_on date,reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
 created_at timestamptz NOT NULL DEFAULT now(),created_by uuid NOT NULL,
 UNIQUE(organization_id,id),UNIQUE(organization_id,request_id),
 FOREIGN KEY(organization_id,request_id,request_revision) REFERENCES service_registration_request_versions(organization_id,request_id,revision) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,account_id) REFERENCES finance_ledger_accounts(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,created_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT
);
SELECT app.make_append_only('service_invoice_issues');SELECT app.enable_rls('service_invoice_issues');
CREATE POLICY service_invoice_issue_read ON service_invoice_issues FOR SELECT USING(app.role()='super_admin' AND app.learner_identity_read());
CREATE POLICY service_invoice_issue_insert ON service_invoice_issues FOR INSERT WITH CHECK(app.role()='super_admin' AND app.learner_identity_read() AND app.has_permission('services.read') AND app.can_finance_operation('finance.issue'));
GRANT SELECT,INSERT ON service_invoice_issues TO app_user;

ALTER TABLE invoices ALTER COLUMN student_id DROP NOT NULL;
ALTER TABLE invoices ADD COLUMN service_issue_id uuid,ADD COLUMN service_line integer,ADD COLUMN service_account_id uuid,
 ADD CONSTRAINT invoices_service_issue_fk FOREIGN KEY(organization_id,service_issue_id) REFERENCES service_invoice_issues(organization_id,id) ON DELETE RESTRICT,
 ADD CONSTRAINT invoices_service_account_fk FOREIGN KEY(organization_id,service_account_id) REFERENCES finance_ledger_accounts(organization_id,id) ON DELETE RESTRICT,
 ADD CONSTRAINT invoices_service_context_check CHECK(
  (student_id IS NOT NULL AND service_issue_id IS NULL AND service_line IS NULL AND service_account_id IS NULL)
  OR (student_id IS NULL AND service_issue_id IS NOT NULL AND service_line IS NOT NULL AND service_line BETWEEN 1 AND 24 AND service_account_id IS NOT NULL AND fee_type='other' AND source='manual' AND billing_period IS NULL));
CREATE UNIQUE INDEX invoices_service_issue_line ON invoices(organization_id,service_issue_id,service_line) WHERE service_issue_id IS NOT NULL AND reverses_invoice_id IS NULL;
ALTER TABLE payments ADD COLUMN service_account_id uuid,ADD COLUMN service_invoice_id uuid,
 ADD CONSTRAINT payments_service_account_fk FOREIGN KEY(organization_id,service_account_id) REFERENCES finance_ledger_accounts(organization_id,id) ON DELETE RESTRICT,
 ADD CONSTRAINT payments_service_invoice_fk FOREIGN KEY(organization_id,service_invoice_id) REFERENCES invoices(organization_id,id) ON DELETE RESTRICT,
 ADD CONSTRAINT payments_service_context_check CHECK(
  (service_account_id IS NULL AND service_invoice_id IS NULL)
  OR (service_account_id IS NOT NULL AND service_invoice_id IS NOT NULL AND student_id IS NULL AND income_type='other'));

CREATE FUNCTION app.guard_service_invoice_issue() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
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
  WHERE s.organization_id=NEW.organization_id AND s.id=r.service_id AND s.status='active' AND g.id=v.group_id AND g.branch_id=r.branch_id AND g.status='active' AND b.status='active' AND b.deleted_at IS NULL FOR SHARE OF s,g,b;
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
CREATE TRIGGER trg_guard_service_invoice_issue BEFORE INSERT ON service_invoice_issues FOR EACH ROW EXECUTE FUNCTION app.guard_service_invoice_issue();

CREATE FUNCTION app.freeze_billed_service_request() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('service-request:'||NEW.request_id::text,0));
 IF EXISTS(SELECT 1 FROM service_invoice_issues WHERE organization_id=NEW.organization_id AND request_id=NEW.request_id) THEN RAISE EXCEPTION 'the billed service agreement is locked' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_aa_freeze_billed_service_request BEFORE INSERT ON service_registration_request_versions FOR EACH ROW EXECUTE FUNCTION app.freeze_billed_service_request();

CREATE FUNCTION app.guard_service_invoice_line() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE issue service_invoice_issues%ROWTYPE;v service_registration_request_versions%ROWTYPE;a finance_ledger_accounts%ROWTYPE;original invoices%ROWTYPE;
 line jsonb;expected_amount bigint;expected_due date;
BEGIN
 IF NEW.reverses_invoice_id IS NOT NULL THEN
  SELECT * INTO original FROM invoices WHERE organization_id=NEW.organization_id AND id=NEW.reverses_invoice_id;
  IF NOT FOUND OR (NEW.student_id,NEW.service_issue_id,NEW.service_line,NEW.service_account_id) IS DISTINCT FROM (original.student_id,original.service_issue_id,original.service_line,original.service_account_id) THEN RAISE EXCEPTION 'credit note service context must match the original invoice' USING ERRCODE='23514';END IF;
  RETURN NEW;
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
CREATE TRIGGER trg_aa_service_invoice_line BEFORE INSERT ON invoices FOR EACH ROW EXECUTE FUNCTION app.guard_service_invoice_line();
CREATE POLICY invoices_service_insert ON invoices FOR INSERT WITH CHECK(service_account_id IS NOT NULL AND app.finance_ledger_account_visible(branch_id)
 AND EXISTS(SELECT 1 FROM finance_ledger_accounts a WHERE a.id=service_account_id AND a.kind='service' AND a.branch_id=invoices.branch_id AND a.currency=invoices.currency));

CREATE FUNCTION app.check_service_invoice_batch() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE agreement jsonb;expected_count integer;actual_count integer;actual_total bigint;
BEGIN
 SELECT v.agreement INTO agreement FROM service_registration_request_versions v WHERE organization_id=NEW.organization_id AND request_id=NEW.request_id AND revision=NEW.request_revision;
 expected_count:=CASE WHEN agreement->>'paymentMode'='full' THEN 1 ELSE jsonb_array_length(agreement->'installments') END;
 SELECT count(*)::integer,sum(amount_minor) INTO actual_count,actual_total FROM invoices WHERE organization_id=NEW.organization_id AND service_issue_id=NEW.id AND reverses_invoice_id IS NULL;
 IF actual_count IS DISTINCT FROM expected_count OR actual_total IS DISTINCT FROM (agreement->>'amountMinor')::bigint THEN RAISE EXCEPTION 'the complete service invoice batch must be saved atomically' USING ERRCODE='23514';END IF;RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER trg_service_invoice_batch AFTER INSERT ON service_invoice_issues DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.check_service_invoice_batch();

CREATE FUNCTION app.guard_service_payment_context() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE i invoices%ROWTYPE;o payments%ROWTYPE;
BEGIN
 IF NEW.reverses_payment_id IS NOT NULL THEN
  SELECT * INTO o FROM payments WHERE organization_id=NEW.organization_id AND id=NEW.reverses_payment_id;
  IF NOT FOUND OR (NEW.service_account_id,NEW.service_invoice_id) IS DISTINCT FROM (o.service_account_id,o.service_invoice_id) THEN RAISE EXCEPTION 'refund service context must match the original payment' USING ERRCODE='23514';END IF;
  RETURN NEW;
 END IF;
 IF NEW.service_account_id IS NULL AND NEW.service_invoice_id IS NULL THEN RETURN NEW;END IF;
 SELECT * INTO i FROM invoices WHERE organization_id=NEW.organization_id AND id=NEW.service_invoice_id AND reverses_invoice_id IS NULL AND service_account_id IS NOT NULL;
 IF NOT FOUND OR (NEW.service_account_id,NEW.student_id,NEW.branch_id,NEW.currency::text,NEW.income_type) IS DISTINCT FROM (i.service_account_id,NULL::uuid,i.branch_id,i.currency::text,'other'::text) THEN RAISE EXCEPTION 'service collection must reference its original invoice and account' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_aa_service_payment_context BEFORE INSERT ON payments FOR EACH ROW EXECUTE FUNCTION app.guard_service_payment_context();
CREATE FUNCTION app.check_service_allocation_context() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE p payments%ROWTYPE;i invoices%ROWTYPE;
BEGIN
 SELECT * INTO p FROM payments WHERE organization_id=NEW.organization_id AND id=NEW.payment_id;
 SELECT * INTO i FROM invoices WHERE organization_id=NEW.organization_id AND id=NEW.invoice_id;
 IF p.service_account_id IS DISTINCT FROM i.service_account_id OR (p.service_account_id IS NOT NULL AND p.service_invoice_id IS DISTINCT FROM i.id) THEN RAISE EXCEPTION 'service allocations must stay on the collected invoice and account' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_aa_service_allocation_context BEFORE INSERT ON payment_allocations FOR EACH ROW EXECUTE FUNCTION app.check_service_allocation_context();
CREATE FUNCTION app.check_service_payment_allocation() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE allocated bigint;
BEGIN
 IF NEW.service_account_id IS NOT NULL THEN
  SELECT coalesce(sum(amount_minor),0) INTO allocated FROM payment_allocations WHERE organization_id=NEW.organization_id AND payment_id=NEW.id;
  IF allocated IS DISTINCT FROM NEW.amount_minor THEN RAISE EXCEPTION 'service payment and its invoice allocation must be saved together' USING ERRCODE='23514';END IF;
 END IF;RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER trg_service_payment_allocation AFTER INSERT ON payments DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.check_service_payment_allocation();

CREATE OR REPLACE FUNCTION app.attach_finance_ledger_account() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE aid uuid;scope_kind text;original_id uuid;
BEGIN
 IF TG_RELID NOT IN('public.invoices'::regclass,'public.payments'::regclass) OR TG_LEVEL<>'ROW' OR TG_WHEN<>'AFTER' OR TG_OP<>'INSERT' OR NEW.organization_id IS DISTINCT FROM app.org_id() THEN RAISE EXCEPTION 'invalid ledger account attachment context' USING ERRCODE='42501';END IF;
 IF TG_RELID='public.invoices'::regclass THEN original_id:=NEW.reverses_invoice_id;ELSE original_id:=NEW.reverses_payment_id;END IF;
 IF original_id IS NOT NULL THEN
  IF TG_RELID='public.invoices'::regclass THEN SELECT account_id INTO aid FROM invoice_ledger_accounts WHERE organization_id=NEW.organization_id AND invoice_id=original_id;
  ELSE SELECT account_id INTO aid FROM payment_ledger_accounts WHERE organization_id=NEW.organization_id AND payment_id=original_id;END IF;
  IF aid IS NULL THEN RAISE EXCEPTION 'original ledger account is missing' USING ERRCODE='23514';END IF;
 ELSIF NEW.service_account_id IS NOT NULL THEN
  SELECT id INTO aid FROM finance_ledger_accounts WHERE organization_id=NEW.organization_id AND id=NEW.service_account_id AND kind='service' AND branch_id=NEW.branch_id AND currency=NEW.currency;
  IF aid IS NULL THEN RAISE EXCEPTION 'service ledger account is missing' USING ERRCODE='23514';END IF;
 ELSE
  scope_kind:=CASE WHEN NEW.student_id IS NULL THEN 'general' ELSE 'nursery' END;
  PERFORM pg_advisory_xact_lock(hashtextextended('ledger-account:'||NEW.organization_id::text||':'||coalesce(NEW.student_id::text,'general')||':'||NEW.branch_id::text||':'||NEW.currency::text,0));
  SELECT id INTO aid FROM finance_ledger_accounts WHERE organization_id=NEW.organization_id AND learner_id IS NOT DISTINCT FROM NEW.student_id AND branch_id=NEW.branch_id AND kind=scope_kind AND currency=NEW.currency;
  IF aid IS NULL THEN
   INSERT INTO finance_ledger_accounts(organization_id,learner_id,branch_id,kind,currency,reason) VALUES(NEW.organization_id,NEW.student_id,NEW.branch_id,scope_kind,NEW.currency,'ربط قيد مالي بالحساب') RETURNING id INTO aid;
  END IF;
 END IF;
 IF TG_RELID='public.invoices'::regclass THEN INSERT INTO invoice_ledger_accounts(organization_id,invoice_id,account_id,created_by) VALUES(NEW.organization_id,NEW.id,aid,NEW.created_by);
 ELSE INSERT INTO payment_ledger_accounts(organization_id,payment_id,account_id,created_by) VALUES(NEW.organization_id,NEW.id,aid,NEW.created_by);END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app.attach_finance_ledger_account() FROM PUBLIC,app_user,app_readonly;
