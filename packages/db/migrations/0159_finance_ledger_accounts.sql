-- Additive account contexts over the existing immutable ledger. No existing
-- invoice/payment, money, allocation, receipt ID or nursery reference is changed.
-- Service accounts are envelopes only; service issuance/confirmation is later.
-- Recovery: retain0159 writes and restore a verified complete0158 snapshot with
-- matching code/profiles, or apply a forward correction.
CREATE TABLE finance_ledger_accounts(
 id uuid PRIMARY KEY DEFAULT app.uuid_v7(),organization_id uuid NOT NULL,learner_id uuid,branch_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN('nursery','service','general')),service_id uuid,
 currency char(3) NOT NULL CHECK(currency~'^[A-Z]{3}$'),learner_name text,service_name text NOT NULL,branch_name text NOT NULL,
 source_request_id uuid,source_request_revision bigint,reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
 created_at timestamptz NOT NULL DEFAULT now(),created_by uuid,
 UNIQUE(organization_id,id),
 FOREIGN KEY(organization_id,learner_id) REFERENCES learners(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,branch_id) REFERENCES branches(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,service_id) REFERENCES education_services(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,source_request_id,source_request_revision) REFERENCES service_registration_request_versions(organization_id,request_id,revision) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,created_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT,
 CHECK((kind='service')=(service_id IS NOT NULL)),CHECK((kind='general')=(learner_id IS NULL)),
 CHECK((learner_id IS NULL)=(learner_name IS NULL)),
 CHECK((kind='service')=(source_request_id IS NOT NULL AND source_request_revision IS NOT NULL)),
 CHECK(kind='service' OR (source_request_id IS NULL AND source_request_revision IS NULL))
);
CREATE UNIQUE INDEX finance_ledger_account_context ON finance_ledger_accounts(organization_id,learner_id,branch_id,kind,service_id,currency) NULLS NOT DISTINCT;
CREATE INDEX finance_ledger_account_list ON finance_ledger_accounts(organization_id,branch_id,id DESC);
CREATE TABLE invoice_ledger_accounts(
 organization_id uuid NOT NULL,invoice_id uuid NOT NULL,account_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),created_by uuid,
 PRIMARY KEY(organization_id,invoice_id),
 FOREIGN KEY(organization_id,invoice_id) REFERENCES invoices(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,account_id) REFERENCES finance_ledger_accounts(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,created_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT
);
CREATE INDEX invoice_ledger_account_lookup ON invoice_ledger_accounts(organization_id,account_id,invoice_id);
CREATE TABLE payment_ledger_accounts(
 organization_id uuid NOT NULL,payment_id uuid NOT NULL,account_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),created_by uuid,
 PRIMARY KEY(organization_id,payment_id),
 FOREIGN KEY(organization_id,payment_id) REFERENCES payments(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,account_id) REFERENCES finance_ledger_accounts(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,created_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT
);
CREATE INDEX payment_ledger_account_lookup ON payment_ledger_accounts(organization_id,account_id,payment_id);
-- Owner-only additive backfill within this migration transaction. Existing rows
-- are only read. Restore FORCE before installing runtime policies and bridges.
ALTER TABLE invoices NO FORCE ROW LEVEL SECURITY;ALTER TABLE payments NO FORCE ROW LEVEL SECURITY;
ALTER TABLE learners NO FORCE ROW LEVEL SECURITY;ALTER TABLE branches NO FORCE ROW LEVEL SECURITY;
INSERT INTO finance_ledger_accounts(organization_id,learner_id,branch_id,kind,currency,learner_name,service_name,branch_name,reason)
SELECT DISTINCT e.organization_id,e.student_id,e.branch_id,CASE WHEN e.student_id IS NULL THEN 'general' ELSE 'nursery' END,e.currency,l.name,
 CASE WHEN e.student_id IS NULL THEN 'إيراد عام' ELSE 'الحضانة' END,b.name,'ربط الدفتر القائم'
FROM(SELECT organization_id,student_id,branch_id,currency FROM invoices UNION SELECT organization_id,student_id,branch_id,currency FROM payments)e
LEFT JOIN learners l ON l.organization_id=e.organization_id AND l.id=e.student_id JOIN branches b ON b.organization_id=e.organization_id AND b.id=e.branch_id;
INSERT INTO invoice_ledger_accounts(organization_id,invoice_id,account_id)
 SELECT i.organization_id,i.id,a.id FROM invoices i JOIN finance_ledger_accounts a ON a.organization_id=i.organization_id AND a.learner_id=i.student_id AND a.branch_id=i.branch_id AND a.kind='nursery' AND a.currency=i.currency;
INSERT INTO payment_ledger_accounts(organization_id,payment_id,account_id)
 SELECT p.organization_id,p.id,a.id FROM payments p JOIN finance_ledger_accounts a ON a.organization_id=p.organization_id AND a.learner_id IS NOT DISTINCT FROM p.student_id AND a.branch_id=p.branch_id AND a.kind=CASE WHEN p.student_id IS NULL THEN 'general' ELSE 'nursery' END AND a.currency=p.currency;
DO $$ BEGIN
 IF (SELECT count(*) FROM invoices)<>(SELECT count(*) FROM invoice_ledger_accounts) OR (SELECT count(*) FROM payments)<>(SELECT count(*) FROM payment_ledger_accounts) THEN RAISE EXCEPTION 'every ledger entry must have exactly one account';END IF;
END $$;
ALTER TABLE invoices FORCE ROW LEVEL SECURITY;ALTER TABLE payments FORCE ROW LEVEL SECURITY;
ALTER TABLE learners FORCE ROW LEVEL SECURITY;ALTER TABLE branches FORCE ROW LEVEL SECURITY;
SELECT app.make_append_only('finance_ledger_accounts');SELECT app.make_append_only('invoice_ledger_accounts');SELECT app.make_append_only('payment_ledger_accounts');
SELECT app.enable_rls('finance_ledger_accounts');SELECT app.enable_rls('invoice_ledger_accounts');SELECT app.enable_rls('payment_ledger_accounts');
CREATE FUNCTION app.finance_ledger_account_visible(bid uuid) RETURNS boolean LANGUAGE sql STABLE PARALLEL SAFE AS $$
 SELECT coalesce(app.has_permission('finance') AND app.has_permission('finance.read') AND
 (app.role()='super_admin' OR (app.role() IN('branch_manager','accountant') AND bid=ANY(app.branch_ids())) OR (app.custom_can('finance','finance.read') AND app.custom_branch_scope(bid))),false)
$$;
CREATE POLICY ledger_account_financial_read ON finance_ledger_accounts FOR SELECT USING(app.finance_ledger_account_visible(branch_id));
CREATE POLICY ledger_account_admin_open ON finance_ledger_accounts FOR INSERT WITH CHECK(app.role()='super_admin' AND app.learner_identity_read() AND app.can_finance_operation('finance.issue') AND kind='service');
CREATE POLICY ledger_account_bridge ON finance_ledger_accounts FOR ALL TO app_owner USING(pg_trigger_depth()>0) WITH CHECK(pg_trigger_depth()>0);
CREATE POLICY invoice_account_read ON invoice_ledger_accounts FOR SELECT USING(EXISTS(SELECT 1 FROM finance_ledger_accounts a WHERE a.id=account_id));
CREATE POLICY payment_account_read ON payment_ledger_accounts FOR SELECT USING(EXISTS(SELECT 1 FROM finance_ledger_accounts a WHERE a.id=account_id));
CREATE POLICY invoice_account_bridge ON invoice_ledger_accounts FOR ALL TO app_owner USING(pg_trigger_depth()>0) WITH CHECK(pg_trigger_depth()>0);
CREATE POLICY payment_account_bridge ON payment_ledger_accounts FOR ALL TO app_owner USING(pg_trigger_depth()>0) WITH CHECK(pg_trigger_depth()>0);
CREATE FUNCTION app.guard_finance_ledger_account() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r service_registration_requests%ROWTYPE;v service_registration_request_versions%ROWTYPE;
BEGIN
 IF TG_RELID<>'public.finance_ledger_accounts'::regclass OR TG_LEVEL<>'ROW' OR TG_WHEN<>'BEFORE' OR TG_OP<>'INSERT' OR NEW.organization_id IS DISTINCT FROM app.org_id() THEN RAISE EXCEPTION 'invalid financial account bridge context' USING ERRCODE='42501';END IF;
 IF NEW.kind='service' THEN
  IF app.role() IS DISTINCT FROM 'super_admin' OR app.user_id() IS NULL OR NOT app.learner_identity_read() OR NOT app.can_finance_operation('finance.issue') THEN RAISE EXCEPTION 'service account opening requires the authorized administrator' USING ERRCODE='42501';END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('service-request:'||NEW.source_request_id::text,0));
  SELECT * INTO r FROM service_registration_requests WHERE organization_id=NEW.organization_id AND id=NEW.source_request_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'service account request not found' USING ERRCODE='23514';END IF;
  SELECT * INTO v FROM service_registration_request_versions WHERE organization_id=NEW.organization_id AND request_id=r.id ORDER BY revision DESC LIMIT 1;
  IF v.revision IS DISTINCT FROM NEW.source_request_revision THEN RAISE EXCEPTION 'service account request revision changed' USING ERRCODE='23514';END IF;
  IF v.offer_version_id IS NULL OR NOT app.service_offer_current(v.offer_version_id) THEN RAISE EXCEPTION 'choose a current approved plan before opening the service account' USING ERRCODE='23514';END IF;
  NEW.learner_id:=r.learner_id;NEW.service_id:=r.service_id;NEW.branch_id:=r.branch_id;NEW.currency:=v.agreement->>'currency';
  SELECT name INTO NEW.service_name FROM education_services WHERE organization_id=NEW.organization_id AND id=r.service_id;
 ELSE
  IF pg_trigger_depth()<=1 THEN RAISE EXCEPTION 'legacy financial accounts are created only by the ledger bridge' USING ERRCODE='42501';END IF;
  NEW.service_id:=NULL;NEW.source_request_id:=NULL;NEW.source_request_revision:=NULL;
  NEW.kind:=CASE WHEN NEW.learner_id IS NULL THEN 'general' ELSE 'nursery' END;
  NEW.service_name:=CASE WHEN NEW.learner_id IS NULL THEN 'إيراد عام' ELSE 'الحضانة' END;
 END IF;
 SELECT name INTO NEW.branch_name FROM branches WHERE organization_id=NEW.organization_id AND id=NEW.branch_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'financial account branch not found' USING ERRCODE='23514';END IF;
 NEW.learner_name:=NULL;
 IF NEW.learner_id IS NOT NULL THEN
  SELECT name INTO NEW.learner_name FROM learners WHERE organization_id=NEW.organization_id AND id=NEW.learner_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'financial account learner not found' USING ERRCODE='23514';END IF;
 END IF;
 NEW.created_at:=now();NEW.created_by:=app.user_id();NEW.reason:=btrim(NEW.reason);RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app.guard_finance_ledger_account() FROM PUBLIC,app_user,app_readonly;
CREATE TRIGGER trg_guard_finance_ledger_account BEFORE INSERT ON finance_ledger_accounts FOR EACH ROW EXECUTE FUNCTION app.guard_finance_ledger_account();
CREATE FUNCTION app.attach_finance_ledger_account() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE aid uuid;scope_kind text;original_id uuid;
BEGIN
 IF TG_RELID NOT IN('public.invoices'::regclass,'public.payments'::regclass) OR TG_LEVEL<>'ROW' OR TG_WHEN<>'AFTER' OR TG_OP<>'INSERT' OR NEW.organization_id IS DISTINCT FROM app.org_id() THEN RAISE EXCEPTION 'invalid ledger account attachment context' USING ERRCODE='42501';END IF;
 IF TG_RELID='public.invoices'::regclass THEN original_id:=NEW.reverses_invoice_id;ELSE original_id:=NEW.reverses_payment_id;END IF;
 IF original_id IS NOT NULL THEN
  IF TG_RELID='public.invoices'::regclass THEN SELECT account_id INTO aid FROM invoice_ledger_accounts WHERE organization_id=NEW.organization_id AND invoice_id=original_id;
  ELSE SELECT account_id INTO aid FROM payment_ledger_accounts WHERE organization_id=NEW.organization_id AND payment_id=original_id;END IF;
  IF aid IS NULL THEN RAISE EXCEPTION 'original ledger account is missing' USING ERRCODE='23514';END IF;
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
CREATE TRIGGER trg_zz_attach_finance_account AFTER INSERT ON invoices FOR EACH ROW EXECUTE FUNCTION app.attach_finance_ledger_account();
CREATE TRIGGER trg_zz_attach_finance_account AFTER INSERT ON payments FOR EACH ROW EXECUTE FUNCTION app.attach_finance_ledger_account();
GRANT SELECT,INSERT ON finance_ledger_accounts TO app_user;
GRANT SELECT ON invoice_ledger_accounts,payment_ledger_accounts TO app_user;
-- No reporting role grant: the new read model contains restricted identity labels.
