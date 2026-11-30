import { randomUUID } from 'node:crypto'
import {
  createDatabase,
  provisionOrganization,
  requireTestTargets,
  withTenant,
  type Database,
} from '@fk/db'
import { systemContext } from '@fk/files'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { dispatchPendingScans } from '../src/file-dispatch'

let db: Database
let orgId: string
let fileId: string
beforeAll(async () => {
  const target = requireTestTargets(process.env)
  db = createDatabase({
    connectionString: target.database,
    applicationName: 'fk-file-dispatch-test',
  })
  orgId = (
    await provisionOrganization(target.migration, {
      name: 'Dispatch fixture',
      slug: `dispatch-${randomUUID()}`,
    })
  ).organizationId
  await withTenant(db, systemContext(orgId), async (tx) => {
    const branch = (
      await tx.query<{ id: string }>(
        "INSERT INTO branches (organization_id,name) VALUES ($1,'Dispatch branch') RETURNING id",
        [orgId],
      )
    ).rows[0]!.id
    fileId = (
      await tx.query<{ id: string }>(
        `INSERT INTO files (organization_id,branch_id,purpose,storage_key,mime,size_bytes,sha256,scan_dispatch_pending) VALUES ($1,$2,'student_photo',$3,'image/png',100,$4,true) RETURNING id`,
        [orgId, branch, randomUUID().replaceAll('-', ''), 'a'.repeat(64)],
      )
    ).rows[0]!.id
  })
})
afterAll(async () => {
  await db.close()
})
it('Redis failure preserves dispatch intent; recovery dispatches it once and leaves no silent pending job', async () => {
  const enqueue = vi
    .fn()
    .mockRejectedValueOnce(new Error('Synthetic Redis failure'))
    .mockResolvedValue(undefined)
  const options = { db, orgIds: [orgId], enqueue }
  await expect(dispatchPendingScans(options)).rejects.toThrow(/Synthetic/)
  expect(await dispatchPendingScans(options)).toBe(1)
  expect(enqueue).toHaveBeenLastCalledWith({ orgId, fileId })
  expect(await dispatchPendingScans(options)).toBe(0)
  expect(enqueue).toHaveBeenCalledTimes(2)
})
