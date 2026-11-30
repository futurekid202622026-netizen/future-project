import { withTenant, type Database } from '@fk/db'
import { systemContext, type FileScanJob } from '@fk/files'

/** Replay durable upload intents for an explicit operator-configured organization scope. */
export async function dispatchPendingScans(options: {
  db: Database
  orgIds: readonly string[]
  enqueue: (job: FileScanJob) => Promise<void>
  stopping?: () => boolean
}): Promise<number> {
  let dispatched = 0
  for (const orgId of options.orgIds) {
    if (options.stopping?.()) break
    const pending = await withTenant(
      options.db,
      systemContext(orgId),
      async (tx) =>
        (
          await tx.query<{ id: string }>(
            `SELECT id FROM files WHERE scan_dispatch_pending AND scan_status = 'pending' AND deleted_at IS NULL ORDER BY created_at,id LIMIT 50`,
          )
        ).rows,
    )
    for (const file of pending) {
      if (options.stopping?.()) break
      await options.enqueue({ orgId, fileId: file.id })
      await withTenant(options.db, systemContext(orgId), (tx) =>
        tx.query('UPDATE files SET scan_dispatch_pending = false WHERE id = $1', [file.id]),
      )
      dispatched += 1
    }
  }
  return dispatched
}
