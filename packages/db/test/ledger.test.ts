/** Money rules: append-only ledger, reversals, allocations, derived balances, payroll. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { withTenant } from '../src'
import {
  CHECK_VIOLATION,
  RLS_VIOLATION,
  adminCtx,
  buildWorld,
  insert,
  rowsAs,
  sqlState,
  type World,
} from './world'

let w: World, calendarDay: string
beforeAll(async () => {
  w = await buildWorld()
  // These ledger invariant cases require an explicitly authorized senior accountant.
  await withTenant(w.db, adminCtx(w.org.a), async (tx) => {
    calendarDay = (await tx.query('SELECT app.organization_today()::text AS day')).rows[0]!.day
    for (const permission of ['finance.issue', 'finance.credit', 'finance.reverse']) {
      await insert(tx, 'user_permission_overrides', {
        organization_id: w.org.a,
        user_id: w.id.acc1,
        permission,
        granted: true,
      })
    }
  })
})
afterAll(async () => {
  await w.close()
})

const today = () => calendarDay

describe('invoices', () => {
  it('a credit note must reverse an invoice and be negative; nothing else may be negative', async () => {
    const ctx = await w.as('acc1')
    const base = {
      organization_id: w.org.a,
      branch_id: w.id.a1,
      student_id: w.id.s1,
      fee_type: 'books',
      due_on: today(),
    }
    expect(
      await sqlState(
        withTenant(w.db, ctx, (tx) => insert(tx, 'invoices', { ...base, amount_minor: -100 })),
      ),
    ).toBe(RLS_VIOLATION) // Malformed invoice shapes are denied before table constraints.
    expect(
      await sqlState(
        withTenant(w.db, ctx, (tx) => insert(tx, 'invoices', { ...base, amount_minor: 0 })),
      ),
    ).toBe(RLS_VIOLATION)
    expect(
      await sqlState(
        withTenant(w.db, ctx, (tx) =>
          insert(tx, 'invoices', { ...base, amount_minor: 100, reverses_invoice_id: w.id.inv1 }),
        ),
      ),
    ).toBe(RLS_VIOLATION)
  })

  it('can be partially credited, never beyond the invoice, and a credit note cannot be credited again', async () => {
    const ctx = await w.as('acc1')
    let invoice = ''
    await withTenant(w.db, ctx, async (tx) => {
      invoice = await insert(tx, 'invoices', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        student_id: w.id.s2,
        fee_type: 'uniform',
        amount_minor: 50000,
        due_on: today(),
      })
    })
    const credit = (amount: number, target = invoice, student = w.id.s2) =>
      withTenant(w.db, ctx, (tx) =>
        insert(tx, 'invoices', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          student_id: student,
          fee_type: 'uniform',
          amount_minor: amount,
          due_on: today(),
          reverses_invoice_id: target,
        }),
      )
    const note = await credit(-20000)
    expect(await sqlState(credit(-40000))).toBe(CHECK_VIOLATION) // 20000 + 40000 > 50000
    expect(await sqlState(credit(-30000))).toBe('') // exactly the rest
    expect(await sqlState(credit(-1, note))).toBe(CHECK_VIOLATION) // credit note of a credit note
    expect(await sqlState(credit(-1, invoice, w.id.s1))).toBe(CHECK_VIOLATION) // other student
    const [balance] = await rowsAs<{ billed_minor: string; outstanding_minor: string }>(
      w,
      'acc1',
      'SELECT billed_minor, outstanding_minor FROM invoice_balances WHERE invoice_id = $1',
      [invoice],
    )
    expect(Number(balance!.billed_minor)).toBe(0)
    expect(Number(balance!.outstanding_minor)).toBe(0)
  })
})

describe('payments and allocations', () => {
  it('derives balance and overdue state instead of storing a status', async () => {
    const [row] = await rowsAs<{
      billed_minor: string
      paid_minor: string
      outstanding_minor: string
      overdue: boolean
    }>(
      w,
      'acc1',
      'SELECT billed_minor, paid_minor, outstanding_minor, overdue FROM invoice_balances WHERE invoice_id = $1',
      [w.id.inv1],
    )
    expect(Number(row!.billed_minor)).toBe(150000)
    expect(Number(row!.paid_minor)).toBe(100000)
    expect(Number(row!.outstanding_minor)).toBe(50000)
    expect(row!.overdue).toBe(false) // due today, not yet past due
  })

  it('the view obeys the caller’s row-level security (security_invoker)', async () => {
    expect(
      await rowsAs(w, 'm2', 'SELECT invoice_id FROM invoice_balances WHERE invoice_id = $1', [
        w.id.inv1,
      ]),
    ).toEqual([])
    expect(await rowsAs(w, 't1', 'SELECT invoice_id FROM invoice_balances')).toEqual([])
    expect(await rowsAs(w, 'p1', 'SELECT invoice_id FROM invoice_balances')).toEqual([])
  })

  it('cannot allocate more than the payment, more than the invoice, or across students', async () => {
    const ctx = await w.as('acc1')
    const allocate = (payment: string, invoice: string, amount: number) =>
      withTenant(w.db, ctx, (tx) =>
        insert(tx, 'payment_allocations', {
          organization_id: w.org.a,
          payment_id: payment,
          invoice_id: invoice,
          amount_minor: amount,
        }),
      )
    // inv1 has 50000 outstanding; pay1 (100000) is already fully allocated
    expect(await sqlState(allocate(w.id.pay1, w.id.inv1, 1))).toBe(CHECK_VIOLATION)
    let payment = ''
    await withTenant(w.db, ctx, async (tx) => {
      payment = await insert(tx, 'payments', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        student_id: w.id.s1,
        income_type: 'tuition',
        amount_minor: 80000,
      })
    })
    expect(await sqlState(allocate(payment, w.id.inv1, 50001))).toBe(CHECK_VIOLATION) // exceeds the invoice balance
    expect(await sqlState(allocate(payment, w.id.inv1, 50000))).toBe('') // settles it exactly
    expect(await sqlState(allocate(payment, w.id.inv1, 1))).toBe(CHECK_VIOLATION) // invoice already settled
    // another student's invoice
    let other = ''
    await withTenant(w.db, ctx, async (tx) => {
      other = await insert(tx, 'invoices', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        student_id: w.id.s2,
        fee_type: 'books',
        amount_minor: 1000,
        due_on: today(),
      })
    })
    expect(await sqlState(allocate(payment, other, 1000))).toBe(CHECK_VIOLATION)
  })

  it('a payment is reversed by a negative entry that can never exceed it, with matching allocations', async () => {
    const ctx = await w.as('acc1')
    let payment = ''
    let invoice = ''
    await withTenant(w.db, ctx, async (tx) => {
      invoice = await insert(tx, 'invoices', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        student_id: w.id.s2,
        fee_type: 'tuition',
        amount_minor: 30000,
        due_on: today(),
      })
      payment = await insert(tx, 'payments', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        student_id: w.id.s2,
        income_type: 'tuition',
        amount_minor: 30000,
      })
      await insert(tx, 'payment_allocations', {
        organization_id: w.org.a,
        payment_id: payment,
        invoice_id: invoice,
        amount_minor: 30000,
      })
    })
    const reverse = (amount: number, extra: Record<string, unknown> = {}) =>
      withTenant(w.db, ctx, (tx) =>
        insert(tx, 'payments', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          student_id: w.id.s2,
          income_type: 'tuition',
          amount_minor: amount,
          reverses_payment_id: payment,
          ...extra,
        }),
      )
    expect(await sqlState(reverse(-40000))).toBe(CHECK_VIOLATION) // more than was paid
    expect(await sqlState(reverse(-1000, { income_type: 'books' }))).toBe(CHECK_VIOLATION) // different income type
    let refund = ''
    await withTenant(w.db, ctx, async (tx) => {
      refund = await insert(tx, 'payments', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        student_id: w.id.s2,
        income_type: 'tuition',
        amount_minor: -30000,
        reverses_payment_id: payment,
      })
      await insert(tx, 'payment_allocations', {
        organization_id: w.org.a,
        payment_id: refund,
        invoice_id: invoice,
        amount_minor: -30000,
      })
    })
    const [balance] = await rowsAs<{ outstanding_minor: string }>(
      w,
      'acc1',
      'SELECT outstanding_minor FROM invoice_balances WHERE invoice_id = $1',
      [invoice],
    )
    expect(Number(balance!.outstanding_minor)).toBe(30000) // the invoice is open again
    expect(
      await sqlState(
        withTenant(w.db, ctx, (tx) =>
          insert(tx, 'payment_allocations', {
            organization_id: w.org.a,
            payment_id: refund,
            invoice_id: invoice,
            amount_minor: -1,
          }),
        ),
      ),
    ).toBe(CHECK_VIOLATION)
  })

  it('canteen income needs no student; tuition does', async () => {
    const ctx = await w.as('acc1')
    const canteen = await sqlState(
      withTenant(w.db, ctx, (tx) =>
        insert(tx, 'payments', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          income_type: 'canteen',
          amount_minor: 4500,
        }),
      ),
    )
    const tuition = await sqlState(
      withTenant(w.db, ctx, (tx) =>
        insert(tx, 'payments', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          income_type: 'tuition',
          amount_minor: 4500,
        }),
      ),
    )
    expect(canteen).toBe('')
    expect(tuition).toBe(CHECK_VIOLATION)
  })

  it('money is whole minor units of a 3-letter currency', async () => {
    const bad = await sqlState(
      withTenant(w.db, await w.as('acc1'), (tx) =>
        insert(tx, 'payments', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          income_type: 'canteen',
          amount_minor: 100,
          currency: 'egp',
        }),
      ),
    )
    expect(bad).toBe(CHECK_VIOLATION)
  })
})

describe('expenses', () => {
  it('are reversed, never edited', async () => {
    const ctx = await w.as('m1')
    const reverse = (amount: number) =>
      withTenant(w.db, ctx, (tx) =>
        insert(tx, 'expenses', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          category: 'supplies',
          amount_minor: amount,
          reverses_expense_id: w.id.exp1,
        }),
      )
    expect(await sqlState(reverse(-30000))).toBe(CHECK_VIOLATION) // exp1 was 25000
    expect(await sqlState(reverse(-25000))).toBe('')
    expect(
      await sqlState(
        withTenant(w.db, ctx, (tx) =>
          tx.query('UPDATE expenses SET amount_minor = 1 WHERE id = $1', [w.id.exp1]),
        ),
      ),
    ).toBe(RLS_VIOLATION)
  })
})

describe('payroll', () => {
  it('a draft is editable; a finalized month is frozen; only finalized months are paid, never beyond the net', async () => {
    const ctx = await w.as('acc1')
    const record = w.id.payroll1
    // draft: edit freely, add an adjustment
    await withTenant(w.db, ctx, async (tx) => {
      await tx.query('UPDATE payroll_records SET bonuses_minor = 50000 WHERE id = $1', [record])
      await insert(tx, 'payroll_adjustments', {
        organization_id: w.org.a,
        record_id: record,
        type: 'deduction',
        amount_minor: 10000,
        note: 'تأخير',
      })
    })
    // cannot be paid while a draft
    const payout = (amount: number, extra: Record<string, unknown> = {}) =>
      withTenant(w.db, ctx, (tx) =>
        insert(tx, 'payroll_payouts', {
          organization_id: w.org.a,
          record_id: record,
          amount_minor: amount,
          ...extra,
        }),
      )
    expect(await sqlState(payout(1000))).toBe(CHECK_VIOLATION)
    // finalize: net = 600000 + 50000 - 10000 = 640000
    await withTenant(w.db, ctx, (tx) =>
      tx.query(
        `UPDATE payroll_records SET status = 'finalized', finalized_at = now() WHERE id = $1`,
        [record],
      ),
    )
    const [statement] = await rowsAs<{ net_minor: string; paid_minor: string }>(
      w,
      'acc1',
      'SELECT net_minor, paid_minor FROM payroll_statements WHERE record_id = $1',
      [record],
    )
    expect(Number(statement!.net_minor)).toBe(640000)
    // frozen
    expect(
      await sqlState(
        withTenant(w.db, ctx, (tx) =>
          tx.query('UPDATE payroll_records SET bonuses_minor = 0 WHERE id = $1', [record]),
        ),
      ),
    ).toBe('23001')
    expect(
      await sqlState(
        withTenant(w.db, ctx, (tx) =>
          insert(tx, 'payroll_adjustments', {
            organization_id: w.org.a,
            record_id: record,
            type: 'bonus',
            amount_minor: 1,
          }),
        ),
      ),
    ).toBe('23001')
    // payouts: partial, then too much, then the rest
    expect(await sqlState(payout(400000))).toBe('')
    expect(await sqlState(payout(300000))).toBe(CHECK_VIOLATION)
    expect(await sqlState(payout(240000))).toBe('')
    expect(await sqlState(payout(1))).toBe(CHECK_VIOLATION)
    const [paid] = await rowsAs<{ paid_minor: string }>(
      w,
      'acc1',
      'SELECT paid_minor FROM payroll_statements WHERE record_id = $1',
      [record],
    )
    expect(Number(paid!.paid_minor)).toBe(640000)
  })

  it('a teacher reads only their own payslip and payouts', async () => {
    expect(await rowsAs(w, 't1', 'SELECT id FROM payroll_records')).toHaveLength(1)
    expect(await rowsAs(w, 't1', 'SELECT id FROM payroll_payouts')).toHaveLength(2)
    expect(await rowsAs(w, 't1b', 'SELECT id FROM payroll_records')).toEqual([])
    expect(await rowsAs(w, 't1b', 'SELECT id FROM payroll_payouts')).toEqual([])
    expect(
      await sqlState(
        withTenant(w.db, await w.as('t1'), (tx) =>
          tx.query('UPDATE payroll_records SET base_salary_minor = 9999999'),
        ),
      ),
    ).toBe('')
    const [row] = await rowsAs<{ base_salary_minor: string }>(
      w,
      'acc1',
      'SELECT base_salary_minor FROM payroll_records WHERE id = $1',
      [w.id.payroll1],
    )
    expect(Number(row!.base_salary_minor)).toBe(600000) // the teacher's UPDATE matched nothing
  })
})
