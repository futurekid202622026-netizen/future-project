import { withTenant } from '@fk/db'
import { timetableManagedSchema, timetableFeedSchema, notificationSessionSchema } from '@fk/shared'
import { beforeAll, afterAll, describe, it, expect } from 'vitest'
import { seedFixture, adminCtx, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'
let app: ReturnType<typeof buildApp>,
  fx: Fixture,
  other: Fixture,
  admin: Actor,
  teacher: Actor,
  foreign: Actor,
  cls: string
beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  other = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  admin = await actor(app, fx.id.admin!)
  teacher = await actor(app, fx.id.t1!)
  foreign = await actor(app, other.id.admin!)
  const c = await admin.post('/classes', {
    branchId: fx.id.a1,
    name: 'Timetable API class',
    teacherIds: [fx.id.t1],
  })
  expect(c.status).toBe(201)
  cls = c.body.id
})
afterAll(async () => app.close())
const body = () => ({
  branchId: fx.id.a1,
  targetKind: 'class',
  classId: cls,
  groupId: null,
  teacherId: fx.id.t1,
  title: 'حصة API',
  startsAt: '2030-01-01T08:00:00Z',
  endsAt: '2030-01-01T09:00:00Z',
})
const dispatch = () =>
  withTenant(app.db, adminCtx(fx.org), (tx) =>
    tx.query('SELECT app.dispatch_notification_events(100)'),
  )
describe('timetable resource and reviewed transitions', () => {
  it('limits management, validates teacher scope, and retains tenant isolation', async () => {
    expect((await teacher.get('/timetable/manage')).status).toBe(200)
    expect((await teacher.post('/timetable/manage', body())).status).toBe(403)
    expect(
      (await admin.post('/timetable/manage', { ...body(), endsAt: body().startsAt })).status,
    ).toBe(400)
    expect(
      (await admin.post('/timetable/manage', { ...body(), teacherId: other.id.t1 })).status,
    ).toBe(422)
    const r = await admin.post('/timetable/manage', body())
    expect(r.status, JSON.stringify(r.body)).toBe(201)
    expect(timetableManagedSchema.safeParse(r.body).success).toBe(true)
    expect((await foreign.get(`/timetable/manage/${r.body.id}`)).status).toBe(404)
    const choices = await admin.get(
      `/timetable/manage/teachers?branchId=${fx.id.a1}&classId=${cls}&startsAt=${encodeURIComponent(body().startsAt)}&endsAt=${encodeURIComponent(body().endsAt)}`,
    )
    expect(choices.status).toBe(200)
    expect(choices.body.items.map((i: { id: string }) => i.id)).toContain(fx.id.t1)
  })
  it('reviews a saved revision, supersedes changed notices and preserves cancellation history', async () => {
    const r = await admin.post('/timetable/manage', body()),
      id = r.body.id as string
    expect(r.status).toBe(201)
    await dispatch()
    expect((await teacher.get('/notifications?kind=timetable')).body.items).toEqual([])
    expect(
      (
        await admin.post(`/timetable/manage/${id}/publish`, {
          expectedRevision: '1',
          title: 'Unreviewed',
        })
      ).status,
    ).toBe(400)
    for (let i = 0; i < 2; i++)
      expect(
        (await admin.post(`/timetable/manage/${id}/publish`, { expectedRevision: '1' })).body,
      ).toMatchObject({ status: 'scheduled', revision: '2' })
    await dispatch()
    const first = (await teacher.get('/notifications?kind=timetable')).body.items[0].id as string
    const d = await teacher.get(`/notifications/${first}/session`)
    expect(d.status).toBe(200)
    expect(notificationSessionSchema.safeParse(d.body).success).toBe(true)
    const changed = {
      ...body(),
      startsAt: '2030-01-01T10:00:00Z',
      endsAt: '2030-01-01T11:00:00Z',
      expectedRevision: '2',
    }
    expect((await admin.put(`/timetable/manage/${id}`, changed)).body.revision).toBe('3')
    expect((await admin.put(`/timetable/manage/${id}`, changed)).status).toBe(409)
    expect((await teacher.get(`/notifications/${first}/session`)).status).toBe(404)
    await dispatch()
    const feed = await teacher.get('/timetable?weekOf=2030-01-01')
    expect(feed.status).toBe(200)
    expect(timetableFeedSchema.safeParse(feed.body).success).toBe(true)
    expect(feed.body.items[0].previousStartsAt).not.toBeNull()
    for (let i = 0; i < 2; i++)
      expect(
        (await admin.post(`/timetable/manage/${id}/cancel`, { expectedRevision: '3' })).body,
      ).toMatchObject({ status: 'cancelled', revision: '4' })
    await dispatch()
    expect((await teacher.get('/notifications?kind=timetable')).body.items[0].kind).toBe(
      'session_cancelled',
    )
    expect((await admin.get(`/timetable/manage/${id}/history`)).body.items).toHaveLength(4)
    expect((await teacher.get(`/timetable/manage/${id}/history`)).status).toBe(200)
  })
  it('serializes concurrent approval so a teacher or class cannot have overlapping sessions', async () => {
    const b = { ...body(), startsAt: '2030-01-02T08:00:00Z', endsAt: '2030-01-02T09:00:00Z' }
    const a = await admin.post('/timetable/manage', b),
      c = await admin.post('/timetable/manage', b)
    expect(a.status).toBe(201)
    expect(c.status).toBe(201)
    const results = await Promise.all([
      admin.post(`/timetable/manage/${a.body.id}/publish`, { expectedRevision: '1' }),
      admin.post(`/timetable/manage/${c.body.id}/publish`, { expectedRevision: '1' }),
    ])
    expect(results.map((r) => r.status).sort()).toEqual([200, 422])
  })
})
