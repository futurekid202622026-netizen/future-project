-- Financial section access and individual operations are separate capabilities.
-- Context is transaction-local and is rebuilt from authoritative user overrides per request.
-- Existing organization/branch/role policies remain in force; these restrictions only narrow them.
-- Rollback: use a forward migration restoring the prior policies/check contract;
-- isolated dev/test databases may be recreated by the guarded test reset instead.
-- Do not drop these restrictions in a shared database while capability-aware clients are active.
ALTER TABLE user_permission_overrides DROP CONSTRAINT user_permission_overrides_permission_check;
ALTER TABLE user_permission_overrides ADD CONSTRAINT user_permission_overrides_permission_check
  CHECK (permission IN (
    'dashboard', 'users', 'permissions', 'branches', 'classes', 'students', 'attendance',
    'teachers', 'payroll', 'finance', 'reports', 'lms', 'meetings', 'transport',
    'finance.collect', 'finance.issue', 'finance.credit', 'finance.reverse',
    'finance.expenses', 'finance.expenses.reverse', 'finance.receipts', 'finance.export'
  ));

CREATE FUNCTION app.has_permission(permission_key text) RETURNS boolean
LANGUAGE plpgsql STABLE PARALLEL SAFE AS $$
DECLARE permissions jsonb;
BEGIN
  permissions := nullif(current_setting('app.permissions', true), '')::jsonb;
  IF permissions IS NULL OR jsonb_typeof(permissions) <> 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(permissions) > 22 OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(permissions) element
    WHERE jsonb_typeof(element) <> 'string' OR element #>> '{}' NOT IN (
      'dashboard', 'users', 'permissions', 'branches', 'classes', 'students', 'attendance',
      'teachers', 'payroll', 'finance', 'reports', 'lms', 'meetings', 'transport',
      'finance.collect', 'finance.issue', 'finance.credit', 'finance.reverse',
      'finance.expenses', 'finance.expenses.reverse', 'finance.receipts', 'finance.export'
    )
  ) THEN RETURN false; END IF;
  RETURN permissions ? permission_key;
EXCEPTION WHEN invalid_text_representation THEN
  RETURN false;
END $$;

CREATE FUNCTION app.can_finance_operation(permission_key text) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT coalesce(
    app.role() IN ('super_admin', 'branch_manager', 'accountant')
    AND permission_key IN (
      'finance.collect', 'finance.issue', 'finance.credit', 'finance.reverse',
      'finance.expenses', 'finance.expenses.reverse', 'finance.receipts', 'finance.export'
    )
    AND app.has_permission('finance') AND app.has_permission(permission_key), false)
$$;

CREATE POLICY invoices_finance_read ON invoices AS RESTRICTIVE FOR SELECT
  USING (app.has_permission('finance'));
CREATE POLICY payments_finance_read ON payments AS RESTRICTIVE FOR SELECT
  USING (app.has_permission('finance'));
CREATE POLICY allocations_finance_read ON payment_allocations AS RESTRICTIVE FOR SELECT
  USING (app.has_permission('finance'));
CREATE POLICY expenses_finance_read ON expenses AS RESTRICTIVE FOR SELECT
  USING (app.has_permission('finance'));

CREATE POLICY invoices_operation_insert ON invoices AS RESTRICTIVE FOR INSERT
  WITH CHECK (
    (amount_minor > 0 AND reverses_invoice_id IS NULL AND app.can_finance_operation('finance.issue'))
    OR (amount_minor < 0 AND reverses_invoice_id IS NOT NULL AND app.can_finance_operation('finance.credit'))
  );
CREATE POLICY payments_operation_insert ON payments AS RESTRICTIVE FOR INSERT
  WITH CHECK (
    (amount_minor > 0 AND reverses_payment_id IS NULL AND app.can_finance_operation('finance.collect'))
    OR (amount_minor < 0 AND reverses_payment_id IS NOT NULL AND app.can_finance_operation('finance.reverse'))
  );
CREATE POLICY expenses_operation_insert ON expenses AS RESTRICTIVE FOR INSERT
  WITH CHECK (
    (amount_minor > 0 AND reverses_expense_id IS NULL AND app.can_finance_operation('finance.expenses'))
    OR (amount_minor < 0 AND reverses_expense_id IS NOT NULL AND app.can_finance_operation('finance.expenses.reverse'))
  );
CREATE POLICY allocations_operation_insert ON payment_allocations AS RESTRICTIVE FOR INSERT
  WITH CHECK (EXISTS (
    SELECT 1 FROM payments p WHERE p.id = payment_allocations.payment_id
    AND (
      (p.amount_minor > 0 AND p.reverses_payment_id IS NULL AND app.can_finance_operation('finance.collect'))
      OR (p.amount_minor < 0 AND p.reverses_payment_id IS NOT NULL AND app.can_finance_operation('finance.reverse'))
    )
  ));

-- A manager cannot grant an operation they lack, or restore role defaults by deleting its denial.
-- Keep SELECT visibility so locked overrides can be displayed and preserved by the permission editor.
CREATE POLICY overrides_finance_grant ON user_permission_overrides AS RESTRICTIVE FOR INSERT
  WITH CHECK (app.role() <> 'branch_manager' OR permission NOT LIKE 'finance.%'
    OR NOT granted OR app.can_finance_operation(permission));
CREATE POLICY overrides_finance_update ON user_permission_overrides AS RESTRICTIVE FOR UPDATE
  USING (app.role() <> 'branch_manager' OR permission NOT LIKE 'finance.%'
    OR app.can_finance_operation(permission))
  WITH CHECK (app.role() <> 'branch_manager' OR permission NOT LIKE 'finance.%'
    OR NOT granted OR app.can_finance_operation(permission));
CREATE POLICY overrides_finance_delete ON user_permission_overrides AS RESTRICTIVE FOR DELETE
  USING (app.role() <> 'branch_manager' OR permission NOT LIKE 'finance.%'
    OR app.can_finance_operation(permission));
