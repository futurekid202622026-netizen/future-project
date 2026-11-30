import { randomBytes, randomUUID } from 'node:crypto'
import { withTenant } from '@fk/db'
import {
  CSRF_HEADER,
  CSRF_VALUE,
  notificationFeedSchema,
  notificationReceiptSchema,
  notificationMeetingSchema,
} from '@fk/shared'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>,
  fx: Fixture,
  other: Fixture,
  admin: Actor,
  foreign: Actor,
  teacher: Actor,
  manager: Actor,
  classroom: string,
  subject: string
let ip = 0
beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  other = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  app.config.PUBLIC_ORGANIZATION_ID = fx.org
  admin = await actor(app, fx.id.admin!)
  foreign = await actor(app, other.id.admin!)
  teacher = await actor(app, fx.id.t1!)
  manager = await actor(app, fx.id.m1!)
  const cls = await admin.post('/classes', {
    branchId: fx.id.a1,
    name: 'Notification class',
    teacherIds: [fx.id.t1],
  })
  expect(cls.status).toBe(201)
  classroom = cls.body.id
  const sub = await admin.post(`/lms/classes/${classroom}/subjects`, {
    name: 'Notification subject',
  })
  expect(sub.status).toBe(201)
  subject = sub.body.id
})
afterAll(async () => app.close())
const dispatch = () =>
  withTenant(app.db, adminCtx(fx.org), (tx) =>
    tx.query('SELECT app.dispatch_notification_events(100)'),
  )
const submit = (body: object) =>
  request(app.app)
    .post('/api/public/enquiries')
    .set(CSRF_HEADER, CSRF_VALUE)
    .set('X-Forwarded-For', `198.51.100.${++ip}`)
    .send(body)
async function family() {
  const phone = `010${String(parseInt(randomBytes(4).toString('hex'), 16) % 100000000).padStart(8, '0')}`
  const student = await admin.post('/students', {
    name: `Notification child ${randomUUID()}`,
    dob: '2022-01-01',
    branchId: fx.id.a1,
    classId: classroom,
    enrollment: { consent: true, monthlyFeeMinor: 150000 },
    guardians: [{ name: 'Notification parent', phone, relation: 'mother', isPrimary: true }],
  })
  expect(student.status, JSON.stringify(student.body)).toBe(201)
  const gid = student.body.guardians[0].id as string
  const account = await admin.post(`/students/${student.body.id}/parent-account`, {
    guardianId: gid,
  })
  expect([200, 201]).toContain(account.status)
  const uid = await withTenant(
    app.db,
    adminCtx(fx.org),
    async (tx) =>
      (await tx.query<{ user_id: string }>('SELECT user_id FROM guardians WHERE id=$1', [gid]))
        .rows[0]!.user_id,
  )
  return { id: student.body.id as string, gid, parent: await actor(app, uid) }
}
const newLesson = (body: object = {}) =>
  admin.post(`/lms/subjects/${subject}/lessons`, {
    title: 'Homework notification',
    published: true,
    homeworkText: 'Write the letter',
    ...body,
  })

describe('in-app notification center', () => {
  it('requires authentication and rejects malformed filters or arbitrary recipient inputs', async () => {
    expect((await request(app.app).get('/api/notifications')).status).toBe(401)
    for (const query of ['kind=private', 'id=bad', 'limit=0', 'unread=1', 'userId=' + fx.id.admin])
      expect((await admin.get('/notifications?' + query)).status).toBe(400)
  })
  it('captures a saved website request without leaking the request body and supports a direct authorized link', async () => {
    expect(
      (
        await submit({
          kind: 'contact',
          name: 'Private name',
          phone: '01012223344',
          message: 'Private request body',
          consent: true,
        })
      ).status,
    ).toBe(202)
    await dispatch()
    const response = await admin.get('/notifications?kind=site')
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    expect(notificationFeedSchema.safeParse(response.body).success).toBe(true)
    const item = response.body.items[0]
    expect(item.kind).toBe('site_request')
    expect(response.headers['cache-control']).toBe('private, no-store')
    expect(JSON.stringify(response.body)).not.toContain('Private')
    const selected = await admin.get(`/cms/enquiries?id=${item.entityId}`)
    expect(selected.body.items).toHaveLength(1)
    expect(selected.body.items[0].message).toBe('Private request body')
    expect((await foreign.get('/notifications')).body.items).toEqual([])
    for (const who of [teacher, manager])
      expect((await who.get('/notifications')).body.items).toEqual([])
  })
  it('does not notify for honeypots or newsletter submissions and deduplicates dispatcher retries', async () => {
    const before = (await admin.get('/notifications')).body.items.length
    expect(
      (
        await submit({
          kind: 'visit',
          name: 'Bot',
          phone: '01012223344',
          consent: true,
          website: 'bot',
        })
      ).status,
    ).toBe(202)
    const body = { kind: 'newsletter', email: `${randomUUID()}@example.test`, consent: true }
    expect((await submit(body)).status).toBe(202)
    expect((await submit(body)).status).toBe(202)
    await dispatch()
    await dispatch()
    expect((await admin.get('/notifications')).body.items).toHaveLength(before)
  })
  it('marks only the current user, keeps read actions idempotent and supports global unread count and filtering', async () => {
    const all = await admin.get('/notifications'),
      id = all.body.items[0].id as string
    expect((await teacher.post(`/notifications/${id}/read`)).status).toBe(404)
    expect((await foreign.post(`/notifications/${id}/read`)).status).toBe(404)
    expect((await admin.post(`/notifications/${id}/read`)).status).toBe(204)
    expect((await admin.post(`/notifications/${id}/read`)).status).toBe(204)
    expect((await admin.get('/notifications?unread=true')).body.unreadCount).toBe(0)
    expect((await admin.post('/notifications/read-all')).status).toBe(204)
    expect((await admin.get(`/notifications?id=${id}`)).body.items).toHaveLength(1)
  })
  it('saves personal preferences and removes disabled categories without granting another user access', async () => {
    const prefs = {
      siteRequests: false,
      homework: true,
      billing: true,
      meetings: true,
      registrations: true,
      announcements: true,
      timetable: true,
      attendance: true,
      evaluations: true,
      pickup: true,
    }
    expect((await admin.put('/notifications/preferences', prefs)).body).toEqual(prefs)
    expect((await admin.get('/notifications')).body.items).toEqual([])
    expect(
      (await teacher.put('/notifications/preferences', { ...prefs, userId: fx.id.admin })).status,
    ).toBe(400)
    expect(
      (await admin.put('/notifications/preferences', { ...prefs, siteRequests: true })).status,
    ).toBe(200)
  })
  it('notifies only a published homework recipient, links the correct child, and withdraws access after revocation', async () => {
    const f = await family(),
      draft = await newLesson({ published: false })
    expect(draft.status).toBe(201)
    await dispatch()
    expect((await f.parent.get('/notifications')).body.items).toEqual([])
    const published = await newLesson()
    expect(published.status).toBe(201)
    await dispatch()
    const inbox = (await f.parent.get('/notifications')).body
    expect(inbox.items).toHaveLength(1)
    expect(inbox.items[0]).toMatchObject({
      kind: 'homework_published',
      entityId: published.body.id,
      studentId: f.id,
    })
    expect((await f.parent.get(`/portal/lessons/${published.body.id}`)).status).toBe(200)
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        'UPDATE student_guardians SET active=false,is_primary=false,ended_at=now() WHERE student_id=$1 AND guardian_id=$2',
        [f.id, f.gid],
      ),
    )
    expect((await f.parent.get('/notifications')).body.items).toEqual([])
    expect((await f.parent.post(`/notifications/${inbox.items[0].id}/read`)).status).toBe(404)
  })
  it('deduplicates unchanged homework and replaces the visible source version after a material change', async () => {
    const f = await family(),
      lesson = await newLesson()
    await dispatch()
    const before = (await f.parent.get('/notifications')).body.items.length
    expect(
      (await admin.patch(`/lms/lessons/${lesson.body.id}`, { homeworkText: 'Write the letter' }))
        .status,
    ).toBe(200)
    await dispatch()
    expect((await f.parent.get('/notifications')).body.items).toHaveLength(before)
    expect(
      (await admin.patch(`/lms/lessons/${lesson.body.id}`, { homeworkText: 'A different task' }))
        .status,
    ).toBe(200)
    await dispatch()
    const items = (await f.parent.get('/notifications')).body.items.filter(
      (n: { entityId: string }) => n.entityId === lesson.body.id,
    )
    expect(items).toHaveLength(1)
    expect(items[0].kind).toBe('homework_changed')
  })
  it('requires an explicit current billing contact, preserves revision conflicts and limits financial details to that parent', async () => {
    const f = await family(),
      otherFamily = await family(),
      path = `/notifications/billing-contacts/${f.id}`
    const current = await admin.get(path)
    expect(current.status).toBe(200)
    expect(current.body).toMatchObject({ guardianId: null, revision: '0' })
    expect((await teacher.get(path)).status).toBe(403)
    expect((await manager.put(path, { guardianId: f.gid, expectedRevision: '0' })).status).toBe(403)
    expect(
      (await admin.put(path, { guardianId: otherFamily.gid, expectedRevision: '0' })).status,
    ).toBe(409)
    const saved = await admin.put(path, { guardianId: f.gid, expectedRevision: '0' })
    expect(saved.status, JSON.stringify(saved.body)).toBe(200)
    expect(saved.body.revision).toBe('1')
    expect((await admin.put(path, { guardianId: null, expectedRevision: '0' })).status).toBe(409)
    const today = await withTenant(
      app.db,
      adminCtx(fx.org),
      async (tx) =>
        (await tx.query<{ day: string }>('SELECT app.organization_today()::text AS day')).rows[0]!
          .day,
    )
    const invoice = await admin.post('/finance/invoices', {
      studentId: f.id,
      feeType: 'tuition',
      amountMinor: 125000,
      dueOn: today,
    })
    expect(invoice.status).toBe(201)
    await dispatch()
    const inbox = (await f.parent.get('/notifications?kind=billing')).body
    expect(inbox.items).toHaveLength(1)
    expect(inbox.items[0]).toMatchObject({
      kind: 'invoice_issued',
      entityId: invoice.body.id,
      outstandingMinor: '125000',
      studentId: f.id,
    })
    expect((await otherFamily.parent.get('/notifications?kind=billing')).body.items).toEqual([])
    expect((await f.parent.get('/finance/invoices')).status).toBe(403)
    expect((await admin.put(path, { guardianId: null, expectedRevision: '1' })).status).toBe(200)
    expect((await f.parent.get('/notifications?kind=billing')).body.items).toEqual([])
  })
  it('confirms a committed collection once, exposes only its bounded receipt and refreshes reversals and revocation', async () => {
    const f = await family(),
      otherFamily = await family()
    expect(
      (
        await admin.put(`/notifications/billing-contacts/${f.id}`, {
          guardianId: f.gid,
          expectedRevision: '0',
        })
      ).status,
    ).toBe(200)
    const invoice = await admin.post('/finance/invoices', {
      studentId: f.id,
      feeType: 'tuition',
      amountMinor: 25000,
      dueOn: '2030-01-01',
    })
    expect(invoice.status).toBe(201)
    const data = {
      studentId: f.id,
      incomeType: 'tuition',
      method: 'cash',
      amountMinor: 25000,
      note: 'Private cashier notes',
      reference: 'PRIVATE-CASH-REF',
      allocations: [{ invoiceId: invoice.body.id, amountMinor: 25000 }],
    }
    const key = randomUUID()
    const payment = await admin.post('/finance/payments', data).set('Idempotency-Key', key)
    expect(payment.status, JSON.stringify(payment.body)).toBe(201)
    const replay = await admin.post('/finance/payments', data).set('Idempotency-Key', key)
    expect(replay.body.id).toBe(payment.body.id)
    await dispatch()
    await dispatch()
    const feed = await f.parent.get('/notifications?kind=billing')
    expect(notificationFeedSchema.safeParse(feed.body).success).toBe(true)
    expect(feed.body.items).toHaveLength(1)
    const item = feed.body.items[0]
    expect(item).toMatchObject({ kind: 'payment_received', paidMinor: '25000', reversedMinor: '0' })
    const path = `/notifications/${item.id}/receipt`
    const receipt = await f.parent.get(path)
    expect(receipt.status, JSON.stringify(receipt.body)).toBe(200)
    expect(notificationReceiptSchema.safeParse(receipt.body).success).toBe(true)
    expect(receipt.headers['cache-control']).toBe('private, no-store')
    expect(JSON.stringify(receipt.body)).not.toMatch(
      /Private cashier|PRIVATE-CASH-REF|accountId|reference|note/,
    )
    for (const who of [otherFamily.parent, teacher, manager, admin, foreign])
      expect((await who.get(path)).status).toBe(404)
    expect((await f.parent.get(`/finance/payments/${payment.body.id}/receipt`)).status).toBe(403)
    expect((await f.parent.get(`/notifications/${payment.body.id}/receipt`)).status).toBe(404)
    const reversed = await admin.post(`/finance/payments/${payment.body.id}/reverse`, {
      amountMinor: 10000,
      reason: 'Private correction reason',
    })
    expect(reversed.status, JSON.stringify(reversed.body)).toBe(201)
    await dispatch()
    expect((await f.parent.get(path)).body).toMatchObject({
      reversedMinor: '10000',
      netMinor: '15000',
    })
    expect(
      (await f.parent.get('/notifications?kind=billing')).body.items.filter(
        (n: { kind: string }) => n.kind === 'payment_reversed',
      ),
    ).toHaveLength(1)
    expect(
      (
        await admin.put(`/notifications/billing-contacts/${f.id}`, {
          guardianId: null,
          expectedRevision: '1',
        })
      ).status,
    ).toBe(200)
    expect((await f.parent.get(path)).status).toBe(404)
  })
  it('opens current branch meeting notifications and replaces them on change and cancellation without leaking the room', async () => {
    const f = await family(),
      otherFamily = await family()
    const created = await admin.post('/meetings', {
      branchId: fx.id.a1,
      title: 'Notification meeting',
      audience: 'parents',
      startsAt: new Date(Date.now() + 172800000).toISOString(),
      meetingUrl: 'https://example.test/private-room',
      notes: 'Meeting joining instructions',
    })
    expect(created.status, JSON.stringify(created.body)).toBe(201)
    await dispatch()
    await dispatch()
    const feed = await f.parent.get('/notifications?kind=meetings')
    expect(feed.body.items).toHaveLength(1)
    const old = feed.body.items[0]
    expect(old.kind).toBe('meeting_created')
    expect((await teacher.get('/notifications?kind=meetings')).body.items).toEqual([])
    expect((await foreign.get('/notifications?kind=meetings')).body.items).toEqual([])
    expect((await otherFamily.parent.get(`/notifications/${old.id}/meeting`)).status).toBe(404)
    const detail = await f.parent.get(`/notifications/${old.id}/meeting`)
    expect(detail.status).toBe(200)
    expect(notificationMeetingSchema.safeParse(detail.body).success).toBe(true)
    expect(detail.body.meetingUrl).toBe('https://example.test/private-room')
    expect(detail.headers['cache-control']).toBe('private, no-store')
    const changed = await admin.patch(`/meetings/${created.body.id}`, {
      startsAt: new Date(Date.now() + 259200000).toISOString(),
      meetingUrl: 'https://example.test/changed-room',
    })
    expect(changed.status).toBe(200)
    await dispatch()
    expect((await f.parent.get(`/notifications/${old.id}/meeting`)).status).toBe(404)
    const current = (await f.parent.get('/notifications?kind=meetings')).body.items[0]
    expect(current.kind).toBe('meeting_changed')
    expect((await f.parent.get(`/notifications/${current.id}/meeting`)).body.meetingUrl).toBe(
      'https://example.test/changed-room',
    )
    expect((await admin.delete(`/meetings/${created.body.id}`)).status).toBe(204)
    await dispatch()
    expect((await f.parent.get(`/notifications/${current.id}/meeting`)).status).toBe(404)
    const cancelled = (await f.parent.get('/notifications?kind=meetings')).body.items[0]
    expect(cancelled.kind).toBe('meeting_cancelled')
    expect((await f.parent.get(`/notifications/${cancelled.id}/meeting`)).body).toMatchObject({
      status: 'cancelled',
      meetingUrl: null,
      notes: '',
    })
    expect(
      (await f.parent.get('/portal/meetings')).body.items.some(
        (m: { id: string }) => m.id === created.body.id,
      ),
    ).toBe(false)
    expect(
      (
        await f.parent.put('/notifications/preferences', {
          siteRequests: true,
          homework: true,
          billing: true,
          meetings: false,
        })
      ).status,
    ).toBe(200)
    expect((await f.parent.get(`/notifications/${cancelled.id}/meeting`)).status).toBe(404)
    expect((await f.parent.get('/notifications?kind=meetings')).body.items).toEqual([])
  })
  it('starts with reminders disabled, protects schedule editing and rejects stale settings', async () => {
    const defaults = await admin.get('/notifications/schedule')
    expect(defaults.body).toMatchObject({
      billingReminders: false,
      homeworkReminders: false,
      meetingReminders: false,
      meetingHours: 24,
      sessionReminders: false,
      sessionHours: 24,
      expectedRevision: '0',
    })
    expect((await teacher.get('/notifications/schedule')).status).toBe(403)
    const saved = await admin.put('/notifications/schedule', {
      ...defaults.body,
      billingReminders: true,
      meetingReminders: true,
      meetingHours: 2,
      sessionReminders: true,
      sessionHours: 3,
      daysBefore: 2,
      sendHour: 0,
    })
    expect(saved.status, JSON.stringify(saved.body)).toBe(200)
    expect(saved.body.expectedRevision).toBe('1')
    expect(saved.body).toMatchObject({
      meetingReminders: true,
      meetingHours: 2,
      sessionReminders: true,
      sessionHours: 3,
    })
    const legacyEdit = await admin.put('/notifications/schedule', {
      billingReminders: true,
      daysBefore: 4,
      overdueDays: 7,
      homeworkReminders: false,
      homeworkHours: 24,
      sendHour: 9,
      expectedRevision: '1',
    })
    expect(legacyEdit.status).toBe(200)
    expect(legacyEdit.body).toMatchObject({
      daysBefore: 4,
      meetingReminders: true,
      meetingHours: 2,
      sessionReminders: true,
      sessionHours: 3,
    })
    expect((await admin.put('/notifications/schedule', defaults.body)).status).toBe(409)
    expect(
      (await admin.put('/notifications/schedule', { ...legacyEdit.body, sessionHours: 169 }))
        .status,
    ).toBe(400)
  })
  it('provides administrator-only aggregate outbox status without returning event payloads', async () => {
    expect((await manager.get('/notifications/status')).status).toBe(403)
    const response = await admin.get('/notifications/status')
    expect(response.status).toBe(200)
    expect(Object.keys(response.body).sort()).toEqual([
      'lastDispatchedAt',
      'oldestPendingAt',
      'pendingEvents',
    ])
  })
})
