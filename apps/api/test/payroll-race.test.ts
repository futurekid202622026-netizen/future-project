import { withTenant } from '@fk/db'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fx: Fixture
let admin: Actor
beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  admin = await actor(app, fx.id.admin!)
})
afterAll(async () => {
  await app.close()
})

it('concurrent salary reversals cannot consume another instalment of the same salary', async () => {
  const record = await withTenant(
    app.db,
    adminCtx(fx.org),
    async (tx) =>
      (
        await tx.query<{ id: string }>(
          "INSERT INTO payroll_records (organization_id,branch_id,user_id,month,base_salary_minor,status,finalized_at) VALUES ($1,$2,$3,'2020-01-01',300000,'finalized',now()) RETURNING id",
          [fx.org, fx.id.a1, fx.id.t1],
        )
      ).rows[0]!.id,
  )
  const first = await admin.post(`/payroll/${record}/payouts`, { amountMinor: 100_000 })
  expect(first.status).toBe(201)
  const original = first.body.payouts[0].id
  expect((await admin.post(`/payroll/${record}/payouts`, { amountMinor: 100_000 })).status).toBe(
    201,
  )
  const replies = await Promise.all(
    [1, 2].map(() =>
      admin.post(`/payroll/${record}/payouts/${original}/reverse`, {
        amountMinor: 75_000,
        reason: 'Duplicate instalment',
      }),
    ),
  )
  expect(replies.filter((r) => r.status === 201)).toHaveLength(1)
  expect(replies.filter((r) => r.status === 409 || r.status === 422)).toHaveLength(1)
  const detail = await admin.get(`/payroll/${record}`)
  expect(detail.body.paidMinor).toBe(125_000)
  expect(
    detail.body.payouts.filter(
      (r: { reversesPayoutId: string | null }) => r.reversesPayoutId === original,
    ),
  ).toHaveLength(1)
})
