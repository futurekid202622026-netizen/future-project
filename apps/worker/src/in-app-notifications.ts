import { withTenant, type Database } from '@fk/db'

/** Postgres is the durable outbox for the in-app channel; no external messages. */
export async function dispatchInAppNotifications(options: {
  db: Database
  orgIds: readonly string[]
  stopping?: () => boolean
}): Promise<number> {
  let count = 0
  for (const orgId of new Set(options.orgIds)) {
    if (options.stopping?.()) break
    count += await withTenant(
      options.db,
      { orgId, userId: null, role: 'super_admin', branchIds: [], classIds: [], studentIds: [] },
      async (tx) =>
        (
          await tx.query<{ processed: number }>(
            'SELECT app.dispatch_notification_events(50) AS processed',
          )
        ).rows[0]!.processed,
    )
  }
  return count
}
