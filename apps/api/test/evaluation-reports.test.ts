import { randomUUID, randomBytes } from 'node:crypto'
import { withTenant } from '@fk/db'
import { beforeAll, afterAll, it, expect } from 'vitest'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'
let app: ReturnType<typeof buildApp>,
  fx: Fixture,
  admin: Actor,
  teacher: Actor,
  cls: string,
  day: string
beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  admin = await actor(app, fx.id.admin!)
  teacher = await actor(app, fx.id.t1!)
  const c = await admin.post('/classes', {
    branchId: fx.id.a1,
    name: 'Evaluation reports class',
    teacherIds: [fx.id.t1],
  })
  expect(c.status).toBe(201)
  cls = c.body.id
  day = await withTenant(
    app.db,
    adminCtx(fx.org),
    async (tx) => (await tx.query('SELECT app.organization_today()::text AS day')).rows[0]!.day,
  )
})
afterAll(async () => app.close())
async function family() {
  const child = await admin.post('/students', {
    name: `Attendance ${randomUUID()}`,
    dob: '2022-01-01',
    branchId: fx.id.a1,
    classId: cls,
    enrollment: { consent: true },
    guardians: [
      {
        name: 'Evaluation parent',
        phone: `010${String(parseInt(randomBytes(4).toString('hex'), 16) % 100000000).padStart(8, '0')}`,
        relation: 'mother',
        isPrimary: true,
      },
    ],
  })
  expect(child.status, JSON.stringify(child.body)).toBe(201)
  const parent = await admin.post(`/students/${child.body.id}/parent-account`, {
    guardianId: child.body.guardians[0].id,
  })
  expect([200, 201]).toContain(parent.status)
  const uid = await withTenant(
    app.db,
    adminCtx(fx.org),
    async (tx) =>
      (await tx.query('SELECT user_id FROM guardians WHERE id=$1', [child.body.guardians[0].id]))
        .rows[0]!.user_id,
  )
  return { id: child.body.id as string, parent: await actor(app, uid) }
}
const dispatch = () =>
  withTenant(app.db, adminCtx(fx.org), (tx) =>
    tx.query('SELECT app.dispatch_notification_events(100)'),
  )

const review = (body: Record<string, unknown>) => ({
  expectedFingerprint: body.fingerprint,
  expectedPublishedReportId: body.publishedReportId,
  expectedPublicationRevision: body.publicationRevision,
})
const draft = (id: string, score = 3) =>
  teacher.put(`/evaluations/students/${id}/months/${day.slice(0, 7)}-01`, {
    criteria: [{ name: 'Language', score, note: 'ملاحظة للأسرة بعد المراجعة' }],
    overallNote: 'Monthly progress',
  })
it('publishes reviewed snapshots only, delivers once, keeps drafts separate and protects other families', async () => {
  const f = await family(),
    other = await family()
  const saved = await draft(f.id)
  expect(saved.status, JSON.stringify(saved.body)).toBe(200)
  expect((await f.parent.get(`/portal/children/${f.id}/evaluations`)).body.items).toEqual([])
  expect(
    (await teacher.post(`/evaluations/${saved.body.id}/publish`, review(saved.body))).status,
  ).toBe(403)
  const result = await admin.post(`/evaluations/${saved.body.id}/publish`, review(saved.body))
  expect(result.status, JSON.stringify(result.body)).toBe(200)
  expect(
    (await admin.post(`/evaluations/${saved.body.id}/publish`, review(saved.body))).body.id,
  ).toBe(result.body.id)
  const ownManager = await actor(app, fx.id.m1!)
  const otherManager = await actor(app, fx.id.m2!)
  const auditPath = `/audit?action=evaluation.publish&entityId=${saved.body.id}`
  const audit = await ownManager.get(auditPath)
  expect(audit.status).toBe(200)
  expect(audit.body.items).toEqual([
    expect.objectContaining({
      actorUserId: fx.id.admin,
      branchId: fx.id.a1,
      before: { published: false },
      after: { id: result.body.id, published: true, withdrawn: false },
    }),
  ])
  expect((await otherManager.get(auditPath)).body.items).toEqual([])
  expect((await teacher.get(auditPath)).status).toBe(403)
  await dispatch()
  await dispatch()
  let feed = await f.parent.get('/notifications?kind=evaluations')
  expect(feed.status, JSON.stringify(feed.body)).toBe(200)
  expect(feed.body.items).toHaveLength(1)
  const notice = feed.body.items[0].id,
    report = await f.parent.get(`/notifications/${notice}/evaluation`)
  expect(report.status, JSON.stringify(report.body)).toBe(200)
  expect(report.body.averageScore).toBe(3)
  expect(report.body.evaluatedByName).toBeUndefined()
  expect((await other.parent.get(`/notifications/${notice}/evaluation`)).status).toBe(404)
  expect((await other.parent.get(`/portal/evaluations/${result.body.id}`)).status).toBe(404)
  const edited = await draft(f.id, 5)
  expect(edited.status).toBe(200)
  expect((await f.parent.get(`/portal/evaluations/${result.body.id}`)).body.averageScore).toBe(3)
  expect(
    (await admin.post(`/evaluations/${saved.body.id}/publish`, review(saved.body))).status,
  ).toBe(409)
  expect(
    (await admin.post(`/evaluations/${saved.body.id}/publish`, review(edited.body))).status,
  ).toBe(200)
  await dispatch()
  feed = await f.parent.get('/notifications?kind=evaluations')
  expect(feed.body.items).toHaveLength(1)
  expect(feed.body.items[0].kind).toBe('evaluation_changed')
  expect((await f.parent.get(`/notifications/${notice}/evaluation`)).status).toBe(404)
  expect((await f.parent.get(`/portal/evaluations/${result.body.id}`)).status).toBe(404)
  const prefs = (await f.parent.get('/notifications/preferences')).body
  expect(
    (await f.parent.put('/notifications/preferences', { ...prefs, evaluations: false })).status,
  ).toBe(200)
  expect((await f.parent.get('/notifications?kind=evaluations')).body.items).toEqual([])
  const published = (await f.parent.get(`/portal/children/${f.id}/evaluations`)).body.items
  expect(published[0].averageScore).toBe(5)
})
it('withdraws family access and rejects stale publication commands and another role', async () => {
  const f = await family(),
    saved = await draft(f.id),
    url = `/evaluations/${saved.body.id}`
  const old = review(saved.body)
  expect((await admin.post(url + '/publish', old)).status).toBe(200)
  await dispatch()
  const notice = (await f.parent.get('/notifications?kind=evaluations')).body.items[0].id
  const latest = (await admin.get(url)).body
  expect((await f.parent.post(url + '/withdraw', review(latest))).status).toBe(403)
  expect((await admin.post(url + '/withdraw', review(latest))).status).toBe(200)
  expect((await admin.post(url + '/publish', old)).status).toBe(409)
  expect((await f.parent.get(`/notifications/${notice}/evaluation`)).status).toBe(404)
  expect((await f.parent.get(`/portal/children/${f.id}/evaluations`)).body.items).toEqual([])
  const fresh = (await admin.get(url)).body
  expect((await admin.post(url + '/publish', review(fresh))).status).toBe(200)
})
