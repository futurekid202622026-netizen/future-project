-- Additive financial invariants. Historical ledger entries are never rewritten.
-- Rollback (dev/test only): restore check_invoice_reversal from 0005; DROP TABLE financial_operations;
-- DROP INDEX expenses_page_idx, invoices_monthly_period_unique; ALTER TABLE invoices DROP COLUMN billing_period, DROP COLUMN source;
-- Existing rows keep an explicit legacy provenance, without changing any financial value.
ALTER TABLE invoices ADD COLUMN source text NOT NULL DEFAULT 'legacy'
  CHECK (source IN ('legacy', 'manual', 'monthly'));
ALTER TABLE invoices ALTER COLUMN source SET DEFAULT 'manual';
ALTER TABLE invoices ADD COLUMN billing_period date;
ALTER TABLE invoices ADD CONSTRAINT invoices_billing_period_check CHECK (
  (source IN ('legacy', 'manual') AND billing_period IS NULL)
  OR (source = 'monthly' AND billing_period IS NOT NULL AND extract(day FROM billing_period) = 1)
);
CREATE UNIQUE INDEX invoices_monthly_period_unique
  ON invoices (organization_id, student_id, fee_type, billing_period)
  WHERE source = 'monthly' AND reverses_invoice_id IS NULL;
CREATE INDEX expenses_page_idx ON expenses (organization_id, branch_id, spent_on DESC, created_at DESC, id DESC);

CREATE TABLE financial_operations (
  organization_id uuid NOT NULL REFERENCES organizations(id),
  actor_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  operation text NOT NULL CHECK (length(operation) BETWEEN 1 AND 100),
  operation_key text NOT NULL CHECK (operation_key ~ '^[A-Za-z0-9_-]{16,100}$'),
  request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  PRIMARY KEY (organization_id, actor_id, operation, operation_key),
  FOREIGN KEY (organization_id, actor_id) REFERENCES users(organization_id, id),
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches(organization_id, id)
);
SELECT app.enable_rls('financial_operations');
CREATE POLICY financial_operations_actor ON financial_operations FOR ALL
  USING (actor_id = app.user_id() AND
    (app.role() = 'super_admin' OR (app.role() IN ('branch_manager', 'accountant') AND branch_id = ANY(app.branch_ids()))))
  WITH CHECK (actor_id = app.user_id() AND
    (app.role() = 'super_admin' OR (app.role() IN ('branch_manager', 'accountant') AND branch_id = ANY(app.branch_ids()))));
SELECT app.make_append_only('financial_operations');
GRANT SELECT, INSERT ON financial_operations TO app_user;

-- Same invoice lock used by payment allocation: credits plus settled money must fit.
CREATE OR REPLACE FUNCTION app.check_invoice_reversal() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE o invoices%ROWTYPE; v_reversed bigint; v_paid bigint;
BEGIN
  IF NEW.reverses_invoice_id IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.reverses_invoice_id::text, 0));
  SELECT * INTO o FROM invoices WHERE id = NEW.reverses_invoice_id AND organization_id = NEW.organization_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'original invoice not found' USING ERRCODE = 'foreign_key_violation'; END IF;
  IF o.reverses_invoice_id IS NOT NULL THEN
    RAISE EXCEPTION 'a credit note cannot itself be reversed' USING ERRCODE = 'check_violation';
  END IF;
  IF o.student_id <> NEW.student_id OR o.branch_id <> NEW.branch_id OR o.currency <> NEW.currency THEN
    RAISE EXCEPTION 'a credit note must match the original invoice (student, branch, currency)' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(-amount_minor), 0) INTO v_reversed FROM invoices WHERE reverses_invoice_id = o.id;
  SELECT coalesce(sum(amount_minor), 0) INTO v_paid FROM payment_allocations WHERE invoice_id = o.id;
  IF v_reversed + (-NEW.amount_minor) + v_paid > o.amount_minor THEN
    RAISE EXCEPTION 'credit notes cannot exceed what is still unpaid' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
