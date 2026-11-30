import { withTenant, type Database, type TenantContext } from '@fk/db'
import { createHash } from 'node:crypto'
import type { Logger } from 'pino'
import { inspectFile, type AllowedMime, type Antivirus } from './inspect'
import { objectLocation, type ObjectStorage } from './storage'

export type FileScanJob = { orgId: string; fileId: string }

export type FileProcessingDeps = {
  db: Database
  storage: ObjectStorage
  logger: Logger
  antivirus?: Antivirus
}

/**
 * Background workers act for the system, not for a person: an organization-wide
 * context built only from the job's organization id, which the API wrote after it
 * authorized the upload. A job can therefore only ever touch its own organization.
 */
export function systemContext(orgId: string): TenantContext {
  return { orgId, userId: null, role: 'super_admin', branchIds: [], classIds: [], studentIds: [] }
}

type Row = { storage_key: string; mime: AllowedMime; scan_status: string }

export type ScanOutcome = 'clean' | 'infected' | 'rejected' | 'skipped'

/** Inspects one uploaded file and records the verdict. Infrastructure errors are thrown so the job is retried. */
export async function processFileScan(
  deps: FileProcessingDeps,
  job: FileScanJob,
): Promise<ScanOutcome> {
  const ctx = systemContext(job.orgId)
  const file = await withTenant(
    deps.db,
    ctx,
    async (tx) =>
      (
        await tx.query<Row>(
          'SELECT storage_key, mime, scan_status FROM files WHERE id = $1 AND deleted_at IS NULL',
          [job.fileId],
        )
      ).rows[0],
  )
  if (!file || file.scan_status !== 'pending') return 'skipped'

  const location = objectLocation(job.orgId, file.storage_key)
  const original = await deps.storage.get(location)
  const verdict = await inspectFile({ body: original, mime: file.mime, antivirus: deps.antivirus })

  if (verdict.status === 'clean') {
    if (verdict.changed) await deps.storage.put(location, verdict.body, file.mime)
    await withTenant(deps.db, ctx, (tx) =>
      tx.query(
        `UPDATE files SET scan_status = 'clean', scan_dispatch_pending = false, size_bytes = $2, sha256 = $3 WHERE id = $1`,
        [job.fileId, verdict.body.length, createHash('sha256').update(verdict.body).digest('hex')],
      ),
    )
    return 'clean'
  }

  deps.logger.warn({ fileId: job.fileId, orgId: job.orgId, reason: verdict.reason }, 'file refused')
  await deps.storage.remove(location)
  await withTenant(deps.db, ctx, (tx) =>
    tx.query('UPDATE files SET scan_status = $2, scan_dispatch_pending = false WHERE id = $1', [
      job.fileId,
      verdict.status === 'infected' ? 'infected' : 'failed',
    ]),
  )
  return verdict.status
}

/** After the last retry: the file is unusable, say so instead of leaving it "pending" forever. */
export async function markScanFailed(deps: Pick<FileProcessingDeps, 'db'>, job: FileScanJob) {
  await withTenant(deps.db, systemContext(job.orgId), (tx) =>
    tx.query(
      `UPDATE files SET scan_status = 'failed', scan_dispatch_pending = false WHERE id = $1 AND scan_status = 'pending'`,
      [job.fileId],
    ),
  )
}
