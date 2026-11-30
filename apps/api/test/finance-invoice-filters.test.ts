import { withTenant } from '@fk/db'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fx: Fixture
let other: Fixture
let admin: Actor
let cashier: Actor
let manager2: Actor
let teacher: Actor
let foreignAdmin: Actor

const zeroSummary = {
  invoiceCount: 0,
  billedMinor: 0,
  paidMinor: 0,
  outstandingMinor: 0,
  overdueMinor: 0,
}

beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  other = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  admin = await actor(app, fx.id.admin!)
  cashier = await actor(app, fx.id.acc1!)
  manager2 = await actor(app, fx.id.m2!)
  teacher = await actor(app, fx.id.t1!)
  foreignAdmin = await actor(app, other.id.admin!)
})

afterAll(async () => {
  await app.close()
})

async function child(name: string, branchId = fx.id.a1!, fixture = fx) {
  return (
    await withTenant(app.db, adminCtx(fixture.org), (tx) =>
      tx.query<{ id: string }>(
        `INSERT INTO students (organization_id, branch_id, name, dob, gender, address)
         VALUES ($1, $2, $3, '2022-01-01', 'girl', 'Private student address') RETURNING id`,
        [fixture.org, branchId, name],
      ),
    )
  ).rows[0]!.id
}

async function invoice(
  studentId: string,
  amountMinor = 1000,
  dueOn = '2099-01-01',
  description = 'Invoice filter fixture',
  caller = admin,
) {
  const result = await caller.post('/finance/invoices', {
    studentId,
    feeType: 'tuition',
    amountMinor,
    dueOn,
    description,
  })
  expect(result.status, JSON.stringify(result.body)).toBe(201)
  return result.body.id as string
}

const path = (query: Record<string, string>) => `/finance/invoices?${new URLSearchParams(query)}`

describe('invoice search and filtered summaries', () => {
  it('normalizes Arabic names and finds financial codes while keeping totals independent of the cursor', async () => {
    const student = await child('إيمان عبد الهادي')
    await invoice(student, 1000, '2099-01-01')
    await invoice(student, 2000, '2099-01-02')
    const query = { q: 'إِيـمَان عبد', includeSummary: 'true', limit: '1' }
    const first = await cashier.get(path(query))
    expect(first.status, JSON.stringify(first.body)).toBe(200)
    expect(first.body.items).toHaveLength(1)
    expect(first.body.summary).toEqual({
      ...zeroSummary,
      invoiceCount: 2,
      billedMinor: 3000,
      outstandingMinor: 3000,
    })
    expect(first.body.nextCursor).toEqual(expect.any(String))
    const second = await cashier.get(path({ ...query, cursor: first.body.nextCursor }))
    expect(second.status).toBe(200)
    expect(second.body.summary).toEqual(first.body.summary)
    expect(second.body.items).toHaveLength(1)
    expect(second.body.items[0].id).not.toBe(first.body.items[0].id)
    expect(second.body.nextCursor).toBeNull()
    const code = `st-${student.replaceAll('-', '').slice(-12)}`
    const byCode = await cashier.get(path({ q: code, includeSummary: 'true' }))
    expect(byCode.body.items.map((row: { studentId: string }) => row.studentId)).toEqual([
      student,
      student,
    ])
    expect(byCode.body.summary).toEqual(first.body.summary)
    expect(byCode.headers['cache-control']).toBe('private, no-store')
    expect(JSON.stringify(byCode.body)).not.toContain('Private student address')
    for (const key of ['dob', 'address', 'guardians', 'health', 'nameNormalized', 'code']) {
      expect(byCode.body.items[0]).not.toHaveProperty(key)
    }
  })

  it('normalizes invoice descriptions and treats punctuation and SQL-like text as literal searches', async () => {
    const student = await child('Description search child')
    const id = await invoice(student, 1000, '2099-01-01', 'رسوم الكتب ٢٠٢٦ %_')
    for (const q of ['رُسـوم الكُتُب 2026', '%_']) {
      const found = await cashier.get(path({ q, includeSummary: 'true' }))
      expect(found.status).toBe(200)
      expect(found.body.items.map((row: { id: string }) => row.id)).toEqual([id])
      expect(found.body.summary.invoiceCount).toBe(1)
    }
    const literal = await cashier.get(path({ q: "' OR true --", includeSummary: 'true' }))
    expect(literal.status).toBe(200)
    expect(literal.body).toEqual({ items: [], nextCursor: null, summary: zeroSummary })
  })

  it('summarizes net billed invoices and signed allocations rather than total receipts or credits', async () => {
    const student = await child('Summary accounting child')
    const overdue = await invoice(student, 2000, '2000-01-01')
    await invoice(student, 1000, '2099-01-01')
    const payment = await admin.post('/finance/payments', {
      studentId: student,
      incomeType: 'tuition',
      amountMinor: 1800,
      allocations: [{ invoiceId: overdue, amountMinor: 1000 }],
    })
    expect(payment.status).toBe(201)
    expect(payment.body.allocatedMinor).toBe(1000)
    expect(
      (
        await admin.post(`/finance/invoices/${overdue}/credit-notes`, {
          amountMinor: 500,
          reason: 'Approved sibling discount',
        })
      ).status,
    ).toBe(201)
    expect(
      (
        await admin.post(`/finance/payments/${payment.body.id}/reverse`, {
          amountMinor: 400,
          reason: 'Wrong collection amount',
        })
      ).status,
    ).toBe(201)
    const result = await cashier.get(path({ studentId: student, includeSummary: 'true' }))
    expect(result.status, JSON.stringify(result.body)).toBe(200)
    expect(result.body.summary).toEqual({
      invoiceCount: 2,
      billedMinor: 2500,
      paidMinor: 600,
      outstandingMinor: 1900,
      overdueMinor: 900,
    })
    const overdueOnly = await cashier.get(
      path({ studentId: student, includeSummary: 'true', status: 'overdue' }),
    )
    expect(overdueOnly.body.summary).toEqual({
      invoiceCount: 1,
      billedMinor: 1500,
      paidMinor: 600,
      outstandingMinor: 900,
      overdueMinor: 900,
    })
    const legacy = await cashier.get(path({ studentId: student }))
    expect(legacy.body).toEqual({ items: result.body.items, nextCursor: null })
    expect((await cashier.get(path({ studentId: student, includeSummary: 'false' }))).body).toEqual(
      legacy.body,
    )
  })

  it('applies inclusive due-date, status and search filters to both the rows and the totals', async () => {
    const student = await child('Inclusive dates child')
    await invoice(student, 1000, '2030-01-01')
    const middle = await invoice(student, 2000, '2030-01-02')
    await invoice(student, 3000, '2030-01-03')
    const query = {
      studentId: student,
      from: '2030-01-02',
      to: '2030-01-02',
      status: 'open',
      q: 'Inclusive dates',
      includeSummary: 'true',
    }
    const result = await cashier.get(path(query))
    expect(result.status).toBe(200)
    expect(result.body.items.map((row: { id: string }) => row.id)).toEqual([middle])
    expect(result.body.summary).toEqual({
      ...zeroSummary,
      invoiceCount: 1,
      billedMinor: 2000,
      outstandingMinor: 2000,
    })
    expect((await cashier.get(path({ ...query, status: 'paid' }))).body).toEqual({
      items: [],
      nextCursor: null,
      summary: zeroSummary,
    })
  })

  it('scopes every matched row and summary to the authenticated branch and tenant', async () => {
    const own = await child('Scope matched child')
    const outside = await child('Scope matched child', fx.id.a2!)
    const foreign = await child('Scope matched child', other.id.a1!, other)
    await invoice(own, 1000)
    await invoice(outside, 5000)
    await invoice(foreign, 9000, '2099-01-01', 'Invoice filter fixture', foreignAdmin)
    const query = { q: 'Scope matched child', includeSummary: 'true' }
    for (const [caller, studentId, billedMinor] of [
      [cashier, own, 1000],
      [manager2, outside, 5000],
      [foreignAdmin, foreign, 9000],
    ] as const) {
      const result = await caller.get(path(query))
      expect(result.status).toBe(200)
      expect(result.body.items.map((row: { studentId: string }) => row.studentId)).toEqual([
        studentId,
      ])
      expect(result.body.summary).toEqual({
        ...zeroSummary,
        invoiceCount: 1,
        billedMinor,
        outstandingMinor: billedMinor,
      })
    }
    expect((await cashier.get(path({ ...query, branchId: fx.id.a2! }))).body).toEqual({
      items: [],
      nextCursor: null,
      summary: zeroSummary,
    })
    expect((await foreignAdmin.get(path({ ...query, studentId: own }))).body).toEqual({
      items: [],
      nextCursor: null,
      summary: zeroSummary,
    })
    expect((await teacher.get(path(query))).status).toBe(403)
  })

  it('rejects malformed search flags and reversed ranges before querying', async () => {
    const invalidQueries: Record<string, string>[] = [
      { q: 'a'.repeat(101) },
      { includeSummary: 'yes' },
      { from: '2030-01-02', to: '2030-01-01' },
      { cursor: 'not-a-cursor', includeSummary: 'true' },
    ]
    for (const query of invalidQueries) {
      expect((await cashier.get(path(query))).status).toBe(400)
    }
  })

  it('allows a finance-only custom role to read scoped totals without exposing child profiles, then applies revocation immediately', async () => {
    const student = await child('Custom summary child')
    const outside = await child('Custom summary child', fx.id.a2!)
    await invoice(student, 1500)
    await invoice(outside, 9000)
    const definition = await admin.post('/roles', {
      name: `Invoice summary reader ${randomUUID()}`,
      description: null,
      permissions: ['dashboard', 'finance', 'finance.read'],
      scopeMode: 'branches',
      requireMfa: false,
      status: 'active',
    })
    expect(definition.status, JSON.stringify(definition.body)).toBe(201)
    const user = await admin.post('/users', {
      name: 'Invoice summary reader',
      email: `summary-${randomUUID()}@fk.test`,
      role: 'custom_staff',
      customRoleId: definition.body.id,
      branchIds: [fx.id.a1],
      classIds: [],
    })
    expect(user.status, JSON.stringify(user.body)).toBe(201)
    const reader = await actor(app, user.body.id)
    const query = { q: 'Custom summary child', includeSummary: 'true' }
    const result = await reader.get(path(query))
    expect(result.status).toBe(200)
    expect(result.body.items.map((row: { studentId: string }) => row.studentId)).toEqual([student])
    expect(result.body.summary).toEqual({
      ...zeroSummary,
      invoiceCount: 1,
      billedMinor: 1500,
      outstandingMinor: 1500,
    })
    expect((await reader.get(`/students/${student}`)).status).toBe(403)
    expect((await reader.get(`/students/${student}/health`)).status).toBe(403)
    const revoked = await admin.patch(`/roles/${definition.body.id}`, {
      name: definition.body.name,
      description: definition.body.description,
      scopeMode: definition.body.scopeMode,
      requireMfa: definition.body.requireMfa,
      status: definition.body.status,
      expectedRevision: definition.body.revision,
      permissions: ['dashboard'],
    })
    expect(revoked.status, JSON.stringify(revoked.body)).toBe(200)
    expect((await reader.get(path(query))).status).toBe(403)
  })
})
