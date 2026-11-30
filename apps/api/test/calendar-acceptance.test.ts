import { withTenant } from '@fk/db'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

/**
 * Explicit instants freeze the real database calendar function. API agreement
 * below uses the real PostgreSQL clock: faking JavaScript Date would not freeze
 * invoice_balances/SQL_TODAY. Full frozen-clock API acceptance remains separate.
 * Cairo transition vectors follow https://data.iana.org/time-zones/tzdb/africa.
 */
let app: ReturnType<typeof buildApp>
const organizations: Record<string, { fixture: Fixture; admin: Actor }> = {}

beforeAll(async () => {
  app = buildApp()
  for (const timezone of ['Africa/Cairo', 'Pacific/Kiritimati']) {
    const fixture = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
    await withTenant(app.db, adminCtx(fixture.org), (tx) =>
      tx.query('UPDATE organizations SET timezone=$1 WHERE id=$2', [timezone, fixture.org]),
    )
    organizations[timezone] = { fixture, admin: await actor(app, fixture.id.admin!) }
  }
})

afterAll(async () => {
  await app.close()
})

describe('frozen organization calendar boundaries', () => {
  const cases = [
    ['winter midnight before', '2026-01-15T21:59:59.999Z', '2026-01-15'],
    ['winter midnight after', '2026-01-15T22:00:00.000Z', '2026-01-16'],
    ['summer midnight before', '2026-07-15T20:59:59.999Z', '2026-07-15'],
    ['summer midnight after', '2026-07-15T21:00:00.000Z', '2026-07-16'],
    ['spring DST jump before', '2026-04-23T21:59:59.999Z', '2026-04-23'],
    ['spring DST jump after', '2026-04-23T22:00:00.000Z', '2026-04-24'],
    ['autumn repeated hour before', '2026-10-29T20:59:59.999Z', '2026-10-29'],
    ['autumn repeated hour after', '2026-10-29T21:00:00.000Z', '2026-10-29'],
    ['autumn midnight before', '2026-10-29T21:59:59.999Z', '2026-10-29'],
    ['autumn midnight after', '2026-10-29T22:00:00.000Z', '2026-10-30'],
  ] as const

  it.each(cases)(
    '%s has the Cairo business date independently of session timezone',
    async (_label, instant, expected) => {
      const { fixture } = organizations['Africa/Cairo']!
      for (const sessionTimezone of ['UTC', 'America/Los_Angeles', 'Asia/Tokyo']) {
        const result = await withTenant(app.db, adminCtx(fixture.org), async (tx) => {
          await tx.query("SELECT set_config('TimeZone',$1,true)", [sessionTimezone])
          return (
            await tx.query<{ day: string }>(
              'SELECT app.organization_today($1::timestamptz) AS day',
              [instant],
            )
          ).rows[0]!
        })
        expect(result.day, `${instant} with session ${sessionTimezone}`).toBe(expected)
      }
    },
  )

  it('the same frozen instant resolves separately for two organizations on one database', async () => {
    const instant = '2026-10-07T10:30:00.000Z'
    const days: Record<string, string> = {}
    for (const timezone of ['Africa/Cairo', 'Pacific/Kiritimati']) {
      const { fixture } = organizations[timezone]!
      days[timezone] = await withTenant(app.db, adminCtx(fixture.org), async (tx) => {
        await tx.query("SET LOCAL TIME ZONE 'America/Los_Angeles'")
        return (
          await tx.query<{ day: string }>('SELECT app.organization_today($1::timestamptz) AS day', [
            instant,
          ])
        ).rows[0]!.day
      })
    }
    expect(days).toEqual({ 'Africa/Cairo': '2026-10-07', 'Pacific/Kiritimati': '2026-10-08' })
  })
})

describe('real-clock financial API agreement under organization calendars', () => {
  it.each(['Africa/Cairo', 'Pacific/Kiritimati'])(
    '%s agrees across overdue invoices, dashboard and aging buckets',
    async (timezone) => {
      const { fixture, admin } = organizations[timezone]!
      const seeded = await withTenant(app.db, adminCtx(fixture.org), async (tx) => {
        const day = (await tx.query<{ day: string }>('SELECT app.organization_today() AS day'))
          .rows[0]!.day
        const student = (
          await tx.query<{ id: string }>(
            `INSERT INTO students (organization_id,branch_id,name,dob)
           VALUES ($1,$2,'Calendar acceptance','2022-01-01') RETURNING id`,
            [fixture.org, fixture.id.a1],
          )
        ).rows[0]!.id
        // Distinct amounts make every inclusive aging boundary observable.
        const dueDays = [-91, -90, -61, -60, -31, -30, -1, 0, 1]
        const overdueIds: string[] = []
        const openIds: string[] = []
        for (const [index, days] of dueDays.entries()) {
          const id = (
            await tx.query<{ id: string }>(
              `INSERT INTO invoices (organization_id,branch_id,student_id,fee_type,amount_minor,issued_on,due_on,source)
             VALUES ($1,$2,$3,'tuition',$4,$5::date-365,$5::date+$6::int,'manual') RETURNING id`,
              [fixture.org, fixture.id.a1, student, (index + 1) * 1000, day, days],
            )
          ).rows[0]!.id
          if (days < 0) overdueIds.push(id)
          else openIds.push(id)
        }
        const settled = (
          await tx.query<{ id: string }>(
            `INSERT INTO invoices (organization_id,branch_id,student_id,fee_type,amount_minor,issued_on,due_on,source)
           VALUES ($1,$2,$3,'tuition',12000,$4::date-365,$4::date-1,'manual') RETURNING id`,
            [fixture.org, fixture.id.a1, student, day],
          )
        ).rows[0]!.id
        const payment = (
          await tx.query<{ id: string }>(
            `INSERT INTO payments (organization_id,branch_id,student_id,income_type,amount_minor)
           VALUES ($1,$2,$3,'tuition',12000) RETURNING id`,
            [fixture.org, fixture.id.a1, student],
          )
        ).rows[0]!.id
        await tx.query(
          `INSERT INTO payment_allocations (organization_id,payment_id,invoice_id,amount_minor)
         VALUES ($1,$2,$3,12000)`,
          [fixture.org, payment, settled],
        )
        return { day, student, settled, overdueIds, openIds }
      })

      const dashboard = await admin.get('/dashboard/overview')
      const list = await admin.get(`/finance/invoices?studentId=${seeded.student}&limit=100`)
      const overdue = await admin.get(
        `/finance/invoices?studentId=${seeded.student}&status=overdue&limit=100`,
      )
      const report = await admin.get(`/reports/finance?from=${seeded.day}&to=${seeded.day}`)
      for (const response of [dashboard, list, overdue, report])
        expect(response.status, JSON.stringify(response.body)).toBe(200)

      expect(dashboard.body.date).toBe(seeded.day)
      expect(dashboard.body.kpis).toMatchObject({ overdueInvoices: 7, outstandingMinor: 45000 })
      expect(dashboard.body.finance).toMatchObject({ overdue: 28000, outstanding: 45000 })
      expect(
        dashboard.body.alerts.find((alert: { code: string }) => alert.code === 'overdue_invoices'),
      ).toMatchObject({ count: 7 })
      expect(list.body.items).toHaveLength(10)
      expect(
        list.body.items.find((invoice: { id: string }) => invoice.id === seeded.settled),
      ).toMatchObject({ status: 'paid', outstandingMinor: 0 })
      for (const id of seeded.openIds)
        expect(list.body.items.find((invoice: { id: string }) => invoice.id === id)).toMatchObject({
          status: 'open',
        })
      expect(new Set(overdue.body.items.map((invoice: { id: string }) => invoice.id))).toEqual(
        new Set(seeded.overdueIds),
      )
      expect(report.body.summary).toMatchObject({ overdue: 28000, outstanding: 45000 })
      expect(report.body.aging).toEqual({
        notDueMinor: 17000,
        days1to30Minor: 13000,
        days31to60Minor: 9000,
        days61to90Minor: 5000,
        over90Minor: 1000,
      })
      const foreignTimezone = timezone === 'Africa/Cairo' ? 'Pacific/Kiritimati' : 'Africa/Cairo'
      const foreign = await organizations[foreignTimezone]!.admin.get(
        `/finance/invoices?studentId=${seeded.student}&limit=100`,
      )
      expect(foreign.status).toBe(200)
      expect(foreign.body.items).toEqual([])
    },
  )

  it.each(['Africa/Cairo', 'Pacific/Kiritimati'])(
    '%s defaults expense days locally and retains an explicitly recorded historical day',
    async (timezone) => {
      const { fixture, admin } = organizations[timezone]!
      const readDay = () =>
        withTenant(
          app.db,
          adminCtx(fixture.org),
          async (tx) =>
            (await tx.query<{ day: string }>('SELECT app.organization_today() AS day')).rows[0]!
              .day,
        )
      const before = await readDay()
      const created = await admin.post('/finance/expenses', {
        branchId: fixture.id.a1,
        category: 'supplies',
        amountMinor: 321,
        description: 'Calendar default acceptance',
      })
      expect(created.status, JSON.stringify(created.body)).toBe(201)
      const direct = await withTenant(app.db, adminCtx(fixture.org), async (tx) => {
        await tx.query("SET LOCAL TIME ZONE 'America/Los_Angeles'")
        return (
          await tx.query<{ spentOn: string }>(
            `INSERT INTO expenses (organization_id,branch_id,category,amount_minor)
           VALUES ($1,$2,'other',123) RETURNING spent_on AS "spentOn"`,
            [fixture.org, fixture.id.a1],
          )
        ).rows[0]!
      })
      const after = await readDay()
      // If the test itself straddles midnight, either transaction's business day is valid.
      expect([before, after]).toContain(created.body.spentOn)
      expect([before, after]).toContain(direct.spentOn)
      const recorded = await admin.post('/finance/expenses', {
        branchId: fixture.id.a1,
        category: 'other',
        amountMinor: 456,
        spentOn: '2020-01-02',
        description: 'Recorded historical day acceptance',
      })
      expect(recorded.status, JSON.stringify(recorded.body)).toBe(201)
      expect(recorded.body.spentOn).toBe('2020-01-02')
      const historical = await admin.get('/finance/expenses?from=2020-01-02&to=2020-01-02')
      expect(historical.status).toBe(200)
      expect(historical.body.items).toEqual([
        expect.objectContaining({ id: recorded.body.id, spentOn: '2020-01-02' }),
      ])
    },
  )
})
