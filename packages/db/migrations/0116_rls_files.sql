-- 0116 — files (metadata). Visibility follows the rows that reference a file, so a
-- parent sees their child's photo but not a receipt, a teacher sees lesson files
-- of their classes, an accountant sees receipts and expense attachments, and ID
-- cards stay with admin/manager. The uploader always sees their own upload (until
-- it is attached to something). Signed URLs are only issued for files visible here.
--
-- Rollback (dev/test only): DROP POLICY ... ON files; ALTER TABLE files DISABLE ROW LEVEL SECURITY;

SELECT app.enable_rls('files');

CREATE POLICY files_admin ON files FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

CREATE POLICY files_manager ON files FOR ALL
  USING (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids()))
  WITH CHECK (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids()));

-- Staff upload into their own branches.
CREATE POLICY files_staff_upload ON files FOR INSERT
  WITH CHECK (app.role() IN ('accountant', 'teacher') AND branch_id = ANY (app.branch_ids()));

CREATE POLICY files_uploader_read ON files FOR SELECT
  USING (created_by = app.user_id());

CREATE POLICY files_referenced_read ON files FOR SELECT
  USING (
    app.role() IN ('branch_manager', 'accountant', 'teacher', 'parent')
    AND (
      EXISTS (SELECT 1 FROM students s WHERE s.photo_file_id = files.id)
      OR EXISTS (SELECT 1 FROM lms_lessons l WHERE l.pdf_file_id = files.id)
      OR EXISTS (SELECT 1 FROM lms_textbooks t WHERE t.file_id = files.id)
      OR EXISTS (SELECT 1 FROM student_enrollment e
                 WHERE e.birth_certificate_file_id = files.id OR e.payment_receipt_file_id = files.id)
      OR EXISTS (SELECT 1 FROM expenses x WHERE x.attachment_file_id = files.id)
    )
  );
