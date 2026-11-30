-- One organization-local calendar for date-only financial records and overdue reports.
-- Rollback (dev/test only): restore invoice_balances and financial defaults from 0005; DROP FUNCTION app.organization_today(timestamptz);
CREATE FUNCTION app.organization_today(p_at timestamptz DEFAULT now()) RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT (p_at AT TIME ZONE coalesce((SELECT timezone FROM organizations WHERE id = app.org_id()), 'UTC'))::date
$$;
ALTER TABLE invoices ALTER COLUMN issued_on SET DEFAULT app.organization_today();
ALTER TABLE expenses ALTER COLUMN spent_on SET DEFAULT app.organization_today();
CREATE OR REPLACE VIEW invoice_balances WITH (security_invoker = true) AS
SELECT i.id AS invoice_id, i.organization_id, i.branch_id, i.student_id, i.fee_type, i.currency,
  i.issued_on, i.due_on,
  (i.amount_minor + coalesce(c.credited_minor, 0))::bigint AS billed_minor,
  coalesce(a.allocated_minor, 0)::bigint AS paid_minor,
  (i.amount_minor + coalesce(c.credited_minor, 0) - coalesce(a.allocated_minor, 0))::bigint AS outstanding_minor,
  (i.amount_minor + coalesce(c.credited_minor, 0) - coalesce(a.allocated_minor, 0) > 0
    AND i.due_on < (now() AT TIME ZONE coalesce(o.timezone, 'UTC'))::date) AS overdue
FROM invoices i
JOIN organizations o ON o.id = i.organization_id
LEFT JOIN LATERAL (SELECT sum(r.amount_minor) AS credited_minor FROM invoices r WHERE r.reverses_invoice_id = i.id) c ON true
LEFT JOIN LATERAL (SELECT sum(pa.amount_minor) AS allocated_minor FROM payment_allocations pa WHERE pa.invoice_id = i.id) a ON true
WHERE i.reverses_invoice_id IS NULL;
