-- 0140 — financial file purposes are an outer boundary, including own uploads.
-- Requires the transaction-local capability helpers introduced in 0139.
-- Permissive uploader/admin policies cannot bypass this restrictive policy.
-- Existing objects, scan quarantine and access audit behavior are retained.
-- Rollback (dev/test only): drop files_financial_purpose_boundary and restore
-- files_referenced_read from 0116_rls_files.sql. Production uses forward fixes.

CREATE POLICY files_financial_purpose_boundary ON files AS RESTRICTIVE FOR ALL
  USING (
    (app.role() <> 'accountant' OR branch_id = ANY (app.branch_ids()))
    AND CASE purpose
      WHEN 'payment_receipt' THEN app.can_finance_operation('finance.receipts')
      WHEN 'expense_attachment' THEN app.can_finance_operation('finance.expenses')
      ELSE app.role() <> 'accountant'
    END
  )
  WITH CHECK (
    (app.role() <> 'accountant' OR branch_id = ANY (app.branch_ids()))
    AND CASE purpose
      WHEN 'payment_receipt' THEN app.can_finance_operation('finance.receipts')
        AND app.can_finance_operation('finance.collect')
      WHEN 'expense_attachment' THEN app.can_finance_operation('finance.expenses')
      ELSE app.role() <> 'accountant'
    END
  );

-- A visible reference grants only the purpose appropriate to that reference.
-- In particular, branch-level access to students/enrollment is not photo or
-- birth-certificate authority for an accountant.
DROP POLICY files_referenced_read ON files;
CREATE POLICY files_referenced_read ON files FOR SELECT
  USING (
    app.role() IN ('branch_manager', 'accountant', 'teacher', 'parent')
    AND (
      (purpose = 'student_photo' AND app.role() <> 'accountant'
        AND EXISTS (SELECT 1 FROM students s WHERE s.photo_file_id = files.id))
      OR (purpose = 'lms_lesson' AND app.role() <> 'accountant'
        AND EXISTS (SELECT 1 FROM lms_lessons l WHERE l.pdf_file_id = files.id))
      OR (purpose = 'lms_textbook' AND app.role() <> 'accountant'
        AND EXISTS (SELECT 1 FROM lms_textbooks t WHERE t.file_id = files.id))
      OR (purpose = 'birth_certificate' AND app.role() = 'branch_manager'
        AND EXISTS (SELECT 1 FROM student_enrollment e
          WHERE e.birth_certificate_file_id = files.id))
      OR (purpose = 'payment_receipt' AND app.can_finance_operation('finance.receipts')
        AND EXISTS (SELECT 1 FROM student_enrollment e
          WHERE e.payment_receipt_file_id = files.id))
      OR (purpose = 'expense_attachment' AND app.can_finance_operation('finance.expenses')
        AND EXISTS (SELECT 1 FROM expenses x WHERE x.attachment_file_id = files.id))
    )
  );
