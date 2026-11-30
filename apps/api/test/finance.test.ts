import { withTenant } from '@fk/db'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fx: Fixture
let other: Fixture
let admin: Actor
let manager: Actor
let manager2: Actor
let accountant: Actor
let teacher: Actor
let foreignAdmin: Actor
const kid: Record<string, string> = {}

let seq = 0
const phone = () => `010${String(3_000_000 + Math.floor(Math.random() * 6_000_000))}${seq++ % 10}`
const iso = (daysFromNow: number) =>
  new Date(Date.now() + daysFromNow * 86_400_000).toISOString().slice(0, 10)
const ym = () => iso(0).slice(0, 7)

async function register(name: string, branchId: string | undefined, monthlyFeeMinor: number) {
  const res = await admin.post('/students', {
    branchId,
    name,
    dob: '2022-05-01',
    guardians: [{ name: `Parent of ${name}`, phone: phone(), relation: 'mother' }],
    enrollment: { consent: true, feeCycle: 'monthly', monthlyFeeMinor },
  })
  expect(res.status, JSON.stringify(res.body)).toBe(201)
  return res.body.id as string
}

beforeAll(async () => {
  app = buildApp()
  const owner = process.env.TEST_MIGRATION_DATABASE_URL!
  fx = await seedFixture(app.db, owner)
  other = await seedFixture(app.db, owner)
  // This legacy ledger suite deliberately exercises an authorized senior accountant.
  await withTenant(app.db, adminCtx(fx.org), async (tx) => {
    for (const permission of [
      'finance.issue',
      'finance.credit',
      'finance.reverse',
      'finance.expenses.reverse',
    ]) {
      await tx.query(
        'INSERT INTO user_permission_overrides (organization_id,user_id,permission,granted) VALUES ($1,$2,$3,true)',
        [fx.org, fx.id.acc1, permission],
      )
    }
  })
  admin = await actor(app, fx.id.admin!)
  manager = await actor(app, fx.id.m1!)
  manager2 = await actor(app, fx.id.m2!)
  accountant = await actor(app, fx.id.acc1!)
  teacher = await actor(app, fx.id.t1!)
  foreignAdmin = await actor(app, other.id.admin!)
  kid.sara = await register('Sara', fx.id.a1, 100_000)
  kid.tamer = await register('Tamer', fx.id.a1, 80_000)
  kid.noFee = await register('Nofee', fx.id.a1, 0)
  kid.far = await register('Far', fx.id.a2, 90_000)
})
afterAll(async () => {
  await app.close()
})

describe('invoices', () => {
  it('generates a month of tuition once per child, only for children with a fee', async () => {
    const first = await manager.post('/finance/invoices/generate', {
      branchId: fx.id.a1,
      month: `${ym()}-01`,
      dueOn: iso(10),
    })
    expect(first.status, JSON.stringify(first.body)).toBe(200)
    expect(first.body.created).toBe(2)
    const again = await manager.post('/finance/invoices/generate', {
      branchId: fx.id.a1,
      month: `${ym()}-01`,
      dueOn: iso(10),
    })
    expect(again.body.created).toBe(0)
    const list = await manager.get(`/finance/invoices?studentId=${kid.sara}`)
    expect(list.body.items).toHaveLength(1)
    expect(list.body.items[0]).toMatchObject({
      studentName: 'Sara',
      feeType: 'tuition',
      amountMinor: 100_000,
      outstandingMinor: 100_000,
      status: 'open',
      description: `Tuition ${ym()}`,
    })
    expect((await manager.get(`/finance/invoices?studentId=${kid.noFee}`)).body.items).toHaveLength(
      0,
    )
  })

  it('a manager of another branch cannot generate or see them', async () => {
    expect(
      (
        await manager2.post('/finance/invoices/generate', {
          branchId: fx.id.a1,
          month: `${ym()}-01`,
          dueOn: iso(5),
        })
      ).status,
    ).toBe(403)
    expect((await manager2.get(`/finance/invoices?studentId=${kid.sara}`)).body.items).toHaveLength(
      0,
    )
    expect(
      (await foreignAdmin.get(`/finance/invoices?studentId=${kid.sara}`)).body.items,
    ).toHaveLength(0)
  })

  it('creates a manual invoice, validates it, and refuses other branches’ children', async () => {
    const res = await accountant.post('/finance/invoices', {
      studentId: kid.sara,
      feeType: 'uniform',
      description: 'School uniform',
      amountMinor: 45_000,
      dueOn: iso(-1),
    })
    expect(res.status, JSON.stringify(res.body)).toBe(201)
    expect(res.body).toMatchObject({
      status: 'overdue',
      feeType: 'uniform',
      outstandingMinor: 45_000,
    })
    expect(
      (
        await accountant.post('/finance/invoices', {
          studentId: kid.sara,
          feeType: 'uniform',
          amountMinor: 0,
          dueOn: iso(1),
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await accountant.post('/finance/invoices', {
          studentId: kid.sara,
          feeType: 'uniform',
          amountMinor: 10.5,
          dueOn: iso(1),
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await accountant.post('/finance/invoices', {
          studentId: kid.far,
          feeType: 'uniform',
          amountMinor: 100,
          dueOn: iso(1),
        })
      ).status,
    ).toBe(404)
    expect(
      (
        await teacher.post('/finance/invoices', {
          studentId: kid.sara,
          feeType: 'uniform',
          amountMinor: 100,
          dueOn: iso(1),
        })
      ).status,
    ).toBe(403)
    expect((await teacher.get('/finance/invoices')).status).toBe(403)
  })
})

describe('payments', () => {
  it('settle the oldest matching invoices first and keep the rest as credit', async () => {
    const tuitionInvoice = (await manager.get(`/finance/invoices?studentId=${kid.tamer}`)).body
      .items[0]
    expect(tuitionInvoice.outstandingMinor).toBe(80_000)
    const next = await manager.post('/finance/invoices', {
      studentId: kid.tamer,
      feeType: 'tuition',
      description: 'Extra month',
      amountMinor: 80_000,
      dueOn: iso(40),
    })
    const pay = await accountant.post('/finance/payments', {
      studentId: kid.tamer,
      incomeType: 'tuition',
      amountMinor: 100_000,
      method: 'cash',
      reference: 'R-1',
    })
    expect(pay.status, JSON.stringify(pay.body)).toBe(201)
    expect(pay.body).toMatchObject({
      amountMinor: 100_000,
      allocatedMinor: 100_000,
      reversedMinor: 0,
    })
    expect(pay.body.allocations).toEqual([
      expect.objectContaining({ invoiceId: tuitionInvoice.id, amountMinor: 80_000 }),
      expect.objectContaining({ invoiceId: next.body.id, amountMinor: 20_000 }),
    ])
    const after = await manager.get(`/finance/invoices?studentId=${kid.tamer}&status=paid`)
    expect(after.body.items.map((i: { id: string }) => i.id)).toEqual([tuitionInvoice.id])

    // everything is paid up to 60 000 of the second invoice; 70 000 more leaves 10 000 as credit
    const big = await accountant.post('/finance/payments', {
      studentId: kid.tamer,
      incomeType: 'tuition',
      amountMinor: 70_000,
    })
    expect(big.body).toMatchObject({ amountMinor: 70_000, allocatedMinor: 60_000 })
    const statement = await manager.get(`/finance/students/${kid.tamer}/statement`)
    expect(statement.body.totals).toMatchObject({
      outstandingMinor: 0,
      receivedMinor: 170_000,
      unallocatedMinor: 10_000,
    })
  })

  it('explicit allocations must fit the invoice, the payment and the child', async () => {
    const [invoice] = (await manager.get(`/finance/invoices?studentId=${kid.sara}&status=open`))
      .body.items
    const tooMuch = await accountant.post('/finance/payments', {
      studentId: kid.sara,
      incomeType: 'tuition',
      amountMinor: 500_000,
      allocations: [{ invoiceId: invoice.id, amountMinor: invoice.outstandingMinor + 1 }],
    })
    expect(tooMuch.status).toBe(422)
    expect(JSON.stringify(tooMuch.body)).not.toMatch(/violates|constraint|check_/i)
    const more = await accountant.post('/finance/payments', {
      studentId: kid.sara,
      incomeType: 'tuition',
      amountMinor: 1_000,
      allocations: [{ invoiceId: invoice.id, amountMinor: 2_000 }],
    })
    expect(more.status).toBe(400)
    const foreign = await accountant.post('/finance/payments', {
      studentId: kid.tamer,
      incomeType: 'tuition',
      amountMinor: 1_000,
      allocations: [{ invoiceId: invoice.id, amountMinor: 1_000 }],
    })
    expect(foreign.status).toBe(422)
    const nothingLeftBehind = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        'SELECT count(*)::int AS n FROM payments WHERE student_id = $1 AND amount_minor IN (500000, 1000)',
        [kid.sara],
      ),
    )
    expect(nothingLeftBehind.rows[0]).toEqual({ n: 0 })
  })

  it('two cashiers paying the same child at once never over-settle an invoice', async () => {
    const student = await register('Concurrent', fx.id.a1, 0)
    await manager.post('/finance/invoices', {
      studentId: student,
      feeType: 'tuition',
      amountMinor: 100_000,
      dueOn: iso(5),
    })
    const results = await Promise.all([
      accountant.post('/finance/payments', {
        studentId: student,
        incomeType: 'tuition',
        amountMinor: 100_000,
      }),
      manager.post('/finance/payments', {
        studentId: student,
        incomeType: 'tuition',
        amountMinor: 100_000,
      }),
    ])
    expect(results.map((r) => r.status)).toEqual([201, 201])
    const allocated = results.map((r) => r.body.allocatedMinor).sort((a, b) => a - b)
    expect(allocated).toEqual([0, 100_000])
    expect(
      (await manager.get(`/finance/invoices?studentId=${student}`)).body.items[0].outstandingMinor,
    ).toBe(0)
  })

  it('income without a child needs a branch the caller works in', async () => {
    const canteen = await accountant.post('/finance/payments', {
      incomeType: 'canteen',
      amountMinor: 3_000,
      branchId: fx.id.a1,
    })
    expect(canteen.status).toBe(201)
    expect(canteen.body).toMatchObject({
      studentId: null,
      incomeType: 'canteen',
      allocatedMinor: 0,
    })
    expect(
      (await accountant.post('/finance/payments', { incomeType: 'canteen', amountMinor: 3_000 }))
        .status,
    ).toBe(400)
    expect(
      (
        await accountant.post('/finance/payments', {
          incomeType: 'tuition',
          amountMinor: 3_000,
          branchId: fx.id.a1,
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await accountant.post('/finance/payments', {
          incomeType: 'canteen',
          amountMinor: 3_000,
          branchId: fx.id.a2,
        })
      ).status,
    ).toBe(403)
  })

  it('are visible only inside their own branch and organization, and are never edited or deleted', async () => {
    const list = await manager.get(`/finance/payments?studentId=${kid.tamer}`)
    const id = list.body.items[0].id
    expect((await manager2.get(`/finance/payments/${id}`)).status).toBe(404)
    expect((await foreignAdmin.get(`/finance/payments/${id}`)).status).toBe(404)
    expect(
      (
        await manager2.post('/finance/payments', {
          studentId: kid.tamer,
          incomeType: 'tuition',
          amountMinor: 1,
        })
      ).status,
    ).toBe(404)
    expect((await teacher.get(`/finance/payments/${id}`)).status).toBe(403)
    expect((await manager.patch(`/finance/payments/${id}`, { amountMinor: 1 })).status).toBe(404)
    expect((await manager.delete(`/finance/payments/${id}`)).status).toBe(404)
    const direct = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query('UPDATE payments SET amount_minor = 1 WHERE id = $1', [id]).then(
        () => 'updated',
        (err: { code?: string }) => err.code,
      ),
    )
    expect(direct).toBe('42501') // no UPDATE privilege for the application, whatever the code does
  })

  it('a mistake is reversed, in part or in full, and the invoices re-open', async () => {
    const student = await register('Reverser', fx.id.a1, 0)
    const invoice = await manager.post('/finance/invoices', {
      studentId: student,
      feeType: 'tuition',
      amountMinor: 100_000,
      dueOn: iso(5),
    })
    const paid = await accountant.post('/finance/payments', {
      studentId: student,
      incomeType: 'tuition',
      amountMinor: 100_000,
    })
    const partial = await accountant.post(`/finance/payments/${paid.body.id}/reverse`, {
      amountMinor: 30_000,
      reason: 'Wrong amount',
    })
    expect(partial.status, JSON.stringify(partial.body)).toBe(201)
    expect(partial.body).toMatchObject({
      amountMinor: 100_000,
      reversedMinor: 30_000,
      allocatedMinor: 70_000,
    })
    expect((await manager.get(`/finance/invoices/${invoice.body.id}`)).body.outstandingMinor).toBe(
      30_000,
    )

    expect(
      (
        await accountant.post(`/finance/payments/${paid.body.id}/reverse`, {
          amountMinor: 80_000,
          reason: 'Too much',
        })
      ).status,
    ).toBe(409)
    const rest = await accountant.post(`/finance/payments/${paid.body.id}/reverse`, {
      reason: 'Customer cancelled',
    })
    expect(rest.body).toMatchObject({ reversedMinor: 100_000, allocatedMinor: 0 })
    expect(
      (await accountant.post(`/finance/payments/${paid.body.id}/reverse`, { reason: 'Again' }))
        .status,
    ).toBe(409)
    expect((await manager.get(`/finance/invoices/${invoice.body.id}`)).body.status).toBe('open')

    const entries = (await manager.get(`/finance/payments?studentId=${student}`)).body.items
    const reversal = entries.find((e: { reversesPaymentId: string | null }) => e.reversesPaymentId)
    expect(reversal.amountMinor).toBeLessThan(0)
    expect(
      (
        await accountant.post(`/finance/payments/${reversal.id}/reverse`, {
          reason: 'Undo the undo',
        })
      ).status,
    ).toBe(409)
    expect(
      (await manager2.post(`/finance/payments/${paid.body.id}/reverse`, { reason: 'Not mine' }))
        .status,
    ).toBe(404)
    expect(
      (await accountant.post(`/finance/payments/${paid.body.id}/reverse`, { reason: 'x' })).status,
    ).toBe(400)
  })

  it('pages the ledger with an opaque cursor', async () => {
    const first = await manager.get('/finance/payments?limit=2')
    expect(first.body.items).toHaveLength(2)
    expect(first.body.nextCursor).toEqual(expect.any(String))
    const second = await manager.get(`/finance/payments?limit=2&cursor=${first.body.nextCursor}`)
    const ids = [...first.body.items, ...second.body.items].map((p: { id: string }) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect((await manager.get('/finance/payments?cursor=junk')).status).toBe(400)
  })
})

describe('credit notes', () => {
  it('reduce what is owed, but never below what is already paid', async () => {
    const student = await register('Credit', fx.id.a1, 0)
    const invoice = await manager.post('/finance/invoices', {
      studentId: student,
      feeType: 'books',
      amountMinor: 50_000,
      dueOn: iso(5),
    })
    await accountant.post('/finance/payments', {
      studentId: student,
      incomeType: 'books',
      amountMinor: 20_000,
    })
    const tooBig = await manager.post(`/finance/invoices/${invoice.body.id}/credit-notes`, {
      amountMinor: 40_000,
      reason: 'Discount',
    })
    expect(tooBig.status).toBe(409)
    const ok = await manager.post(`/finance/invoices/${invoice.body.id}/credit-notes`, {
      amountMinor: 30_000,
      reason: 'Sibling discount',
    })
    expect(ok.status).toBe(201)
    expect(ok.body).toMatchObject({
      billedMinor: 20_000,
      paidMinor: 20_000,
      outstandingMinor: 0,
      status: 'paid',
    })
    expect(
      (await manager.get(`/finance/invoices/${invoice.body.id}`)).body.creditNotes,
    ).toHaveLength(1)
    expect(
      (
        await manager2.post(`/finance/invoices/${invoice.body.id}/credit-notes`, {
          amountMinor: 1,
          reason: 'Nope',
        })
      ).status,
    ).toBe(404)
  })
})

describe('expenses', () => {
  it('are recorded per branch, reversed (never deleted) and kept in the audit log', async () => {
    const created = await accountant.post('/finance/expenses', {
      branchId: fx.id.a1,
      category: 'supplies',
      amountMinor: 25_000,
      description: 'Crayons',
    })
    expect(created.status, JSON.stringify(created.body)).toBe(201)
    expect(created.body).toMatchObject({
      category: 'supplies',
      amountMinor: 25_000,
      reversedMinor: 0,
    })
    expect(
      (
        await accountant.post('/finance/expenses', {
          branchId: fx.id.a2,
          category: 'rent',
          amountMinor: 1,
        })
      ).status,
    ).toBe(403)
    expect(
      (
        await teacher.post('/finance/expenses', {
          branchId: fx.id.a1,
          category: 'rent',
          amountMinor: 1,
        })
      ).status,
    ).toBe(403)
    expect(
      (
        await accountant.post('/finance/expenses', {
          branchId: fx.id.a1,
          category: 'bribes',
          amountMinor: 1,
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await accountant.post('/finance/expenses', {
          branchId: fx.id.a1,
          category: 'rent',
          amountMinor: 1,
          attachmentFileId: '00000000-0000-7000-8000-000000000000',
        })
      ).status,
    ).toBe(400)

    expect(
      (await manager2.post(`/finance/expenses/${created.body.id}/reverse`, { reason: 'Not mine' }))
        .status,
    ).toBe(404)
    const reversed = await manager.post(`/finance/expenses/${created.body.id}/reverse`, {
      reason: 'Entered twice',
    })
    expect(reversed.body.reversedMinor).toBe(25_000)
    expect(
      (await manager.post(`/finance/expenses/${created.body.id}/reverse`, { reason: 'Again' }))
        .status,
    ).toBe(409)
    const list = await manager.get('/finance/expenses?category=supplies')
    expect(
      list.body.items.reduce((sum: number, e: { amountMinor: number }) => sum + e.amountMinor, 0),
    ).toBe(0)

    const audit = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        "SELECT DISTINCT action FROM audit_logs WHERE entity IN ('expense', 'payment', 'invoice')",
      ),
    )
    expect(audit.rows.map((r) => r.action)).toEqual(
      expect.arrayContaining([
        'expense.create',
        'expense.reverse',
        'payment.create',
        'payment.reverse',
        'invoice.create',
        'invoice.credit_note',
      ]),
    )
  })
})

describe('summary', () => {
  it('adds up money in, money out and what is still owed for a branch and a period', async () => {
    const range = `from=${iso(-30)}&to=${iso(1)}`
    const summary = await manager.get(`/finance/summary?branchId=${fx.id.a1}&${range}`)
    expect(summary.status, JSON.stringify(summary.body)).toBe(200)
    const raw = await withTenant(app.db, adminCtx(fx.org), async (tx) => ({
      revenue: (
        await tx.query<{ n: number }>(
          'SELECT coalesce(sum(amount_minor), 0)::bigint AS n FROM payments WHERE branch_id = $1',
          [fx.id.a1],
        )
      ).rows[0]!.n,
      expenses: (
        await tx.query<{ n: number }>(
          'SELECT coalesce(sum(amount_minor), 0)::bigint AS n FROM expenses WHERE branch_id = $1',
          [fx.id.a1],
        )
      ).rows[0]!.n,
    }))
    expect(summary.body.revenue).toBe(raw.revenue)
    expect(summary.body.expenses).toBe(raw.expenses)
    expect(summary.body.net).toBe(raw.revenue - raw.expenses - summary.body.payroll)
    expect(summary.body.outstanding).toBeGreaterThan(0)
    expect(summary.body.revenueByType.map((r: { incomeType: string }) => r.incomeType)).toEqual(
      expect.arrayContaining(['tuition', 'canteen']),
    )
    // other branches’ managers see only their own money
    const theirs = await manager2.get(`/finance/summary?${range}`)
    expect(theirs.body.revenue).toBe(0)
    expect((await manager.get(`/finance/summary?from=${iso(1)}&to=${iso(-1)}`)).status).toBe(400)
    expect((await manager.get('/finance/summary')).status).toBe(400)
  })
})
