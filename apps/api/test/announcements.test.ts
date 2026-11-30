import { withTenant } from '@fk/db'
import { announcementSchema, notificationAnnouncementSchema } from '@fk/shared'
import { beforeAll, afterAll, describe, it, expect } from 'vitest'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'
let app: ReturnType<typeof buildApp>,
  fx: Fixture,
  other: Fixture,
  admin: Actor,
  teacher: Actor,
  manager: Actor,
  foreign: Actor
beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  other = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  admin = await actor(app, fx.id.admin!)
  teacher = await actor(app, fx.id.t1!)
  manager = await actor(app, fx.id.m1!)
  foreign = await actor(app, other.id.admin!)
})
afterAll(async () => app.close())
const draft = () => ({
  branchId: fx.id.a1,
  targetKind: 'branch',
  classId: null,
  groupId: null,
  audience: 'staff',
  title: 'إعلان إداري',
  body: 'نص الإعلان المعتمد',
})
const dispatch = () =>
  withTenant(app.db, adminCtx(fx.org), (tx) =>
    tx.query('SELECT app.dispatch_notification_events(100)'),
  )
describe('announcement draft, review and publication API', () => {
  it('requires management authority, validates scope and isolates organizations', async () => {
    for (const who of [teacher, manager]) {
      expect((await who.get('/announcements')).status).toBe(403)
      expect((await who.post('/announcements', draft())).status).toBe(403)
    }
    expect((await admin.post('/announcements', { ...draft(), targetKind: 'class' })).status).toBe(
      400,
    )
    expect((await admin.post('/announcements', { ...draft(), branchId: other.id.a1 })).status).toBe(
      422,
    )
    const saved = await admin.post('/announcements', draft())
    expect(saved.status, JSON.stringify(saved.body)).toBe(201)
    expect(announcementSchema.safeParse(saved.body).success).toBe(true)
    expect((await foreign.get(`/announcements/${saved.body.id}`)).status).toBe(404)
    expect((await admin.get(`/announcements/targets?branchId=${fx.id.a1}&kind=class`)).status).toBe(
      200,
    )
  })
  it('publishes only the saved revision, retries idempotently, opens own inbox detail, and withdraws it', async () => {
    const saved = await admin.post('/announcements', draft()),
      id = saved.body.id as string
    expect(saved.status).toBe(201)
    await dispatch()
    expect((await teacher.get('/notifications?kind=announcements')).body.items).toEqual([])
    const edited = await admin.put(`/announcements/${id}`, {
      ...draft(),
      body: 'النص بعد المراجعة',
      expectedRevision: '1',
    })
    expect(edited.status).toBe(200)
    expect(edited.body.revision).toBe('2')
    expect(
      (await admin.post(`/announcements/${id}/publish`, { expectedRevision: '1' })).status,
    ).toBe(409)
    expect(
      (
        await admin.post(`/announcements/${id}/publish`, {
          expectedRevision: '2',
          title: 'غير معتمد',
        })
      ).status,
    ).toBe(400)
    for (let i = 0; i < 2; i++)
      expect(
        (await admin.post(`/announcements/${id}/publish`, { expectedRevision: '2' })).body,
      ).toMatchObject({ status: 'published', revision: '3' })
    await dispatch()
    await dispatch()
    const feed = await teacher.get('/notifications?kind=announcements')
    expect(feed.body.items).toHaveLength(1)
    const nid = feed.body.items[0].id as string
    const detail = await teacher.get(`/notifications/${nid}/announcement`)
    expect(detail.status, JSON.stringify(detail.body)).toBe(200)
    expect(notificationAnnouncementSchema.safeParse(detail.body).success).toBe(true)
    expect(detail.body.body).toBe('النص بعد المراجعة')
    expect(detail.headers['cache-control']).toBe('private, no-store')
    expect((await admin.get(`/notifications/${nid}/announcement`)).status).toBe(404)
    expect(
      (await admin.put(`/announcements/${id}`, { ...draft(), expectedRevision: '3' })).status,
    ).toBe(409)
    expect(
      (await admin.post(`/announcements/${id}/withdraw`, { expectedRevision: '2' })).status,
    ).toBe(409)
    for (let i = 0; i < 2; i++)
      expect(
        (await admin.post(`/announcements/${id}/withdraw`, { expectedRevision: '3' })).body,
      ).toMatchObject({ status: 'withdrawn', revision: '4' })
    expect((await teacher.get(`/notifications/${nid}/announcement`)).status).toBe(404)
    expect((await teacher.get('/notifications?kind=announcements')).body.items).toEqual([])
    expect(
      (await admin.get('/announcements?status=withdrawn')).body.items.map(
        (r: { id: string }) => r.id,
      ),
    ).toContain(id)
  })
})
