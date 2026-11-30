-- Durable dispatch intent lives with the upload, committed before contacting Redis.
-- Rollback (dev/test only): ALTER TABLE files DROP COLUMN scan_dispatch_pending;
ALTER TABLE files ADD COLUMN scan_dispatch_pending boolean NOT NULL DEFAULT false;
CREATE INDEX files_dispatch_pending_idx ON files (organization_id, created_at, id)
 WHERE scan_dispatch_pending AND scan_status = 'pending' AND deleted_at IS NULL;
