-- 0124 — invoices, payments, payment_allocations, expenses. Admin, branch manager
-- and accountant may read and append for their branches; nobody else sees money.
-- Appending for a student (or against an invoice/payment) requires being able to
-- see that student — so an accountant cannot book against another branch's child
-- even though foreign keys alone would allow it (finding H4).
-- UPDATE and DELETE do not exist here: no grant, no policy, and a trigger.
--
-- Rollback (dev/test only): DROP POLICY ... ON invoices, payments, payment_allocations, expenses; ... DISABLE ROW LEVEL SECURITY;

SELECT app.enable_rls('invoices');
CREATE POLICY invoices_admin_read ON invoices FOR SELECT USING (app.role() = 'super_admin');
CREATE POLICY invoices_admin_insert ON invoices FOR INSERT
  WITH CHECK (app.role() = 'super_admin' AND app.student_visible(student_id));
CREATE POLICY invoices_branch_read ON invoices FOR SELECT
  USING (app.role() IN ('branch_manager', 'accountant') AND branch_id = ANY (app.branch_ids()));
CREATE POLICY invoices_branch_insert ON invoices FOR INSERT
  WITH CHECK (app.role() IN ('branch_manager', 'accountant')
              AND branch_id = ANY (app.branch_ids())
              AND app.student_visible(student_id));

SELECT app.enable_rls('payments');
CREATE POLICY payments_admin_read ON payments FOR SELECT USING (app.role() = 'super_admin');
CREATE POLICY payments_admin_insert ON payments FOR INSERT
  WITH CHECK (app.role() = 'super_admin' AND (student_id IS NULL OR app.student_visible(student_id)));
CREATE POLICY payments_branch_read ON payments FOR SELECT
  USING (app.role() IN ('branch_manager', 'accountant') AND branch_id = ANY (app.branch_ids()));
CREATE POLICY payments_branch_insert ON payments FOR INSERT
  WITH CHECK (app.role() IN ('branch_manager', 'accountant')
              AND branch_id = ANY (app.branch_ids())
              AND (student_id IS NULL OR app.student_visible(student_id)));

SELECT app.enable_rls('payment_allocations');
CREATE POLICY allocations_read ON payment_allocations FOR SELECT
  USING (app.role() IN ('super_admin', 'branch_manager', 'accountant')
         AND EXISTS (SELECT 1 FROM payments p WHERE p.id = payment_allocations.payment_id));
CREATE POLICY allocations_insert ON payment_allocations FOR INSERT
  WITH CHECK (app.role() IN ('super_admin', 'branch_manager', 'accountant')
              AND EXISTS (SELECT 1 FROM payments p WHERE p.id = payment_allocations.payment_id)
              AND EXISTS (SELECT 1 FROM invoices i WHERE i.id = payment_allocations.invoice_id));

SELECT app.enable_rls('expenses');
CREATE POLICY expenses_admin_read ON expenses FOR SELECT USING (app.role() = 'super_admin');
CREATE POLICY expenses_admin_insert ON expenses FOR INSERT WITH CHECK (app.role() = 'super_admin');
CREATE POLICY expenses_branch_read ON expenses FOR SELECT
  USING (app.role() IN ('branch_manager', 'accountant') AND branch_id = ANY (app.branch_ids()));
CREATE POLICY expenses_branch_insert ON expenses FOR INSERT
  WITH CHECK (app.role() IN ('branch_manager', 'accountant') AND branch_id = ANY (app.branch_ids()));
