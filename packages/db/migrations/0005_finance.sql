-- 0005 — money. Invoices, payments, allocations, expenses and payroll payouts are
-- APPEND-ONLY: no UPDATE/DELETE grant for the application and a trigger that
-- raises for everyone else. A correction is a reversing entry (negative amount
-- pointing at the original). Amounts are bigint minor units (piasters).
--
-- Rollback (dev/test only): DROP VIEW payroll_statements, invoice_balances;
--   DROP TABLE payroll_payouts, payroll_adjustments, payroll_records, expenses,
--   payment_allocations, payments, invoices CASCADE;

CREATE TABLE invoices (
  id                  uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id     uuid NOT NULL,
  branch_id           uuid NOT NULL,
  student_id          uuid NOT NULL,
  fee_type            text NOT NULL CHECK (fee_type IN ('tuition', 'uniform', 'books', 'transport', 'other')),
  description         text NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  amount_minor        bigint NOT NULL CHECK (amount_minor <> 0),
  currency            char(3) NOT NULL DEFAULT 'EGP' CHECK (currency ~ '^[A-Z]{3}$'),
  issued_on           date NOT NULL DEFAULT current_date,
  due_on              date NOT NULL,
  reverses_invoice_id uuid,
  created_at          timestamptz NOT NULL DEFAULT now(),
  created_by          uuid,
  -- A credit note (negative) must point at the invoice it reduces, and only it may be negative.
  CHECK ((reverses_invoice_id IS NOT NULL) = (amount_minor < 0)),
  CHECK (due_on >= issued_on),
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches (organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, student_id) REFERENCES students (organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, reverses_invoice_id) REFERENCES invoices (organization_id, id) ON DELETE RESTRICT,
  UNIQUE (organization_id, id)
);
CREATE INDEX invoices_student_idx ON invoices (organization_id, student_id, due_on);
CREATE INDEX invoices_branch_due_idx ON invoices (organization_id, branch_id, due_on);
CREATE INDEX invoices_reverses_idx ON invoices (reverses_invoice_id) WHERE reverses_invoice_id IS NOT NULL;
SELECT app.make_append_only('invoices');

CREATE TABLE payments (
  id                  uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id     uuid NOT NULL,
  branch_id           uuid NOT NULL,
  student_id          uuid,
  income_type         text NOT NULL CHECK (income_type IN ('tuition', 'uniform', 'books', 'transport', 'canteen', 'other')),
  method              text NOT NULL DEFAULT 'cash' CHECK (method IN ('cash', 'card', 'transfer', 'other')),
  amount_minor        bigint NOT NULL CHECK (amount_minor <> 0),
  currency            char(3) NOT NULL DEFAULT 'EGP' CHECK (currency ~ '^[A-Z]{3}$'),
  paid_at             timestamptz NOT NULL DEFAULT now(),
  reference           text NOT NULL DEFAULT '' CHECK (length(reference) <= 200),
  note                text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  reverses_payment_id uuid,
  created_at          timestamptz NOT NULL DEFAULT now(),
  created_by          uuid,
  CHECK ((reverses_payment_id IS NOT NULL) = (amount_minor < 0)),
  -- Canteen/other income has no student; every other income is tied to one.
  CHECK (student_id IS NOT NULL OR income_type IN ('canteen', 'other')),
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches (organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, student_id) REFERENCES students (organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, reverses_payment_id) REFERENCES payments (organization_id, id) ON DELETE RESTRICT,
  UNIQUE (organization_id, id)
);
CREATE INDEX payments_student_idx ON payments (organization_id, student_id, paid_at DESC);
CREATE INDEX payments_branch_paid_idx ON payments (organization_id, branch_id, paid_at DESC);
CREATE INDEX payments_reverses_idx ON payments (reverses_payment_id) WHERE reverses_payment_id IS NOT NULL;
SELECT app.make_append_only('payments');

-- Which invoice a payment settles. Reversing a payment adds negative allocations.
CREATE TABLE payment_allocations (
  id              uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL,
  payment_id      uuid NOT NULL,
  invoice_id      uuid NOT NULL,
  amount_minor    bigint NOT NULL CHECK (amount_minor <> 0),
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid,
  FOREIGN KEY (organization_id, payment_id) REFERENCES payments (organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, invoice_id) REFERENCES invoices (organization_id, id) ON DELETE RESTRICT
);
CREATE INDEX payment_allocations_payment_idx ON payment_allocations (payment_id);
CREATE INDEX payment_allocations_invoice_idx ON payment_allocations (invoice_id);
SELECT app.make_append_only('payment_allocations');

CREATE TABLE expenses (
  id                  uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id     uuid NOT NULL,
  branch_id           uuid NOT NULL,
  category            text NOT NULL CHECK (category IN ('supplies', 'maintenance', 'utilities', 'rent', 'transport', 'other')),
  amount_minor        bigint NOT NULL CHECK (amount_minor <> 0),
  currency            char(3) NOT NULL DEFAULT 'EGP' CHECK (currency ~ '^[A-Z]{3}$'),
  spent_on            date NOT NULL DEFAULT current_date,
  description         text NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
  attachment_file_id  uuid,
  reverses_expense_id uuid,
  created_at          timestamptz NOT NULL DEFAULT now(),
  created_by          uuid,
  CHECK ((reverses_expense_id IS NOT NULL) = (amount_minor < 0)),
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches (organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, attachment_file_id) REFERENCES files (organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, reverses_expense_id) REFERENCES expenses (organization_id, id) ON DELETE RESTRICT,
  UNIQUE (organization_id, id)
);
CREATE INDEX expenses_branch_idx ON expenses (organization_id, branch_id, spent_on DESC);
CREATE INDEX expenses_reverses_idx ON expenses (reverses_expense_id) WHERE reverses_expense_id IS NOT NULL;
SELECT app.make_append_only('expenses');

-- ---------------------------------------------------------------------------
-- Ledger consistency (checks that need other rows). Advisory locks serialise
-- concurrent writers per parent row; SELECT ... FOR UPDATE would need UPDATE
-- privilege, which the application deliberately does not have.
-- ---------------------------------------------------------------------------
CREATE FUNCTION app.check_invoice_reversal() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  o invoices%ROWTYPE;
  v_reversed bigint;
BEGIN
  IF NEW.reverses_invoice_id IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.reverses_invoice_id::text, 0));
  SELECT * INTO o FROM invoices WHERE id = NEW.reverses_invoice_id AND organization_id = NEW.organization_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'original invoice not found' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF o.reverses_invoice_id IS NOT NULL THEN
    RAISE EXCEPTION 'a credit note cannot itself be reversed' USING ERRCODE = 'check_violation';
  END IF;
  IF o.student_id <> NEW.student_id OR o.branch_id <> NEW.branch_id OR o.currency <> NEW.currency THEN
    RAISE EXCEPTION 'a credit note must match the original invoice (student, branch, currency)' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(-amount_minor), 0) INTO v_reversed FROM invoices WHERE reverses_invoice_id = o.id;
  IF v_reversed + (-NEW.amount_minor) > o.amount_minor THEN
    RAISE EXCEPTION 'credit notes cannot exceed the invoice amount' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER trg_check_reversal BEFORE INSERT ON invoices FOR EACH ROW EXECUTE FUNCTION app.check_invoice_reversal();

CREATE FUNCTION app.check_payment_reversal() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  o payments%ROWTYPE;
  v_reversed bigint;
BEGIN
  IF NEW.reverses_payment_id IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.reverses_payment_id::text, 0));
  SELECT * INTO o FROM payments WHERE id = NEW.reverses_payment_id AND organization_id = NEW.organization_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'original payment not found' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF o.reverses_payment_id IS NOT NULL THEN
    RAISE EXCEPTION 'a reversal cannot itself be reversed' USING ERRCODE = 'check_violation';
  END IF;
  IF o.student_id IS DISTINCT FROM NEW.student_id OR o.branch_id <> NEW.branch_id
     OR o.currency <> NEW.currency OR o.income_type <> NEW.income_type THEN
    RAISE EXCEPTION 'a reversal must match the original payment (student, branch, currency, income type)' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(-amount_minor), 0) INTO v_reversed FROM payments WHERE reverses_payment_id = o.id;
  IF v_reversed + (-NEW.amount_minor) > o.amount_minor THEN
    RAISE EXCEPTION 'reversals cannot exceed the payment amount' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER trg_check_reversal BEFORE INSERT ON payments FOR EACH ROW EXECUTE FUNCTION app.check_payment_reversal();

CREATE FUNCTION app.check_expense_reversal() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  o expenses%ROWTYPE;
  v_reversed bigint;
BEGIN
  IF NEW.reverses_expense_id IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.reverses_expense_id::text, 0));
  SELECT * INTO o FROM expenses WHERE id = NEW.reverses_expense_id AND organization_id = NEW.organization_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'original expense not found' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF o.reverses_expense_id IS NOT NULL THEN
    RAISE EXCEPTION 'a reversal cannot itself be reversed' USING ERRCODE = 'check_violation';
  END IF;
  IF o.branch_id <> NEW.branch_id OR o.currency <> NEW.currency OR o.category <> NEW.category THEN
    RAISE EXCEPTION 'a reversal must match the original expense (branch, currency, category)' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(-amount_minor), 0) INTO v_reversed FROM expenses WHERE reverses_expense_id = o.id;
  IF v_reversed + (-NEW.amount_minor) > o.amount_minor THEN
    RAISE EXCEPTION 'reversals cannot exceed the expense amount' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER trg_check_reversal BEFORE INSERT ON expenses FOR EACH ROW EXECUTE FUNCTION app.check_expense_reversal();

-- An allocation links a payment and an invoice of the same student and may not
-- over-allocate either side (Σ allocations ≤ payment, Σ allocations ≤ billed).
CREATE FUNCTION app.check_payment_allocation() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  p payments%ROWTYPE;
  i invoices%ROWTYPE;
  v_billed bigint;
  v_paid_on_invoice bigint;
  v_allocated_from_payment bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.payment_id::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.invoice_id::text, 0));
  SELECT * INTO p FROM payments WHERE id = NEW.payment_id AND organization_id = NEW.organization_id;
  SELECT * INTO i FROM invoices WHERE id = NEW.invoice_id AND organization_id = NEW.organization_id;
  IF p.id IS NULL OR i.id IS NULL THEN
    RAISE EXCEPTION 'payment or invoice not found' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF i.reverses_invoice_id IS NOT NULL THEN
    RAISE EXCEPTION 'cannot allocate a payment to a credit note' USING ERRCODE = 'check_violation';
  END IF;
  IF p.student_id IS DISTINCT FROM i.student_id OR p.branch_id <> i.branch_id OR p.currency <> i.currency THEN
    RAISE EXCEPTION 'payment and invoice must belong to the same student, branch and currency' USING ERRCODE = 'check_violation';
  END IF;
  IF (p.amount_minor > 0) <> (NEW.amount_minor > 0) THEN
    RAISE EXCEPTION 'allocation sign must match the payment (reversals allocate negative amounts)' USING ERRCODE = 'check_violation';
  END IF;

  SELECT coalesce(sum(amount_minor), 0) INTO v_allocated_from_payment FROM payment_allocations WHERE payment_id = p.id;
  IF abs(v_allocated_from_payment + NEW.amount_minor) > abs(p.amount_minor) THEN
    RAISE EXCEPTION 'allocations exceed the payment amount' USING ERRCODE = 'check_violation';
  END IF;

  SELECT i.amount_minor + coalesce(sum(amount_minor), 0) INTO v_billed FROM invoices WHERE reverses_invoice_id = i.id;
  SELECT coalesce(sum(amount_minor), 0) + NEW.amount_minor INTO v_paid_on_invoice FROM payment_allocations WHERE invoice_id = i.id;
  IF v_paid_on_invoice > v_billed OR v_paid_on_invoice < 0 THEN
    RAISE EXCEPTION 'allocations would exceed the invoice balance (or make it negative)' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER trg_check_allocation BEFORE INSERT ON payment_allocations FOR EACH ROW EXECUTE FUNCTION app.check_payment_allocation();

-- Balance and overdue state are derived, never stored. security_invoker makes the
-- view obey the caller's row-level security instead of the owner's.
CREATE VIEW invoice_balances WITH (security_invoker = true) AS
SELECT
  i.id AS invoice_id, i.organization_id, i.branch_id, i.student_id, i.fee_type, i.currency,
  i.issued_on, i.due_on,
  (i.amount_minor + coalesce(c.credited_minor, 0))::bigint              AS billed_minor,
  coalesce(a.allocated_minor, 0)::bigint                                AS paid_minor,
  (i.amount_minor + coalesce(c.credited_minor, 0) - coalesce(a.allocated_minor, 0))::bigint AS outstanding_minor,
  (i.amount_minor + coalesce(c.credited_minor, 0) - coalesce(a.allocated_minor, 0) > 0
     AND i.due_on < current_date)                                       AS overdue
FROM invoices i
LEFT JOIN LATERAL (SELECT sum(r.amount_minor) AS credited_minor FROM invoices r WHERE r.reverses_invoice_id = i.id) c ON true
LEFT JOIN LATERAL (SELECT sum(pa.amount_minor) AS allocated_minor FROM payment_allocations pa WHERE pa.invoice_id = i.id) a ON true
WHERE i.reverses_invoice_id IS NULL;

-- ---------------------------------------------------------------------------
-- Payroll: a monthly record per staff member that is editable as a draft and
-- frozen when finalized; money actually paid out is an append-only ledger.
-- ---------------------------------------------------------------------------
CREATE TABLE payroll_records (
  id                   uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id      uuid NOT NULL,
  branch_id            uuid NOT NULL,
  user_id              uuid NOT NULL,
  month                date NOT NULL CHECK (extract(day FROM month) = 1),
  base_salary_minor    bigint NOT NULL CHECK (base_salary_minor >= 0),
  absence_days         numeric(4, 1) NOT NULL DEFAULT 0 CHECK (absence_days >= 0),
  deductions_minor     bigint NOT NULL DEFAULT 0 CHECK (deductions_minor >= 0),
  extra_deductions_minor bigint NOT NULL DEFAULT 0 CHECK (extra_deductions_minor >= 0),
  bonuses_minor        bigint NOT NULL DEFAULT 0 CHECK (bonuses_minor >= 0),
  currency             char(3) NOT NULL DEFAULT 'EGP' CHECK (currency ~ '^[A-Z]{3}$'),
  status               text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'finalized')),
  finalized_at         timestamptz,
  notes                text NOT NULL DEFAULT '',
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  created_by           uuid,
  updated_by           uuid,
  CHECK ((status = 'finalized') = (finalized_at IS NOT NULL)),
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches (organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, user_id) REFERENCES users (organization_id, id) ON DELETE RESTRICT,
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, user_id, month)
);
CREATE INDEX payroll_records_branch_month_idx ON payroll_records (organization_id, branch_id, month);
SELECT app.attach_standard_triggers('payroll_records');

CREATE TABLE payroll_adjustments (
  id              uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL,
  record_id       uuid NOT NULL,
  type            text NOT NULL CHECK (type IN ('bonus', 'deduction')),
  amount_minor    bigint NOT NULL CHECK (amount_minor > 0),
  note            text NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid,
  updated_by      uuid,
  FOREIGN KEY (organization_id, record_id) REFERENCES payroll_records (organization_id, id) ON DELETE RESTRICT
);
CREATE INDEX payroll_adjustments_record_idx ON payroll_adjustments (record_id);
SELECT app.attach_standard_triggers('payroll_adjustments');

-- A finalized month is frozen: neither the record nor its adjustments change.
CREATE FUNCTION app.freeze_finalized_payroll() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_record uuid;
  v_status text;
BEGIN
  IF TG_TABLE_NAME = 'payroll_records' THEN
    IF TG_OP = 'DELETE' THEN
      IF OLD.status = 'finalized' THEN
        RAISE EXCEPTION 'a finalized payroll record cannot be deleted' USING ERRCODE = 'restrict_violation';
      END IF;
      RETURN OLD;
    END IF;
    IF OLD.status = 'finalized' THEN
      RAISE EXCEPTION 'a finalized payroll record cannot be changed' USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
  END IF;
  v_record := CASE WHEN TG_OP = 'DELETE' THEN OLD.record_id ELSE NEW.record_id END;
  SELECT status INTO v_status FROM payroll_records WHERE id = v_record;
  IF v_status = 'finalized' THEN
    RAISE EXCEPTION 'adjustments of a finalized payroll record cannot be changed' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;
CREATE TRIGGER trg_freeze BEFORE UPDATE OR DELETE ON payroll_records FOR EACH ROW EXECUTE FUNCTION app.freeze_finalized_payroll();
CREATE TRIGGER trg_freeze BEFORE INSERT OR UPDATE OR DELETE ON payroll_adjustments FOR EACH ROW EXECUTE FUNCTION app.freeze_finalized_payroll();

CREATE TABLE payroll_payouts (
  id                 uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id    uuid NOT NULL,
  record_id          uuid NOT NULL,
  amount_minor       bigint NOT NULL CHECK (amount_minor <> 0),
  paid_at            timestamptz NOT NULL DEFAULT now(),
  method             text NOT NULL DEFAULT 'cash' CHECK (method IN ('cash', 'transfer', 'other')),
  reverses_payout_id uuid,
  note               text NOT NULL DEFAULT '',
  created_at         timestamptz NOT NULL DEFAULT now(),
  created_by         uuid,
  CHECK ((reverses_payout_id IS NOT NULL) = (amount_minor < 0)),
  FOREIGN KEY (organization_id, record_id) REFERENCES payroll_records (organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, reverses_payout_id) REFERENCES payroll_payouts (organization_id, id) ON DELETE RESTRICT,
  UNIQUE (organization_id, id)
);
CREATE INDEX payroll_payouts_record_idx ON payroll_payouts (record_id);
SELECT app.make_append_only('payroll_payouts');

-- Only finalized months can be paid, and never more than the net amount.
CREATE FUNCTION app.check_payroll_payout() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  r payroll_records%ROWTYPE;
  v_net bigint;
  v_paid bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.record_id::text, 0));
  SELECT * INTO r FROM payroll_records WHERE id = NEW.record_id AND organization_id = NEW.organization_id;
  IF r.status IS DISTINCT FROM 'finalized' THEN
    RAISE EXCEPTION 'only a finalized payroll record can be paid' USING ERRCODE = 'check_violation';
  END IF;
  SELECT r.base_salary_minor - r.deductions_minor - r.extra_deductions_minor + r.bonuses_minor
         + coalesce(sum(CASE type WHEN 'bonus' THEN amount_minor ELSE -amount_minor END), 0)
    INTO v_net FROM payroll_adjustments WHERE record_id = r.id;
  SELECT coalesce(sum(amount_minor), 0) + NEW.amount_minor INTO v_paid FROM payroll_payouts WHERE record_id = r.id;
  IF v_paid > v_net OR v_paid < 0 THEN
    RAISE EXCEPTION 'payouts would exceed the net salary (or reverse more than was paid)' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.reverses_payout_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM payroll_payouts WHERE id = NEW.reverses_payout_id AND record_id = NEW.record_id AND amount_minor > 0) THEN
    RAISE EXCEPTION 'a payout reversal must reference a payout of the same record' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER trg_check_payout BEFORE INSERT ON payroll_payouts FOR EACH ROW EXECUTE FUNCTION app.check_payroll_payout();

CREATE VIEW payroll_statements WITH (security_invoker = true) AS
SELECT
  r.id AS record_id, r.organization_id, r.branch_id, r.user_id, r.month, r.status, r.currency,
  r.base_salary_minor,
  (r.base_salary_minor - r.deductions_minor - r.extra_deductions_minor + r.bonuses_minor
    + coalesce(a.adjustments_minor, 0))::bigint                         AS net_minor,
  coalesce(p.paid_minor, 0)::bigint                                     AS paid_minor
FROM payroll_records r
LEFT JOIN LATERAL (
  SELECT sum(CASE type WHEN 'bonus' THEN amount_minor ELSE -amount_minor END) AS adjustments_minor
  FROM payroll_adjustments x WHERE x.record_id = r.id) a ON true
LEFT JOIN LATERAL (SELECT sum(amount_minor) AS paid_minor FROM payroll_payouts y WHERE y.record_id = r.id) p ON true;

-- Application role: append-only tables get no UPDATE/DELETE.
GRANT SELECT, INSERT ON invoices, payments, payment_allocations, expenses, payroll_payouts TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON payroll_records, payroll_adjustments TO app_user;
GRANT SELECT ON invoice_balances, payroll_statements TO app_user, app_readonly;
GRANT SELECT ON invoices, payments, payment_allocations, expenses, payroll_payouts,
  payroll_records, payroll_adjustments TO app_readonly;
