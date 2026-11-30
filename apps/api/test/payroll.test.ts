import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedFixture, type Fixture } from './fixture'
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
let teacher2: Actor
let foreignAdmin: Actor
let recordId: string

// A month in the past so attendance can be recorded for its days.
const monthStart = (() => {
  const now = new Date()
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
    .toISOString()
    .slice(0, 10)
})()
const day = (n: number) => `${monthStart.slice(0, 8)}${String(n).padStart(2, '0')}`

beforeAll(async () => {
  app = buildApp()
  const owner = process.env.TEST_MIGRATION_DATABASE_URL!
  fx = await seedFixture(app.db, owner)
  other = await seedFixture(app.db, owner)
  admin = await actor(app, fx.id.admin!)
  manager = await actor(app, fx.id.m1!)
  manager2 = await actor(app, fx.id.m2!)
  accountant = await actor(app, fx.id.acc1!)
  teacher = await actor(app, fx.id.t1!)
  teacher2 = await actor(app, fx.id.t2!)
  foreignAdmin = await actor(app, other.id.admin!)

  await manager.put(`/users/${fx.id.t1}/profile`, {
    baseSalaryMinor: 600_000,
    hireDate: '2020-01-01',
    expectedRevision: (await manager.get(`/users/${fx.id.t1}/profile`)).body.revision,
  })
  await manager.put(`/users/${fx.id.acc1}/profile`, {
    baseSalaryMinor: 300_000,
    expectedRevision: (await manager.get(`/users/${fx.id.acc1}/profile`)).body.revision,
  })
  for (const date of [day(3), day(4)]) {
    const res = await manager.put(`/attendance/staff/days/${date}`, {
      branchId: fx.id.a1,
      records: [
        { userId: fx.id.t1, status: 'absent' },
        { userId: fx.id.acc1, status: 'present' },
      ],
    })
    expect(res.status, JSON.stringify(res.body)).toBe(204)
  }
})
afterAll(async () => {
  await app.close()
})

describe('preparing a month', () => {
  it('builds a draft per salaried staff member and deducts a thirtieth of the salary per absence', async () => {
    const res = await accountant.post('/payroll/generate', {
      branchId: fx.id.a1,
      month: monthStart,
    })
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    expect(res.body.items).toHaveLength(2)
    const t1 = res.body.items.find((r: { userId: string }) => r.userId === fx.id.t1)
    expect(t1).toMatchObject({
      status: 'draft',
      baseSalaryMinor: 600_000,
      absenceDays: 2,
      absenceDeductionMinor: 40_000,
      netMinor: 560_000,
      paidMinor: 0,
    })
    const acc = res.body.items.find((r: { userId: string }) => r.userId === fx.id.acc1)
    expect(acc).toMatchObject({ absenceDays: 0, netMinor: 300_000 })
    recordId = t1.id
  })

  it('running it again refreshes drafts instead of duplicating them', async () => {
    await manager.put(`/attendance/staff/days/${day(5)}`, {
      branchId: fx.id.a1,
      records: [{ userId: fx.id.t1, status: 'absent' }],
    })
    const again = await manager.post('/payroll/generate', { branchId: fx.id.a1, month: monthStart })
    expect(again.body.items).toHaveLength(2)
    const t1 = again.body.items.find((r: { userId: string }) => r.userId === fx.id.t1)
    expect(t1).toMatchObject({
      id: recordId,
      absenceDays: 3,
      absenceDeductionMinor: 60_000,
      netMinor: 540_000,
    })
  })

  it('is limited to the caller’s own branches and to payroll staff', async () => {
    expect(
      (await manager2.post('/payroll/generate', { branchId: fx.id.a1, month: monthStart })).status,
    ).toBe(403)
    expect(
      (await teacher.post('/payroll/generate', { branchId: fx.id.a1, month: monthStart })).status,
    ).toBe(403)
    expect(
      (await accountant.post('/payroll/generate', { branchId: fx.id.a1, month: '2026-05-15' }))
        .status,
    ).toBe(400)
    expect((await manager2.get(`/payroll/${recordId}`)).status).toBe(404)
    expect((await foreignAdmin.get(`/payroll/${recordId}`)).status).toBe(404)
    expect((await foreignAdmin.get(`/payroll?month=${monthStart}`)).body.items).toHaveLength(0)
  })
})

describe('adjusting a draft', () => {
  it('adds and removes bonuses and deductions; the net follows', async () => {
    const bonus = await manager.post(`/payroll/${recordId}/adjustments`, {
      type: 'bonus',
      amountMinor: 20_000,
      note: 'Open day',
    })
    expect(bonus.status).toBe(201)
    const deduction = await manager.post(`/payroll/${recordId}/adjustments`, {
      type: 'deduction',
      amountMinor: 5_000,
      note: 'Broken item',
    })
    expect(deduction.body.netMinor).toBe(540_000 + 20_000 - 5_000)
    expect(deduction.body.adjustments).toHaveLength(2)
    const id = deduction.body.adjustments.find((a: { type: string }) => a.type === 'deduction').id
    const removed = await manager.delete(`/payroll/${recordId}/adjustments/${id}`)
    expect(removed.body.netMinor).toBe(560_000)
    expect((await manager.delete(`/payroll/${recordId}/adjustments/${id}`)).status).toBe(404)
    expect(
      (await manager.post(`/payroll/${recordId}/adjustments`, { type: 'bonus', amountMinor: 0 }))
        .status,
    ).toBe(400)
    expect(
      (await manager.post(`/payroll/${recordId}/adjustments`, { type: 'gift', amountMinor: 5 }))
        .status,
    ).toBe(400)
  })

  it('can override the counted absence days and keep a note', async () => {
    const res = await manager.patch(`/payroll/${recordId}`, {
      absenceDays: 1,
      notes: 'Third day was approved leave',
    })
    expect(res.body).toMatchObject({
      absenceDays: 1,
      absenceDeductionMinor: 20_000,
      netMinor: 600_000,
      notes: 'Third day was approved leave',
    })
    expect((await manager.patch(`/payroll/${recordId}`, { absenceDays: 40 })).status).toBe(400)
    expect((await manager.patch(`/payroll/${recordId}`, {})).status).toBe(400)
    expect((await manager.patch(`/payroll/${recordId}`, { baseSalaryMinor: 1 })).status).toBe(400) // salary comes from the staff profile
  })
})

describe('paying out', () => {
  it('cannot pay a draft', async () => {
    const res = await accountant.post(`/payroll/${recordId}/payouts`, { amountMinor: 1_000 })
    expect(res.status).toBe(422)
    expect(res.body.error.message).toMatch(/finalized/i)
  })

  it('finalizing freezes the month for good', async () => {
    const fin = await manager.post(`/payroll/${recordId}/finalize`)
    expect(fin.status, JSON.stringify(fin.body)).toBe(200)
    expect(fin.body).toMatchObject({ status: 'finalized', netMinor: 600_000 })
    expect(fin.body.finalizedAt).toBeTruthy()
    expect((await manager.post(`/payroll/${recordId}/finalize`)).status).toBe(409)
    expect((await manager.patch(`/payroll/${recordId}`, { notes: 'x' })).status).toBe(409)
    expect(
      (await manager.post(`/payroll/${recordId}/adjustments`, { type: 'bonus', amountMinor: 1 }))
        .status,
    ).toBe(409)
    const regenerated = await manager.post('/payroll/generate', {
      branchId: fx.id.a1,
      month: monthStart,
    })
    expect(regenerated.body.items.find((r: { id: string }) => r.id === recordId)).toMatchObject({
      status: 'finalized',
      netMinor: 600_000,
    })
  })

  it('pays in instalments up to the net amount, and a payout can be reversed', async () => {
    const first = await accountant.post(`/payroll/${recordId}/payouts`, {
      amountMinor: 350_000,
      method: 'transfer',
    })
    expect(first.status, JSON.stringify(first.body)).toBe(201)
    expect(first.body.paidMinor).toBe(350_000)
    const tooMuch = await accountant.post(`/payroll/${recordId}/payouts`, { amountMinor: 300_000 })
    expect(tooMuch.status).toBe(422)
    const rest = await accountant.post(`/payroll/${recordId}/payouts`, { amountMinor: 250_000 })
    expect(rest.body.paidMinor).toBe(600_000)

    const payoutId = first.body.payouts[0].id
    const reversed = await manager.post(`/payroll/${recordId}/payouts/${payoutId}/reverse`, {
      amountMinor: 50_000,
      reason: 'Paid twice',
    })
    expect(reversed.status, JSON.stringify(reversed.body)).toBe(201)
    expect(reversed.body.paidMinor).toBe(550_000)
    expect(
      (
        await manager.post(`/payroll/${recordId}/payouts/${payoutId}/reverse`, {
          amountMinor: 400_000,
          reason: 'Too much',
        })
      ).status,
    ).toBe(409)
    const reversal = reversed.body.payouts.find(
      (p: { reversesPayoutId: string | null }) => p.reversesPayoutId,
    )
    expect(
      (
        await manager.post(`/payroll/${recordId}/payouts/${reversal.id}/reverse`, {
          reason: 'Undo',
        })
      ).status,
    ).toBe(409)
    expect(
      (
        await manager2.post(`/payroll/${recordId}/payouts/${payoutId}/reverse`, {
          reason: 'Not mine',
        })
      ).status,
    ).toBe(404)
    expect((await teacher.post(`/payroll/${recordId}/payouts`, { amountMinor: 1 })).status).toBe(
      403,
    )
  })

  it('shows up in the branch’s money summary', async () => {
    const today = new Date().toISOString().slice(0, 10)
    const from = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10)
    const summary = await manager.get(
      `/finance/summary?branchId=${fx.id.a1}&from=${from}&to=${today}`,
    )
    expect(summary.body.payroll).toBe(550_000)
    expect(summary.body.net).toBe(-550_000)
  })
})

describe('who reads salaries', () => {
  it('a teacher reads only their own statement; payroll screens stay closed to them', async () => {
    const mine = await teacher.get('/payroll/mine')
    expect(mine.status).toBe(200)
    expect(mine.body.items.map((r: { userId: string }) => r.userId)).toEqual([fx.id.t1])
    expect(mine.body.items[0]).toMatchObject({ netMinor: 600_000, paidMinor: 550_000 })
    expect((await teacher.get('/payroll')).status).toBe(403)
    expect((await teacher.get(`/payroll/${recordId}`)).status).toBe(403)
    expect((await teacher2.get('/payroll/mine')).body.items).toHaveLength(0)
    const manage = await manager.get(`/payroll?month=${monthStart}`)
    expect(manage.body.items).toHaveLength(2)
    const detail = await manager.get(`/payroll/${recordId}`)
    expect(detail.body.payouts.length).toBe(3)
    expect((await admin.get('/payroll?status=finalized')).body.items.length).toBeGreaterThanOrEqual(
      1,
    )
  })
})
