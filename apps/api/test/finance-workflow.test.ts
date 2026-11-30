import { randomUUID } from 'node:crypto'
import { loadTenantContext, withTenant } from '@fk/db'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import request from 'supertest'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fixture: Fixture
let other: Fixture
let admin: Actor
let manager: Actor
let cashier: Actor
let teacher: Actor
let foreignAdmin: Actor
let counter = 0

beforeAll(async () => {
  app = buildApp()
  fixture = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  other = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  admin = await actor(app, fixture.id.admin!)
  manager = await actor(app, fixture.id.m1!)
  cashier = await actor(app, fixture.id.acc1!)
  teacher = await actor(app, fixture.id.t1!)
  foreignAdmin = await actor(app, other.id.admin!)
})

afterAll(async () => {
  await app.close()
})

async function child(branchId = fixture.id.a1!, name = `Finance child ${++counter}`) {
  return (
    await withTenant(app.db, adminCtx(fixture.org), (tx) =>
      tx.query<{ id: string }>(
        `INSERT INTO students (organization_id,branch_id,name,dob,gender,address)
         VALUES ($1,$2,$3,'2022-01-01','girl','Private home address') RETURNING id`,
        [fixture.org, branchId, name],
      ),
    )
  ).rows[0]!.id
}

async function invoice(studentId: string, amountMinor = 1000, dueOn = '2030-01-01') {
  const result = await admin.post('/finance/invoices', {
    studentId,
    feeType: 'tuition',
    description: 'Finance workflow tuition',
    amountMinor,
    dueOn,
  })
  expect(result.status, JSON.stringify(result.body)).toBe(201)
  return result.body.id as string
}

const collect = (
  invoiceId: string,
  amountMinor: number,
  expectedOutstandingMinor: number,
  key = randomUUID(),
) =>
  cashier
    .post(`/finance/invoices/${invoiceId}/collect`, {
      amountMinor,
      expectedOutstandingMinor,
      method: 'cash',
      reference: '',
      note: 'Finance collection acceptance',
    })
    .set('Idempotency-Key', key)

async function records(studentId: string) {
  // Command results are private to their actor, including for an administrative transaction.
  const loaded = await loadTenantContext(app.db, fixture.id.acc1!)
  if (!loaded) throw new Error('The fixture cashier is unavailable')
  const commands = await withTenant(
    app.db,
    loaded.context,
    async (tx) =>
      (
        await tx.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM financial_operations WHERE operation LIKE 'invoice.collect:%' AND response->>'studentId'=$1",
          [studentId],
        )
      ).rows[0]!.n,
  )
  return withTenant(app.db, adminCtx(fixture.org), async (tx) => ({
    payments: (
      await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM payments WHERE student_id=$1', [
        studentId,
      ])
    ).rows[0]!.n,
    allocations: (
      await tx.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM payment_allocations a
         JOIN payments p ON p.id=a.payment_id WHERE p.student_id=$1`,
        [studentId],
      )
    ).rows[0]!.n,
    audit: (
      await tx.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM audit_logs WHERE action='payment.create' AND after_data->>'studentId'=$1",
        [studentId],
      )
    ).rows[0]!.n,
    commands,
  }))
}

async function setOverrides(userId: string, permissions: Record<string, boolean>) {
  await withTenant(app.db, adminCtx(fixture.org), async (tx) => {
    await tx.query('DELETE FROM user_permission_overrides WHERE user_id=$1', [userId])
    for (const [permission, granted] of Object.entries(permissions)) {
      await tx.query(
        'INSERT INTO user_permission_overrides (organization_id,user_id,permission,granted) VALUES ($1,$2,$3,$4)',
        [fixture.org, userId, permission, granted],
      )
    }
  })
}

describe('invoice collection without a student profile', () => {
  it('collects the selected newer invoice partially without settling the older matching invoice', async () => {
    const student = await child()
    const older = await invoice(student, 1000, '2029-01-01')
    const selected = await invoice(student, 1000, '2030-01-01')
    const result = await collect(selected, 250, 1000)
    expect(result.status, JSON.stringify(result.body)).toBe(201)
    expect(result.headers['cache-control']).toBe('private, no-store')
    expect(result.body).toMatchObject({
      studentId: student,
      amountMinor: 250,
      allocatedMinor: 250,
      invoice: {
        id: selected,
        billedMinor: 1000,
        paidMinor: 250,
        outstandingMinor: 750,
        status: 'open',
      },
    })
    expect(result.body.allocations).toEqual([
      { invoiceId: selected, amountMinor: 250, paymentId: result.body.id },
    ])
    expect((await cashier.get(`/finance/invoices/${older}`)).body.paidMinor).toBe(0)
    const completed = await collect(selected, 750, 750)
    expect(completed.status).toBe(201)
    expect(completed.body.invoice).toMatchObject({
      paidMinor: 1000,
      outstandingMinor: 0,
      status: 'paid',
    })
    const statement = await cashier.get(`/finance/students/${student}/statement`)
    expect(statement.body.totals).toMatchObject({ outstandingMinor: 1000, unallocatedMinor: 0 })
    expect((await cashier.get(`/students/${student}`)).status).toBe(403)
  })

  it('twenty identical concurrent commands return one payment, allocation, audit and stable receipt id', async () => {
    const student = await child()
    const id = await invoice(student)
    const key = randomUUID()
    const responses = await Promise.all(
      Array.from({ length: 20 }, () => collect(id, 400, 1000, key)),
    )
    expect(responses.every((result) => result.status === 201)).toBe(true)
    for (const response of responses) expect(response.body).toEqual(responses[0]!.body)
    expect(new Set(responses.map((response) => response.body.id)).size).toBe(1)
    expect(await records(student)).toEqual({ payments: 1, allocations: 1, audit: 1, commands: 1 })
    expect((await collect(id, 401, 1000, key)).status).toBe(409)
    expect((await collect(id, 400, 1000)).status).toBe(409)
    expect((await cashier.get(`/finance/invoices/${id}`)).body.outstandingMinor).toBe(600)
    const receipt = await cashier.get(`/finance/payments/${responses[0]!.body.id}/receipt`)
    expect(receipt.body.receiptId).toBe(responses[0]!.body.id)
  })

  it('two distinct cashier commands using the same stale reviewed balance cannot over-collect', async () => {
    const student = await child()
    const id = await invoice(student)
    const responses = await Promise.all([collect(id, 700, 1000), collect(id, 700, 1000)])
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409])
    expect((await cashier.get(`/finance/invoices/${id}`)).body.outstandingMinor).toBe(300)
    expect(await records(student)).toEqual({ payments: 1, allocations: 1, audit: 1, commands: 1 })
  })

  it('a racing invoice credit and collection share the balance lock', async () => {
    for (const creditFirst of [false, true]) {
      const student = await child()
      const id = await invoice(student)
      const credit = () =>
        manager.post(`/finance/invoices/${id}/credit-notes`, {
          amountMinor: 1000,
          reason: 'Concurrent full credit',
        })
      const responses = await Promise.all(
        creditFirst ? [credit(), collect(id, 1000, 1000)] : [collect(id, 1000, 1000), credit()],
      )
      expect(responses.map((response) => response.status).sort()).toEqual([201, 409])
      expect((await cashier.get(`/finance/invoices/${id}`)).body.outstandingMinor).toBe(0)
    }
  })

  it('invalid, excessive, unreferenced and unkeyed collections create no financial or audit rows', async () => {
    const student = await child()
    const id = await invoice(student)
    const body = { amountMinor: 500, expectedOutstandingMinor: 1000, method: 'cash' }
    expect((await cashier.post(`/finance/invoices/${id}/collect`, body)).status).toBe(400)
    expect(
      (await cashier.post(`/finance/invoices/${id}/collect`, body).set('Idempotency-Key', 'short'))
        .status,
    ).toBe(400)
    expect((await collect(id, 1001, 1000)).status).toBe(400)
    for (const method of ['transfer', 'card', 'other']) {
      const result = await cashier
        .post(`/finance/invoices/${id}/collect`, { ...body, method })
        .set('Idempotency-Key', randomUUID())
      expect(result.status).toBe(400)
    }
    expect((await collect(id, 500, 999)).status).toBe(409)
    expect(await records(student)).toEqual({ payments: 0, allocations: 0, audit: 0, commands: 0 })
    const recorded = await cashier
      .post(`/finance/invoices/${id}/collect`, {
        ...body,
        method: 'transfer',
        reference: 'TRF-123',
      })
      .set('Idempotency-Key', randomUUID())
    expect(recorded.status).toBe(201)
    expect(recorded.body).toMatchObject({ method: 'transfer', reference: 'TRF-123' })
  })

  it('a settled invoice is rejected without silently converting the amount to a credit balance', async () => {
    const student = await child()
    const id = await invoice(student)
    expect((await collect(id, 1000, 1000)).status).toBe(201)
    expect((await collect(id, 100, 1000)).status).toBe(409)
    expect(await records(student)).toEqual({ payments: 1, allocations: 1, audit: 1, commands: 1 })
  })
})

describe('finance identity, receipts and narrow operation authority', () => {
  it('returns only finance identity, paginates names, searches code/id and never crosses branches', async () => {
    const prefix = `Lookup ${randomUUID()}`
    const ids = [
      await child(fixture.id.a1, `${prefix} B`),
      await child(fixture.id.a1, `${prefix} A`),
    ]
    const outside = await child(fixture.id.a2, `${prefix} Outside`)
    const first = await cashier.get(`/finance/students?q=${encodeURIComponent(prefix)}&limit=1`)
    expect(first.status).toBe(200)
    expect(first.headers['cache-control']).toBe('private, no-store')
    expect(first.body.items).toHaveLength(1)
    expect(Object.keys(first.body.items[0]).sort()).toEqual([
      'branchId',
      'branchName',
      'code',
      'id',
      'name',
    ])
    expect(first.body.items[0]).toMatchObject({
      id: ids[1],
      branchId: fixture.id.a1,
      branchName: 'Branch One',
    })
    const second = await cashier.get(
      `/finance/students?q=${encodeURIComponent(prefix)}&limit=1&cursor=${first.body.nextCursor}`,
    )
    expect(second.body.items.map((row: { id: string }) => row.id)).toEqual([ids[0]])
    expect(second.body.nextCursor).toBeNull()
    for (const q of [first.body.items[0].code, ids[1]]) {
      expect(
        (await cashier.get(`/finance/students?q=${q}`)).body.items.map(
          (row: { id: string }) => row.id,
        ),
      ).toEqual([ids[1]])
    }
    expect((await cashier.get(`/finance/students/${outside}/statement`)).status).toBe(404)
    expect(
      (
        await cashier.get(
          `/finance/students?q=${encodeURIComponent(prefix)}&branchId=${fixture.id.a2}`,
        )
      ).body.items,
    ).toEqual([])
    expect((await cashier.get('/finance/students?cursor=bad')).status).toBe(400)
    expect((await request(app.app).get('/api/finance/students')).status).toBe(401)
    expect((await teacher.get('/finance/students')).status).toBe(403)
    expect((await foreignAdmin.get(`/finance/students?q=${ids[1]}`)).body.items).toEqual([])
    expect((await foreignAdmin.get(`/finance/students/${ids[1]}/statement`)).status).toBe(404)
    const ownInvoice = await invoice(ids[1]!)
    const foreignCollection = await foreignAdmin
      .post(`/finance/invoices/${ownInvoice}/collect`, {
        amountMinor: 1000,
        expectedOutstandingMinor: 1000,
      })
      .set('Idempotency-Key', randomUUID())
    expect(foreignCollection.status).toBe(404)
    expect(await records(ids[1]!)).toEqual({ payments: 0, allocations: 0, audit: 0, commands: 0 })
  })

  it('has a private financial-only receipt with exact allocation, recorder and separate reversal history', async () => {
    const student = await child()
    const id = await invoice(student)
    const payment = await collect(id, 750, 1000)
    const receiptPath = `/finance/payments/${payment.body.id}/receipt`
    const original = await cashier.get(receiptPath)
    expect(original.status).toBe(200)
    expect(original.headers['cache-control']).toBe('private, no-store')
    expect(original.body).toMatchObject({
      receiptId: payment.body.id,
      paymentId: payment.body.id,
      organization: { name: 'Future Kid' },
      branch: { id: fixture.id.a1, name: 'Branch One' },
      student: { id: student },
      amountMinor: 750,
      currency: 'EGP',
      recordedByName: 'User acc1',
      reversedMinor: 0,
      reversesPaymentId: null,
      reversals: [],
      allocations: [{ invoiceId: id, feeType: 'tuition', amountMinor: 750 }],
    })
    expect(Object.keys(original.body.student).sort()).toEqual(['code', 'id', 'name'])
    expect(JSON.stringify(original.body)).not.toContain('Private home address')
    for (const key of [
      'health',
      'dob',
      'guardians',
      'photoFileId',
      'address',
      'files',
      'pickups',
    ]) {
      expect(original.body).not.toHaveProperty(key)
      expect(original.body.student).not.toHaveProperty(key)
    }
    const reversed = await manager.post(`/finance/payments/${payment.body.id}/reverse`, {
      amountMinor: 250,
      reason: 'Wrong collection entry',
    })
    expect(reversed.status).toBe(201)
    const updated = await cashier.get(receiptPath)
    expect(updated.body).toMatchObject({
      amountMinor: 750,
      reversedMinor: 250,
      allocations: original.body.allocations,
    })
    expect(updated.body.reversals).toHaveLength(1)
    expect(updated.body.reversals[0]).toMatchObject({
      amountMinor: -250,
      reason: 'Reversal: Wrong collection entry',
    })
    expect((await foreignAdmin.get(receiptPath)).status).toBe(404)
    expect((await teacher.get(receiptPath)).status).toBe(403)
    const outsideStudent = await child(fixture.id.a2)
    const outsideInvoice = await invoice(outsideStudent)
    const outsidePayment = await admin.post('/finance/payments', {
      studentId: outsideStudent,
      incomeType: 'tuition',
      amountMinor: 1000,
    })
    expect(outsidePayment.status).toBe(201)
    expect((await cashier.get(`/finance/payments/${outsidePayment.body.id}/receipt`)).status).toBe(
      404,
    )
    expect((await collect(outsideInvoice, 1000, 1000)).status).toBe(404)
  })

  it('default accountant may collect but cannot issue, credit or reverse even through legacy routes', async () => {
    const student = await child()
    const id = await invoice(student)
    const payment = await collect(id, 250, 1000)
    expect(payment.status).toBe(201)
    const paths: [string, object][] = [
      [
        '/finance/invoices',
        { studentId: student, feeType: 'books', amountMinor: 100, dueOn: '2030-01-01' },
      ],
      [
        '/finance/invoices/generate',
        { branchId: fixture.id.a1, month: '2031-01-01', dueOn: '2031-01-05' },
      ],
      [`/finance/invoices/${id}/credit-notes`, { amountMinor: 100, reason: 'Unapproved discount' }],
      [`/finance/payments/${payment.body.id}/reverse`, { reason: 'Unapproved cancellation' }],
    ]
    for (const [path, body] of paths) expect((await cashier.post(path, body)).status).toBe(403)
    const expense = await cashier.post('/finance/expenses', {
      branchId: fixture.id.a1,
      category: 'supplies',
      amountMinor: 100,
    })
    expect(expense.status).toBe(201)
    expect(
      (
        await cashier.post(`/finance/expenses/${expense.body.id}/reverse`, {
          reason: 'Unapproved cancellation',
        })
      ).status,
    ).toBe(403)
    expect(await records(student)).toEqual({ payments: 1, allocations: 1, audit: 1, commands: 1 })
  })

  it('revocation applies to the next request and finance capability overrides never give teachers authority', async () => {
    const student = await child()
    const id = await invoice(student)
    await setOverrides(fixture.id.acc1!, { 'finance.collect': false, 'finance.receipts': false })
    try {
      expect((await collect(id, 250, 1000)).status).toBe(403)
      expect(
        (
          await cashier.post('/finance/payments', {
            studentId: student,
            incomeType: 'tuition',
            amountMinor: 100,
          })
        ).status,
      ).toBe(403)
      const payment = await manager.post('/finance/payments', {
        studentId: student,
        incomeType: 'tuition',
        amountMinor: 100,
      })
      expect((await cashier.get(`/finance/payments/${payment.body.id}/receipt`)).status).toBe(403)
      await setOverrides(fixture.id.t1!, {
        finance: true,
        'finance.collect': true,
        'finance.receipts': true,
      })
      expect(
        (
          await teacher
            .post(`/finance/invoices/${id}/collect`, {
              amountMinor: 100,
              expectedOutstandingMinor: 900,
            })
            .set('Idempotency-Key', randomUUID())
        ).status,
      ).toBe(403)
      expect((await teacher.get('/finance/students')).status).toBe(403)
      expect((await teacher.get(`/finance/students/${student}/statement`)).status).toBe(403)
    } finally {
      await setOverrides(fixture.id.acc1!, {})
      await setOverrides(fixture.id.t1!, {})
    }
  })
})
