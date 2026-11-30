import { randomUUID } from 'node:crypto'
import {
  createDatabase,
  provisionOrganization,
  requireTestTargets,
  withTenant,
  type Database,
} from '@fk/db'
import { systemContext } from '@fk/files'
import { createLogger } from '@fk/node'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { dispatchInAppNotifications } from '../src/in-app-notifications'
import { startWorkers } from '../src/worker'

let db: Database, org: string, other: string, adminId: string
beforeAll(async () => {
  const target = requireTestTargets(process.env)
  db = createDatabase({
    connectionString: target.database,
    max: 4,
    applicationName: 'notification-worker-test',
  })
  org = (
    await provisionOrganization(target.migration, {
      name: 'Inbox worker fixture',
      slug: 'inbox-' + randomUUID(),
    })
  ).organizationId
  other = (
    await provisionOrganization(target.migration, {
      name: 'Other inbox fixture',
      slug: 'inbox-' + randomUUID(),
    })
  ).organizationId
  adminId = await withTenant(
    db,
    systemContext(org),
    async (tx) =>
      (
        await tx.query<{ id: string }>(
          "INSERT INTO users(organization_id,role,name,email) VALUES($1,'super_admin','Inbox admin',$2) RETURNING id",
          [org, randomUUID() + '@example.test'],
        )
      ).rows[0]!.id,
  )
})
afterAll(async () => db.close())
const capture = (orgId = org) =>
  withTenant(db, systemContext(orgId), (tx) =>
    tx.query(
      "INSERT INTO site_enquiries(organization_id,kind,locale,name,email,message) VALUES($1,'contact','ar','Request','worker@example.test','Not copied to events')",
      [orgId],
    ),
  )
const inbox = () =>
  withTenant(
    db,
    { ...systemContext(org), userId: adminId },
    async (tx) =>
      (await tx.query<{ data: { items: unknown[] } }>('SELECT app.notification_inbox() AS data'))
        .rows[0]!.data.items,
  )

it('reconciles committed durable events once even with duplicate org scopes and retries', async () => {
  await capture()
  expect(await dispatchInAppNotifications({ db, orgIds: [org, org] })).toBe(1)
  expect(await dispatchInAppNotifications({ db, orgIds: [org] })).toBe(0)
  expect(await inbox()).toHaveLength(1)
})
it('does not discover or dispatch organizations outside its explicit configuration', async () => {
  await capture(other)
  expect(await dispatchInAppNotifications({ db, orgIds: [org] })).toBe(0)
  expect(await dispatchInAppNotifications({ db, orgIds: [other] })).toBe(1)
})
it('stops before dispatch and leaves the durable event available for a subsequent run', async () => {
  await capture()
  expect(await dispatchInAppNotifications({ db, orgIds: [org], stopping: () => true })).toBe(0)
  expect(await dispatchInAppNotifications({ db, orgIds: [org] })).toBe(1)
  expect(await inbox()).toHaveLength(2)
})
it('runs the actual worker reconciliation lifecycle and awaits its dispatch before shutdown', async () => {
  await capture()
  const runtime = startWorkers({
    redisUrl: process.env.REDIS_URL!,
    concurrency: 1,
    logger: createLogger('silent', 'notification-lifecycle-test'),
    prefix: 'notification-' + randomUUID(),
    inAppNotifications: { db, orgIds: [org] },
  })
  try {
    const deadline = Date.now() + 5000
    while ((await inbox()).length !== 3 && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 50))
    expect(await inbox()).toHaveLength(3)
  } finally {
    await runtime.close()
  }
})
