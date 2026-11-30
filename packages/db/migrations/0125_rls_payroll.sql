-- 0125 — payroll. Admin, branch manager and accountant run payroll for the staff
-- of their branches; a teacher reads only their own statement. Payouts are
-- append-only (see 0005).
--
-- Rollback (dev/test only): DROP POLICY ... ON payroll_records, payroll_adjustments, payroll_payouts; ... DISABLE ROW LEVEL SECURITY;

SELECT app.enable_rls('payroll_records');
CREATE POLICY payroll_records_admin ON payroll_records FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');
CREATE POLICY payroll_records_branch ON payroll_records FOR ALL
  USING (app.role() IN ('branch_manager', 'accountant') AND branch_id = ANY (app.branch_ids()))
  WITH CHECK (app.role() IN ('branch_manager', 'accountant')
              AND branch_id = ANY (app.branch_ids())
              AND app.staff_in_my_branches(user_id));
CREATE POLICY payroll_records_self_read ON payroll_records FOR SELECT
  USING (user_id = app.user_id());

SELECT app.enable_rls('payroll_adjustments');
CREATE POLICY payroll_adjustments_staff ON payroll_adjustments FOR ALL
  USING (app.role() IN ('super_admin', 'branch_manager', 'accountant')
         AND EXISTS (SELECT 1 FROM payroll_records r WHERE r.id = payroll_adjustments.record_id))
  WITH CHECK (app.role() IN ('super_admin', 'branch_manager', 'accountant')
         AND EXISTS (SELECT 1 FROM payroll_records r WHERE r.id = payroll_adjustments.record_id));
CREATE POLICY payroll_adjustments_self_read ON payroll_adjustments FOR SELECT
  USING (EXISTS (SELECT 1 FROM payroll_records r
                 WHERE r.id = payroll_adjustments.record_id AND r.user_id = app.user_id()));

SELECT app.enable_rls('payroll_payouts');
CREATE POLICY payroll_payouts_read ON payroll_payouts FOR SELECT
  USING (EXISTS (SELECT 1 FROM payroll_records r WHERE r.id = payroll_payouts.record_id));
CREATE POLICY payroll_payouts_insert ON payroll_payouts FOR INSERT
  WITH CHECK (app.role() IN ('super_admin', 'branch_manager', 'accountant')
              AND EXISTS (SELECT 1 FROM payroll_records r WHERE r.id = payroll_payouts.record_id));
