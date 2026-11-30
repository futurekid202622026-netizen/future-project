import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { withTenant } from '../src'
import { adminCtx, buildWorld, insert, sqlState, type World } from './world'

let w: World
beforeEach(async () => {
  w = await buildWorld()
})
afterEach(async () => w.close())
const choose = async () =>
  withTenant(w.db, await w.as('admin'), (tx) =>
    insert(tx, 'learner_billing_contacts', {
      organization_id: w.org.a,
      learner_id: w.id.s1,
      guardian_id: w.id.g1,
    }),
  )
const payment = async (extra = {}) =>
  withTenant(w.db, adminCtx(w.org.a), (tx) =>
    insert(tx, 'payments', {
      organization_id: w.org.a,
      branch_id: w.id.a1,
      student_id: w.id.s1,
      income_type: 'tuition',
      amount_minor: 5000,
      note: 'Private staff note',
      reference: 'PRIVATE-REFERENCE',
      ...extra,
    }),
  )
const dispatch = () =>
  withTenant(w.db, adminCtx(w.org.a), (tx) =>
    tx.query('SELECT app.dispatch_notification_events(200)'),
  )
const inbox = async (who = 'p1') =>
  withTenant(
    w.db,
    await w.as(who),
    async (tx) =>
      (
        await tx.query<{
          result: {
            items: {
              id: string
              kind: string
              entityId: string
              paidMinor: string
              reversedMinor: string
            }[]
          }
        }>('SELECT app.notification_inbox() AS result')
      ).rows[0]!.result,
  )
const receipt = async (id: string, who = 'p1') =>
  withTenant(
    w.db,
    await w.as(who),
    async (tx) =>
      (
        await tx.query<{ result: Record<string, unknown> }>(
          "SELECT app.notification_inbox('receipt',$1) AS result",
          [id],
        )
      ).rows[0]!.result,
  )

describe('payment notification and bounded guardian receipt', () => {
  it('captures only future payments with an explicit recipient, delivers once and never opens the ledger', async () => {
    const before = await payment()
    await choose()
    const id = await payment()
    await dispatch()
    await dispatch()
    const items = (await inbox()).items.filter((n) => n.kind === 'payment_received')
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ entityId: id, paidMinor: '5000', reversedMinor: '0' })
    expect(items.some((n) => n.entityId === before || n.entityId === w.id.pay1)).toBe(false)
    const data = await receipt(items[0]!.id)
    expect(data).toMatchObject({
      receiptId: id,
      amountMinor: '5000',
      reversedMinor: '0',
      netMinor: '5000',
      method: 'cash',
    })
    expect(JSON.stringify(data)).not.toMatch(
      /Private staff note|PRIVATE-REFERENCE|guardian|accountId|note|reference/,
    )
    expect(
      await withTenant(
        w.db,
        await w.as('p1'),
        async (tx) => (await tx.query('SELECT id FROM payments')).rows,
      ),
    ).toEqual([])
    expect((await inbox('p3')).items.filter((n) => n.kind.startsWith('payment_'))).toEqual([])
    expect(await sqlState(receipt(items[0]!.id, 'p3'))).toBe('P0002')
    expect(await sqlState(receipt(items[0]!.id, 'admin'))).toBe('P0002')
  })
  it('shows live partial and full reversals on the original receipt and creates one correction per successful reversal', async () => {
    await choose()
    const id = await payment()
    await dispatch()
    const original = (await inbox()).items.find((n) => n.entityId === id)!
    await payment({ amount_minor: -2000, reverses_payment_id: id })
    await dispatch()
    await dispatch()
    expect(await receipt(original.id)).toMatchObject({
      amountMinor: '5000',
      reversedMinor: '2000',
      netMinor: '3000',
    })
    expect((await inbox()).items.filter((n) => n.kind === 'payment_reversed')).toHaveLength(1)
    await payment({ amount_minor: -3000, reverses_payment_id: id })
    await dispatch()
    expect(await receipt(original.id)).toMatchObject({ reversedMinor: '5000', netMinor: '0' })
    expect((await inbox()).items.filter((n) => n.kind === 'payment_reversed')).toHaveLength(2)
  })
  it('rechecks the chosen contact before dispatch, viewing, reading and receipt access', async () => {
    await choose()
    await payment()
    await dispatch()
    const id = (await inbox()).items.find((n) => n.kind === 'payment_received')!.id
    await payment()
    await withTenant(w.db, await w.as('admin'), (tx) =>
      tx.query('UPDATE learner_billing_contacts SET guardian_id=NULL'),
    )
    await dispatch()
    expect((await inbox()).items.filter((n) => n.kind.startsWith('payment_'))).toEqual([])
    expect(await sqlState(receipt(id))).toBe('P0002')
    expect(
      await sqlState(
        withTenant(w.db, await w.as('p1'), (tx) =>
          tx.query("SELECT app.notification_inbox('read',$1)", [id]),
        ),
      ),
    ).toBe('P0002')
  })
  it('honours billing opt-out and current family revocation without exposing a cached receipt', async () => {
    await choose()
    await payment()
    await dispatch()
    const id = (await inbox()).items.find((n) => n.kind === 'payment_received')!.id
    await withTenant(w.db, await w.as('p1'), (tx) =>
      insert(tx, 'notification_preferences', {
        organization_id: w.org.a,
        user_id: w.id.p1,
        billing: false,
      }),
    )
    expect(await sqlState(receipt(id))).toBe('P0002')
    await withTenant(w.db, await w.as('p1'), (tx) =>
      tx.query('UPDATE notification_preferences SET billing=true'),
    )
    expect((await receipt(id)).netMinor).toBe('5000')
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query(
        'UPDATE student_guardians SET active=false,is_primary=false,ended_at=now() WHERE student_id=$1 AND guardian_id=$2',
        [w.id.s1, w.id.g1],
      ),
    )
    expect(await sqlState(receipt(id))).toBe('P0002')
  })
  it('rolls back payment and event together when the financial operation fails', async () => {
    await choose()
    await expect(
      withTenant(w.db, adminCtx(w.org.a), async (tx) => {
        await insert(tx, 'payments', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          student_id: w.id.s1,
          income_type: 'tuition',
          amount_minor: 5000,
        })
        throw new Error('failed collection')
      }),
    ).rejects.toThrow('failed collection')
    await dispatch()
    expect((await inbox()).items.filter((n) => n.kind.startsWith('payment_'))).toEqual([])
  })
  it('rejects cross-organization and non-payment receipt identifiers', async () => {
    await choose()
    await payment()
    await dispatch()
    const all = (await inbox()).items
    expect(await sqlState(receipt(all.find((n) => n.kind === 'invoice_issued')!.id))).toBe('P0002')
    const id = all.find((n) => n.kind === 'payment_received')!.id
    expect(
      await sqlState(
        withTenant(w.db, { ...(await w.as('p1')), orgId: w.org.b }, (tx) =>
          tx.query("SELECT app.notification_inbox('receipt',$1)", [id]),
        ),
      ),
    ).toBe('42501')
  })
})
