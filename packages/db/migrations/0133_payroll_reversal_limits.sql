-- 0133 — a salary payout reversal must not exceed its particular original.
-- The record-wide cap alone allowed concurrent reversals of the same payout to
-- consume money from a different payout. Use the existing record lock so every
-- check sees committed reversals before accepting another one.
-- Rollback (dev/test only): DROP TRIGGER trg_check_payout_original ON payroll_payouts;
-- DROP FUNCTION app.check_payroll_reversal_original();

CREATE FUNCTION app.check_payroll_reversal_original() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_original bigint;
  v_reversed bigint;
BEGIN
  IF NEW.reverses_payout_id IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.record_id::text, 0));
  SELECT amount_minor INTO v_original FROM payroll_payouts
   WHERE id = NEW.reverses_payout_id AND record_id = NEW.record_id
     AND organization_id = NEW.organization_id AND amount_minor > 0;
  IF v_original IS NULL THEN
    RAISE EXCEPTION 'a payout reversal must reference a payout of the same record' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(-amount_minor), 0) INTO v_reversed FROM payroll_payouts
   WHERE reverses_payout_id = NEW.reverses_payout_id;
  IF v_reversed + (-NEW.amount_minor) > v_original THEN
    RAISE EXCEPTION 'reversals exceed the original payout amount' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER trg_check_payout_original BEFORE INSERT ON payroll_payouts
 FOR EACH ROW EXECUTE FUNCTION app.check_payroll_reversal_original();
