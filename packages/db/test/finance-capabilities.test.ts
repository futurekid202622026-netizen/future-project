import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FINANCE_OPERATION_PERMISSIONS, resolvePermissions, type Permission } from '@fk/shared'
import { loadTenantContext, withTenant, type TenantContext } from '../src'
import { adminCtx, buildWorld, insert, RLS_VIOLATION, sqlState, type World } from './world'

let w: World
let invoiceDueOn: string
beforeAll(async () => {
  w = await buildWorld()
  // Capability tests need a valid invoice, independent of the date this suite runs.
  invoiceDueOn = await withTenant(w.db, adminCtx(w.org.a), async (tx) => {
    const result = await tx.query<{ date: string }>('SELECT app.organization_today()::text AS date')
    return result.rows[0]!.date
  })
})
afterAll(async () => {
  await w.close()
})

const payment = (amount = 10) => ({
  organization_id: w.org.a,
  branch_id: w.id.a1,
  student_id: w.id.s1,
  income_type: 'tuition',
  amount_minor: amount,
})
const invoice = () => ({
  organization_id: w.org.a,
  branch_id: w.id.a1,
  student_id: w.id.s1,
  fee_type: 'tuition',
  amount_minor: 10,
  due_on: invoiceDueOn,
})
const expense = () => ({
  organization_id: w.org.a,
  branch_id: w.id.a1,
  category: 'supplies',
  amount_minor: 10,
})
const withPermission = (ctx: TenantContext, permission: Permission): TenantContext => ({
  ...ctx,
  permissions: [...(ctx.permissions ?? resolvePermissions(ctx.role, null)), permission],
})

describe('financial operation RLS', () => {
  it('resolves defaults in trusted manual contexts, and authoritative overrides in loaded contexts', async () => {
    const ctx = await w.as('acc1')
    expect(ctx.permissions).toContain('finance.collect')
    const manual = { ...ctx, permissions: undefined }
    const result = await withTenant(
      w.db,
      manual,
      async (tx) =>
        (
          await tx.query<{ collect: boolean; issue: boolean }>(
            "SELECT app.can_finance_operation('finance.collect') AS collect, app.can_finance_operation('finance.issue') AS issue",
          )
        ).rows[0],
    )
    expect(result).toEqual({ collect: true, issue: false })
  })

  it('missing, malformed and non-string permission settings fail closed without exposing financial rows', async () => {
    const ctx = await w.as('acc1')
    for (const raw of [
      '',
      'not-json',
      '{}',
      '["finance", 1]',
      '["finance", "finance.collect", "unknown"]',
    ]) {
      const result = await withTenant(w.db, ctx, async (tx) => {
        await tx.query("SELECT set_config('app.permissions', $1, true)", [raw])
        return (
          await tx.query<{ can: boolean; n: number }>(
            "SELECT app.can_finance_operation('finance.collect') AS can, (SELECT count(*)::int FROM payments) AS n",
          )
        ).rows[0]
      })
      expect(result, raw).toEqual({ can: false, n: 0 })
    }
  })

  it('removing finance hides all four ledger tables without widening or changing student scope', async () => {
    const ctx = await w.as('acc1')
    const permissions = ctx.permissions!.filter((key) => key !== 'finance')
    const result = await withTenant(
      w.db,
      { ...ctx, permissions },
      async (tx) =>
        (
          await tx.query<{
            invoices: number
            payments: number
            allocations: number
            expenses: number
            students: number
          }>(`SELECT
      (SELECT count(*)::int FROM invoices) AS invoices,
      (SELECT count(*)::int FROM payments) AS payments,
      (SELECT count(*)::int FROM payment_allocations) AS allocations,
      (SELECT count(*)::int FROM expenses) AS expenses,
      (SELECT count(*)::int FROM students) AS students`)
        ).rows[0]!,
    )
    expect(result).toMatchObject({ invoices: 0, payments: 0, allocations: 0, expenses: 0 })
    expect(result.students).toBeGreaterThan(0)
  })

  it('a collection-only accountant can receive and allocate money, but cannot issue, credit or reverse', async () => {
    const ctx = await w.as('acc1')
    const id = await withTenant(w.db, ctx, async (tx) => {
      const id = await insert(tx, 'payments', payment())
      await insert(tx, 'payment_allocations', {
        organization_id: w.org.a,
        payment_id: id,
        invoice_id: w.id.inv1,
        amount_minor: 10,
      })
      return id
    })
    expect(id).toBeTruthy()
    expect(await sqlState(withTenant(w.db, ctx, (tx) => insert(tx, 'invoices', invoice())))).toBe(
      RLS_VIOLATION,
    )
    expect(
      await sqlState(
        withTenant(w.db, ctx, (tx) =>
          insert(tx, 'invoices', {
            ...invoice(),
            amount_minor: -10,
            reverses_invoice_id: w.id.inv1,
          }),
        ),
      ),
    ).toBe(RLS_VIOLATION)
    expect(
      await sqlState(
        withTenant(w.db, ctx, (tx) =>
          insert(tx, 'payments', { ...payment(-10), reverses_payment_id: id }),
        ),
      ),
    ).toBe(RLS_VIOLATION)
  })

  it('revoking collection blocks both payment insertion and allocating against an existing payment', async () => {
    const ctx = await w.as('acc1')
    // The seeded payment is already fully allocated, so use a valid unallocated
    // payment to ensure this attempt reaches the capability RLS restriction.
    const unallocatedId = await withTenant(w.db, ctx, (tx) => insert(tx, 'payments', payment()))
    const before = await withTenant(
      w.db,
      ctx,
      async (tx) =>
        (await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM payments')).rows[0]!.n,
    )
    const revoked = {
      ...ctx,
      permissions: ctx.permissions!.filter((key) => key !== 'finance.collect'),
    }
    expect(
      await sqlState(withTenant(w.db, revoked, (tx) => insert(tx, 'payments', payment()))),
    ).toBe(RLS_VIOLATION)
    expect(
      await sqlState(
        withTenant(w.db, revoked, (tx) =>
          insert(tx, 'payment_allocations', {
            organization_id: w.org.a,
            payment_id: unallocatedId,
            invoice_id: w.id.inv1,
            amount_minor: 10,
          }),
        ),
      ),
    ).toBe(RLS_VIOLATION)
    expect(
      await withTenant(
        w.db,
        revoked,
        async (tx) =>
          (await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM payments')).rows[0]!.n,
      ),
    ).toBe(before)
    const allocations = await withTenant(
      w.db,
      ctx,
      async (tx) =>
        (
          await tx.query<{ n: number }>(
            'SELECT count(*)::int AS n FROM payment_allocations WHERE payment_id = $1',
            [unallocatedId],
          )
        ).rows[0]!.n,
    )
    expect(allocations).toBe(0)
  })

  it('issuing and crediting require their separate grants', async () => {
    const ctx = await w.as('acc1')
    expect(
      await withTenant(w.db, withPermission(ctx, 'finance.issue'), (tx) =>
        insert(tx, 'invoices', invoice()),
      ),
    ).toBeTruthy()
    expect(
      await withTenant(w.db, withPermission(ctx, 'finance.credit'), (tx) =>
        insert(tx, 'invoices', { ...invoice(), amount_minor: -10, reverses_invoice_id: w.id.inv1 }),
      ),
    ).toBeTruthy()
  })

  it('reversal grant allows negative money and its allocations, and does not confer collection', async () => {
    const original = await w.as('acc1')
    const ctx = {
      ...original,
      permissions: [
        ...original.permissions!.filter((key) => key !== 'finance.collect'),
        'finance.reverse',
      ] as Permission[],
    }
    expect(await sqlState(withTenant(w.db, ctx, (tx) => insert(tx, 'payments', payment())))).toBe(
      RLS_VIOLATION,
    )
    expect(
      await withTenant(w.db, ctx, async (tx) => {
        const id = await insert(tx, 'payments', { ...payment(-10), reverses_payment_id: w.id.pay1 })
        await insert(tx, 'payment_allocations', {
          organization_id: w.org.a,
          payment_id: id,
          invoice_id: w.id.inv1,
          amount_minor: -10,
        })
        return id
      }),
    ).toBeTruthy()
  })

  it('expense creation and reversal use distinct capabilities', async () => {
    const ctx = await w.as('acc1')
    expect(await withTenant(w.db, ctx, (tx) => insert(tx, 'expenses', expense()))).toBeTruthy()
    expect(
      await sqlState(
        withTenant(w.db, ctx, (tx) =>
          insert(tx, 'expenses', {
            ...expense(),
            amount_minor: -10,
            reverses_expense_id: w.id.exp1,
          }),
        ),
      ),
    ).toBe(RLS_VIOLATION)
    expect(
      await withTenant(w.db, withPermission(ctx, 'finance.expenses.reverse'), (tx) =>
        insert(tx, 'expenses', { ...expense(), amount_minor: -10, reverses_expense_id: w.id.exp1 }),
      ),
    ).toBeTruthy()
    expect(
      await sqlState(
        withTenant(
          w.db,
          { ...ctx, permissions: ctx.permissions!.filter((key) => key !== 'finance.expenses') },
          (tx) => insert(tx, 'expenses', expense()),
        ),
      ),
    ).toBe(RLS_VIOLATION)
  })

  it('granting every operation cannot expand accountant branch scope or give a teacher financial writes', async () => {
    const ctx = await w.as('acc1')
    const full = {
      ...ctx,
      permissions: [...new Set([...(ctx.permissions ?? []), ...FINANCE_OPERATION_PERMISSIONS])],
    }
    expect(
      await sqlState(
        withTenant(w.db, full, (tx) =>
          insert(tx, 'payments', { ...payment(), branch_id: w.id.a2, student_id: w.id.s3 }),
        ),
      ),
    ).toBe(RLS_VIOLATION)
    const teacher = await w.as('t1')
    const teacherFull = {
      ...teacher,
      permissions: ['finance', ...FINANCE_OPERATION_PERMISSIONS] as Permission[],
    }
    expect(
      await sqlState(withTenant(w.db, teacherFull, (tx) => insert(tx, 'payments', payment()))),
    ).toBe(RLS_VIOLATION)
  })

  it('manager cannot grant an operation they lack or delete a denial to restore accountant defaults', async () => {
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      insert(tx, 'user_permission_overrides', {
        organization_id: w.org.a,
        user_id: w.id.acc1,
        permission: 'finance.collect',
        granted: false,
      }),
    )
    const manager = await w.as('m1')
    const restricted = {
      ...manager,
      permissions: manager.permissions!.filter(
        (key) => key !== 'finance.collect' && key !== 'finance.reverse',
      ),
    }
    expect(
      await sqlState(
        withTenant(w.db, restricted, (tx) =>
          insert(tx, 'user_permission_overrides', {
            organization_id: w.org.a,
            user_id: w.id.acc1,
            permission: 'finance.reverse',
            granted: true,
          }),
        ),
      ),
    ).toBe(RLS_VIOLATION)
    const result = await withTenant(w.db, restricted, (tx) =>
      tx.query(
        "DELETE FROM user_permission_overrides WHERE user_id = $1 AND permission = 'finance.collect'",
        [w.id.acc1],
      ),
    )
    expect(result.rowCount).toBe(0)
    const renamed = await withTenant(w.db, restricted, (tx) =>
      tx.query(
        "UPDATE user_permission_overrides SET permission = 'reports' WHERE user_id = $1 AND permission = 'finance.collect'",
        [w.id.acc1],
      ),
    )
    expect(renamed.rowCount).toBe(0)
    // World.as caches fixtures; production loadTenantContext always re-reads.
    const refreshed = await loadTenantContext(w.db, w.id.acc1!)
    expect(refreshed!.context.permissions).not.toContain('finance.collect')
  })
})
