import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fx: Fixture
let admin: Actor
let manager: Actor
let accountant: Actor

beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  admin = await actor(app, fx.id.admin!)
  manager = await actor(app, fx.id.m1!)
  accountant = await actor(app, fx.id.acc1!)
})
afterAll(async () => {
  await app.close()
})

describe('financial operation grants and immediate revocation', () => {
  it('an ordinary accountant collects without student access, and cannot generate invoices or reverse expenses', async () => {
    const me = await accountant.get('/auth/me')
    expect(me.body.permissions).toContain('finance.collect')
    expect(me.body.permissions).not.toContain('students')
    expect(me.body.permissions).not.toContain('finance.issue')
    expect(
      (
        await accountant.post('/finance/invoices/generate', {
          branchId: fx.id.a1,
          month: '2026-10-01',
          dueOn: '2026-10-09',
        })
      ).status,
    ).toBe(403)
    const expense = await accountant.post('/finance/expenses', {
      branchId: fx.id.a1,
      category: 'supplies',
      amountMinor: 100,
    })
    expect(expense.status).toBe(201)
    expect(
      (
        await accountant.post(`/finance/expenses/${expense.body.id}/reverse`, {
          reason: 'Wrong entry',
        })
      ).status,
    ).toBe(403)
  })

  it('a permission change revokes collection on the very next request without ending the signed-in session', async () => {
    const before = await accountant.post('/finance/payments', {
      branchId: fx.id.a1,
      incomeType: 'other',
      amountMinor: 100,
    })
    expect(before.status).toBe(201)
    const changed = await manager.put(`/users/${fx.id.acc1}/permissions`, {
      permissions: { 'finance.collect': false },
    })
    expect(changed.status).toBe(200)
    const me = await accountant.get('/auth/me')
    expect(me.status).toBe(200)
    expect(me.body.permissions).not.toContain('finance.collect')
    expect(
      (
        await accountant.post('/finance/payments', {
          branchId: fx.id.a1,
          incomeType: 'other',
          amountMinor: 100,
        })
      ).status,
    ).toBe(403)
    expect((await accountant.get('/finance/payments')).status).toBe(200)
  })

  it('manager cannot grant a revoked capability, and resetting another permission preserves locked finance denials', async () => {
    expect(
      (
        await admin.put(`/users/${fx.id.m1}/permissions`, {
          permissions: { 'finance.collect': false, 'finance.reverse': false },
        })
      ).status,
    ).toBe(200)
    const denied = await manager.put(`/users/${fx.id.acc1}/permissions`, {
      permissions: { 'finance.collect': true },
    })
    expect(denied.status).toBe(403)
    const reset = await manager.put(`/users/${fx.id.acc1}/permissions`, {
      permissions: { reports: false },
    })
    expect(reset.status).toBe(200)
    expect(reset.body.permissions).not.toContain('finance.collect')
    expect((await accountant.get('/auth/me')).body.permissions).not.toContain('finance.collect')
    expect(
      (
        await manager.put(`/users/${fx.id.acc1}/permissions`, {
          permissions: { 'finance.reverse': true },
        })
      ).status,
    ).toBe(403)
  })

  it('manager-created accountant does not inherit financial operations its creator lacks', async () => {
    const person = await manager.post('/users', {
      name: 'Limited Cashier',
      email: `cashier-${fx.org}@fk.test`,
      role: 'accountant',
      branchIds: [fx.id.a1],
    })
    expect(person.status).toBe(201)
    const cashier = await actor(app, person.body.id)
    const me = await cashier.get('/auth/me')
    expect(me.body.permissions).not.toContain('finance.collect')
    expect(me.body.permissions).toContain('finance.receipts')
    expect(
      (
        await cashier.post('/finance/payments', {
          branchId: fx.id.a1,
          incomeType: 'other',
          amountMinor: 100,
        })
      ).status,
    ).toBe(403)
  })

  it('teacher section and operation overrides do not give financial write authority', async () => {
    expect(
      (
        await admin.put(`/users/${fx.id.t1}/permissions`, {
          permissions: { finance: true, 'finance.collect': true },
        })
      ).status,
    ).toBe(200)
    const teacher = await actor(app, fx.id.t1!)
    expect(
      (
        await teacher.post('/finance/payments', {
          branchId: fx.id.a1,
          incomeType: 'other',
          amountMinor: 100,
        })
      ).status,
    ).toBe(403)
  })
})
