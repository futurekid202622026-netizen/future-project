import { randomUUID } from 'node:crypto'
import { withTenant } from '@fk/db'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from './helpers'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fixture: Fixture
let cashier: Actor
let child: string
beforeAll(async () => {
  app = buildApp()
  fixture = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  // The concurrency checks need issuance/credit authority, not the narrow cashier default.
  await withTenant(app.db, adminCtx(fixture.org), async (tx) => {
    for (const permission of ['finance.issue', 'finance.credit']) {
      await tx.query(
        'INSERT INTO user_permission_overrides (organization_id,user_id,permission,granted) VALUES ($1,$2,$3,true)',
        [fixture.org, fixture.id.acc1, permission],
      )
    }
  })
  cashier = await actor(app, fixture.id.acc1!)
  child = (
    await withTenant(app.db, adminCtx(fixture.org), (tx) =>
      tx.query<{ id: string }>(
        `INSERT INTO students (organization_id, branch_id, name, dob, gender) VALUES ($1,$2,'Audit ledger','2022-01-01','boy') RETURNING id`,
        [fixture.org, fixture.id.a1],
      ),
    )
  ).rows[0]!.id
})
afterAll(async () => {
  await app.close()
})

describe('complete ledger histories', () => {
  it('totals include 250 invoices and payments, including a reversal whose original is on another page', async () => {
    await withTenant(app.db, adminCtx(fixture.org), async (tx) => {
      await tx.query(
        `INSERT INTO invoices (organization_id,branch_id,student_id,fee_type,amount_minor,due_on)
        SELECT $1,$2,$3,'tuition',1000,'2030-01-01'::date FROM generate_series(1,250)`,
        [fixture.org, fixture.id.a1, child],
      )
      await tx.query(
        `INSERT INTO payments (organization_id,branch_id,student_id,income_type,amount_minor)
        SELECT $1,$2,$3,'tuition',100 FROM generate_series(1,250)`,
        [fixture.org, fixture.id.a1, child],
      )
      await tx.query(
        `INSERT INTO payments (organization_id,branch_id,student_id,income_type,amount_minor,reverses_payment_id)
        SELECT organization_id,branch_id,student_id,income_type,-50,id FROM payments WHERE student_id=$1 ORDER BY id LIMIT 1`,
        [child],
      )
    })
    const first = await cashier.get(`/finance/students/${child}/statement?limit=17`)
    expect(first.status).toBe(200)
    expect(first.body.totals).toEqual({
      billedMinor: 250000,
      paidMinor: 0,
      outstandingMinor: 250000,
      receivedMinor: 24950,
      unallocatedMinor: 24950,
      invoiceCount: 250,
      paymentCount: 251,
    })
    const ids = first.body.invoices.map((row: { id: string }) => row.id)
    let cursor = first.body.invoiceNextCursor
    while (cursor) {
      const next = await cashier.get(
        `/finance/students/${child}/statement?limit=17&invoiceCursor=${cursor}`,
      )
      expect(next.body.totals).toEqual(first.body.totals)
      ids.push(...next.body.invoices.map((row: { id: string }) => row.id))
      cursor = next.body.invoiceNextCursor
    }
    expect(ids).toHaveLength(250)
    expect(new Set(ids).size).toBe(250)
  })

  it('expense traversal matches full order for backdated, equal-date and equal-time records', async () => {
    const expected = (
      await withTenant(app.db, adminCtx(fixture.org), async (tx) => {
        await tx.query(
          `INSERT INTO expenses (organization_id,branch_id,category,amount_minor,spent_on,created_at)
        SELECT $1,$2,'rent',100,'2026-01-01'::date+(n%5), '2026-02-01'::timestamptz+make_interval(days => (20-n)%3) FROM generate_series(1,20) n`,
          [fixture.org, fixture.id.a1],
        )
        return tx.query<{ id: string }>(
          "SELECT id FROM expenses WHERE category='rent' ORDER BY spent_on DESC,created_at DESC,id DESC",
        )
      })
    ).rows.map((row) => row.id)
    for (const size of [1, 2, 5]) {
      const ids: string[] = []
      let cursor: string | null = null
      do {
        const page = await cashier.get(
          `/finance/expenses?category=rent&limit=${size}${cursor ? `&cursor=${cursor}` : ''}`,
        )
        expect(page.status).toBe(200)
        ids.push(...page.body.items.map((row: { id: string }) => row.id))
        cursor = page.body.nextCursor
      } while (cursor)
      expect(ids).toEqual(expected)
    }
    expect((await cashier.get('/finance/expenses?cursor=junk')).status).toBe(400)
  })
})

describe('financial concurrency and retries', () => {
  it('concurrent monthly generation and repeat calls create one invoice per period', async () => {
    await withTenant(app.db, adminCtx(fixture.org), (tx) =>
      tx.query(
        `INSERT INTO student_enrollment (organization_id,student_id,consent_at,monthly_fee_minor,fee_cycle) VALUES ($1,$2,now(),1000,'monthly')`,
        [fixture.org, child],
      ),
    )
    const body = { branchId: fixture.id.a1, month: '2031-11-01', dueOn: '2031-11-10' }
    const results = await Promise.all(
      Array.from({ length: 10 }, () => cashier.post('/finance/invoices/generate', body)),
    )
    expect(results.every((result) => result.status === 200)).toBe(true)
    expect(results.reduce((sum, result) => sum + result.body.created, 0)).toBe(1)
    expect((await cashier.post('/finance/invoices/generate', body)).body.created).toBe(0)
  })

  it('credit and allocation racing in either direction never produce a negative balance', async () => {
    for (const creditFirst of [false, true]) {
      const invoice = await cashier.post('/finance/invoices', {
        studentId: child,
        feeType: 'books',
        amountMinor: 1000,
        dueOn: '2030-01-01',
      })
      const pay = () =>
        cashier.post('/finance/payments', {
          studentId: child,
          incomeType: 'books',
          amountMinor: 1000,
          allocations: [{ invoiceId: invoice.body.id, amountMinor: 1000 }],
        })
      const credit = () =>
        cashier.post(`/finance/invoices/${invoice.body.id}/credit-notes`, {
          amountMinor: 1000,
          reason: 'Concurrent discount',
        })
      const results = await Promise.all(creditFirst ? [credit(), pay()] : [pay(), credit()])
      expect(results.map((result) => result.status)).toContain(201)
      expect(
        results
          .filter((result) => result.status !== 201)
          .map((result) => result.status)
          .every((status) => [409, 422].includes(status)),
      ).toBe(true)
      expect(
        (await cashier.get(`/finance/invoices/${invoice.body.id}`)).body.outstandingMinor,
      ).toBeGreaterThanOrEqual(0)
    }
  })

  it('20 concurrent payment and expense retries each record one ledger and audit row', async () => {
    for (const [path, body] of [
      ['/finance/payments', { branchId: fixture.id.a1, incomeType: 'canteen', amountMinor: 777 }],
      ['/finance/expenses', { branchId: fixture.id.a1, category: 'supplies', amountMinor: 777 }],
    ] as const) {
      const key = randomUUID()
      const responses = await Promise.all(
        Array.from({ length: 20 }, () => cashier.post(path, body).set('Idempotency-Key', key)),
      )
      expect(responses.every((response) => response.status === 201)).toBe(true)
      expect(new Set(responses.map((response) => response.body.id)).size).toBe(1)
      expect(
        (await cashier.post(path, { ...body, amountMinor: 778 }).set('Idempotency-Key', key))
          .status,
      ).toBe(409)
      const audit = await withTenant(app.db, adminCtx(fixture.org), (tx) =>
        tx.query<{ n: number }>('SELECT count(*)::int AS n FROM audit_logs WHERE entity_id=$1', [
          responses[0]!.body.id,
        ]),
      )
      expect(audit.rows[0]!.n).toBe(1)
      expect(
        (await cashier.post(path, body).set('Idempotency-Key', randomUUID())).body.id,
      ).not.toBe(responses[0]!.body.id)
    }
  })

  it('payout retries preserve exactly one payout and a stable response', async () => {
    const record = (
      await withTenant(app.db, adminCtx(fixture.org), (tx) =>
        tx.query<{ id: string }>(
          `INSERT INTO payroll_records (organization_id,branch_id,user_id,month,base_salary_minor,status,finalized_at) VALUES ($1,$2,$3,'2032-02-01',100000,'finalized',now()) RETURNING id`,
          [fixture.org, fixture.id.a1, fixture.id.t1],
        ),
      )
    ).rows[0]!.id
    const key = randomUUID()
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        cashier
          .post(`/payroll/${record}/payouts`, { amountMinor: 1000 })
          .set('Idempotency-Key', key),
      ),
    )
    expect(results.every((result) => result.status === 201)).toBe(true)
    for (const result of results) expect(result.body).toEqual(results[0]!.body)
    expect(results[0]!.body.payouts).toHaveLength(1)
    expect(
      (
        await cashier
          .post(`/payroll/${record}/payouts`, { amountMinor: 1001 })
          .set('Idempotency-Key', key)
      ).status,
    ).toBe(409)
  })

  it.each(['bonus', 'deduction'] as const)(
    '%s retries preserve one adjustment and audit event, while a new key is a new command',
    async (type) => {
      const record = (
        await withTenant(app.db, adminCtx(fixture.org), (tx) =>
          tx.query<{ id: string }>(
            `INSERT INTO payroll_records (organization_id,branch_id,user_id,month,base_salary_minor)
             VALUES ($1,$2,$3,$4,100000) RETURNING id`,
            [
              fixture.org,
              fixture.id.a1,
              fixture.id.t1,
              type === 'bonus' ? '2032-03-01' : '2032-04-01',
            ],
          ),
        )
      ).rows[0]!.id
      const key = randomUUID()
      const payload = { type, amountMinor: 1000, note: 'Retry acceptance' }
      const results = await Promise.all(
        Array.from({ length: 20 }, () =>
          cashier.post(`/payroll/${record}/adjustments`, payload).set('Idempotency-Key', key),
        ),
      )
      expect(results.every((result) => result.status === 201)).toBe(true)
      for (const result of results) expect(result.body).toEqual(results[0]!.body)
      expect(results[0]!.body.adjustments).toHaveLength(1)
      const stored = await withTenant(app.db, adminCtx(fixture.org), async (tx) => {
        const adjustments = await tx.query(
          'SELECT id FROM payroll_adjustments WHERE record_id=$1',
          [record],
        )
        const audit = await tx.query(
          "SELECT id FROM audit_logs WHERE action='payroll.adjust' AND entity_id=$1",
          [record],
        )
        return { adjustments: adjustments.rowCount, audit: audit.rowCount }
      })
      expect(stored).toEqual({ adjustments: 1, audit: 1 })
      const conflict = await cashier
        .post(`/payroll/${record}/adjustments`, { ...payload, amountMinor: 1001 })
        .set('Idempotency-Key', key)
      expect(conflict.status).toBe(409)
      const next = await cashier
        .post(`/payroll/${record}/adjustments`, payload)
        .set('Idempotency-Key', randomUUID())
      expect(next.status).toBe(201)
      expect(next.body.adjustments).toHaveLength(2)
    },
  )
})
