import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { withTenant, type TenantContext } from '../src'
import { adminCtx, buildWorld, insert, sqlState as sqlStateOf, type World } from './world'

let w: World
const sqlState = (action: () => Promise<unknown>) => sqlStateOf(action())
beforeEach(async () => {
  w = await buildWorld()
})
afterEach(async () => w.close())
const dispatch = () =>
  withTenant(w.db, adminCtx(w.org.a), (tx) =>
    tx.query('SELECT app.dispatch_notification_events(100)'),
  )
const feed = async (key: string, action = 'list', id: string | null = null) =>
  withTenant(
    w.db,
    await w.as(key),
    async (tx) =>
      (
        await tx.query<{
          result: {
            items: {
              id: string
              kind: string
              entityId: string
              studentId: string
              outstandingMinor: string | null
            }[]
            unreadCount: number
          }
        }>('SELECT app.notification_inbox($1,$2) AS result', [action, id])
      ).rows[0]!.result,
  )
const site = () =>
  withTenant(w.db, adminCtx(w.org.a), (tx) =>
    insert(tx, 'site_enquiries', {
      organization_id: w.org.a,
      kind: 'contact',
      locale: 'ar',
      name: 'Private requester',
      phone_e164: '+201222222222',
      message: 'Private message',
    }),
  )
const homework = () =>
  withTenant(w.db, adminCtx(w.org.a), (tx) =>
    tx.query("UPDATE lms_lessons SET homework_text='Write the letter' WHERE id=$1", [
      w.id.lessonPub,
    ]),
  )
const chooseContact = async () =>
  withTenant(w.db, await w.as('admin'), (tx) =>
    insert(tx, 'learner_billing_contacts', {
      organization_id: w.org.a,
      learner_id: w.id.s1,
      guardian_id: w.id.g1,
    }),
  )

describe('operational notification boundaries', () => {
  it('creates a fresh unread occurrence on republishing without reviving the old receipt', async () => {
    await homework()
    await dispatch()
    const original = (await feed('p1')).items[0]!
    await feed('p1', 'read', original.id)
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query('UPDATE lms_lessons SET published=false WHERE id=$1', [w.id.lessonPub]),
    )
    expect((await feed('p1')).items).toEqual([])
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query('UPDATE lms_lessons SET published=true WHERE id=$1', [w.id.lessonPub]),
    )
    expect((await feed('p1')).items).toEqual([])
    await dispatch()
    const current = await feed('p1')
    expect(current.items).toHaveLength(1)
    expect(current.items[0]!.id).not.toBe(original.id)
    expect(current.unreadCount).toBe(1)
  })
  it('keeps old assignment and reminder receipts closed through an A-to-B-to-A homework edit', async () => {
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query(
        "UPDATE lms_lessons SET homework_text='Task A',homework_due_at=now()+interval '1 hour' WHERE id=$1",
        [w.id.lessonPub],
      ),
    )
    await withTenant(w.db, await w.as('admin'), (tx) =>
      insert(tx, 'organization_notification_settings', {
        organization_id: w.org.a,
        homework_reminders: true,
        send_hour: 0,
      }),
    )
    await dispatch()
    const original = (await feed('p1')).items
    expect(original).toHaveLength(2)
    await withTenant(w.db, adminCtx(w.org.a), async (tx) => {
      await tx.query("UPDATE lms_lessons SET homework_text='Task B' WHERE id=$1", [w.id.lessonPub])
      await tx.query("UPDATE lms_lessons SET homework_text='Task A' WHERE id=$1", [w.id.lessonPub])
    })
    expect((await feed('p1')).items).toEqual([])
    await dispatch()
    const current = (await feed('p1')).items
    expect(current).toHaveLength(2)
    expect(current.every((n) => !original.some((old) => old.id === n.id))).toBe(true)
    expect(current.filter((n) => n.kind === 'homework_reminder')).toHaveLength(1)
  })
  it('retains durable events, dispatches once under retries, and isolates readers and read actions', async () => {
    const id = await site()
    expect((await feed('admin')).items).toHaveLength(0)
    await Promise.all([dispatch(), dispatch()])
    await dispatch()
    const admin = await feed('admin')
    expect(admin.items).toHaveLength(1)
    expect(admin.items[0]!.entityId).toBe(id)
    expect(admin.unreadCount).toBe(1)
    for (const role of ['m1', 't1', 'p1']) expect((await feed(role)).items).toEqual([])
    expect(await sqlState(() => feed('p1', 'read', admin.items[0]!.id))).toBe('P0002')
    expect((await feed('admin', 'read', admin.items[0]!.id)).unreadCount).toBe(0)
    expect((await feed('admin', 'read', admin.items[0]!.id)).unreadCount).toBe(0)
    expect(JSON.stringify(admin)).not.toContain('Private')
  })
  it('never grants runtime raw inbox/event access or private recipient resolution', async () => {
    for (const query of ['SELECT 1 FROM notification_events', 'SELECT 1 FROM notification_inbox'])
      expect(
        await sqlState(async () => withTenant(w.db, await w.as('admin'), (tx) => tx.query(query))),
      ).toBe('42501')
    expect(
      await sqlState(async () =>
        withTenant(w.db, await w.as('p1'), (tx) =>
          tx.query('SELECT app.notification_family_link($1,$2)', [w.id.s1, w.id.g1]),
        ),
      ),
    ).toBe('42501')
    expect(
      await sqlState(async () =>
        withTenant(w.db, await w.as('admin'), (tx) =>
          tx.query('SELECT app.dispatch_notification_events(50)'),
        ),
      ),
    ).toBe('42501')
  })
  it('ignores draft homework, sends only to the current educational family, and hides stale or unpublished content', async () => {
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query("UPDATE lms_lessons SET homework_text='Draft secret' WHERE id=$1", [
        w.id.lessonDraft,
      ]),
    )
    await dispatch()
    expect((await feed('p1')).items).toEqual([])
    await homework()
    await dispatch()
    const parent = await feed('p1')
    expect(parent.items).toHaveLength(1)
    expect(parent.items[0]!.studentId).toBe(w.id.s1)
    expect((await feed('p2')).items).toEqual([])
    expect((await feed('p3')).items).toEqual([])
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query('UPDATE lms_lessons SET published=false WHERE id=$1', [w.id.lessonPub]),
    )
    expect((await feed('p1')).unreadCount).toBe(0)
  })
  it('rechecks family revocation and current account role without trusting stale session claims', async () => {
    await homework()
    await dispatch()
    expect((await feed('p1')).items).toHaveLength(1)
    const stale = await w.as('p1')
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query(
        'UPDATE student_guardians SET active=false,ended_at=now(),is_primary=false WHERE student_id=$1 AND guardian_id=$2',
        [w.id.s1, w.id.g1],
      ),
    )
    expect((await feed('p1')).items).toEqual([])
    expect(
      await sqlState(() =>
        withTenant(w.db, { ...stale, role: 'super_admin' }, (tx) =>
          tx.query('SELECT app.notification_inbox()'),
        ),
      ),
    ).toBe('42501')
  })
  it('does not disclose financial information until a current linked recipient is explicitly chosen', async () => {
    await chooseContact()
    await dispatch()
    const parent = await feed('p1'),
      invoice = parent.items.find((n) => n.kind === 'invoice_issued')!
    expect(invoice).toBeDefined()
    expect(invoice.outstandingMinor).toBe('50000')
    expect((await feed('p3')).items).toEqual([])
    expect(
      await withTenant(
        w.db,
        await w.as('p1'),
        async (tx) => (await tx.query('SELECT id FROM invoices')).rows,
      ),
    ).toEqual([])
    await withTenant(w.db, await w.as('admin'), (tx) =>
      tx.query('UPDATE learner_billing_contacts SET guardian_id=NULL WHERE learner_id=$1', [
        w.id.s1,
      ]),
    )
    expect((await feed('p1')).items).toEqual([])
  })
  it('rejects unrelated recipients and non-administrator configuration, including forged administrator claims', async () => {
    expect(
      await sqlState(async () =>
        withTenant(w.db, await w.as('admin'), (tx) =>
          insert(tx, 'learner_billing_contacts', {
            organization_id: w.org.a,
            learner_id: w.id.s1,
            guardian_id: w.id.g2,
          }),
        ),
      ),
    ).toBe('23514')
    const manager = await w.as('m1')
    await chooseContact()
    expect(
      await withTenant(
        w.db,
        { ...manager, role: 'super_admin' },
        async (tx) => (await tx.query('SELECT * FROM learner_billing_contacts')).rows,
      ),
    ).toEqual([])
    expect(
      await sqlState(() =>
        withTenant(w.db, manager, (tx) =>
          insert(tx, 'learner_billing_contacts', {
            organization_id: w.org.a,
            learner_id: w.id.s1,
            guardian_id: w.id.g1,
          }),
        ),
      ),
    ).toBe('42501')
    expect(
      await sqlState(() =>
        withTenant(w.db, { ...manager, role: 'super_admin' }, (tx) =>
          insert(tx, 'learner_billing_contacts', {
            organization_id: w.org.a,
            learner_id: w.id.s1,
            guardian_id: w.id.g1,
          }),
        ),
      ),
    ).toBe('42501')
  })
  it('stores personal opt-outs without modifying another person and removes disabled kinds from the counter', async () => {
    await site()
    await dispatch()
    await withTenant(w.db, await w.as('admin'), (tx) =>
      insert(tx, 'notification_preferences', {
        organization_id: w.org.a,
        user_id: w.id.admin,
        site_requests: false,
      }),
    )
    expect((await feed('admin')).unreadCount).toBe(0)
    expect(
      await sqlState(async () =>
        withTenant(w.db, await w.as('p1'), (tx) =>
          insert(tx, 'notification_preferences', { organization_id: w.org.a, user_id: w.id.admin }),
        ),
      ),
    ).toBe('42501')
  })
  it('creates no reminders by default, deduplicates configured schedules and cancels obsolete reminders after a credit', async () => {
    await chooseContact()
    await dispatch()
    expect((await feed('p1')).items.map((n) => n.kind)).toEqual(['invoice_issued'])
    await withTenant(w.db, await w.as('admin'), (tx) =>
      insert(tx, 'organization_notification_settings', {
        organization_id: w.org.a,
        billing_reminders: true,
        send_hour: 0,
      }),
    )
    await dispatch()
    await dispatch()
    expect((await feed('p1')).items.filter((n) => n.kind === 'invoice_reminder')).toHaveLength(1)
    await withTenant(w.db, await w.as('admin'), (tx) =>
      tx.query('UPDATE organization_notification_settings SET billing_reminders=false'),
    )
    expect((await feed('p1')).items.filter((n) => n.kind === 'invoice_reminder')).toHaveLength(0)
    await withTenant(w.db, adminCtx(w.org.a), async (tx) =>
      insert(tx, 'invoices', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        student_id: w.id.s1,
        fee_type: 'tuition',
        amount_minor: -50000,
        reverses_invoice_id: w.id.inv1,
        due_on: (await tx.query('SELECT app.organization_today()::text AS day')).rows[0]!.day,
      }),
    )
    expect((await feed('p1')).items).toEqual([])
  })
  it('rolls source writes and captured events back together', async () => {
    await expect(
      withTenant(w.db, adminCtx(w.org.a), async (tx) => {
        await insert(tx, 'site_enquiries', {
          organization_id: w.org.a,
          kind: 'visit',
          locale: 'ar',
          name: 'Rolled back',
          phone_e164: '+201222222223',
        })
        throw new Error('abort')
      }),
    ).rejects.toThrow('abort')
    await dispatch()
    expect((await feed('admin')).items).toEqual([])
  })
  it('cancels pending reminders after the administrator disables their schedule', async () => {
    await chooseContact()
    await dispatch()
    await site()
    await withTenant(w.db, await w.as('admin'), (tx) =>
      insert(tx, 'organization_notification_settings', {
        organization_id: w.org.a,
        billing_reminders: true,
        send_hour: 0,
      }),
    )
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query('SELECT app.dispatch_notification_events(1)'),
    )
    await withTenant(w.db, await w.as('admin'), (tx) =>
      tx.query('UPDATE organization_notification_settings SET billing_reminders=false'),
    )
    await dispatch()
    expect((await feed('p1')).items.filter((n) => n.kind === 'invoice_reminder')).toEqual([])
  })
  it('does not show another organization even when its identifier and user claims are supplied', async () => {
    await site()
    await dispatch()
    const ctx: TenantContext = { ...(await w.as('admin')), orgId: w.org.b }
    expect(
      await sqlState(() =>
        withTenant(w.db, ctx, (tx) => tx.query('SELECT app.notification_inbox()')),
      ),
    ).toBe('42501')
  })
})
