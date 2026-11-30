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
    name: 'Attendance notice class',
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
        name: 'Attendance parent',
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
const save = (id: string, status: string) =>
  teacher.put(`/attendance/classes/${cls}/days/${day}`, {
    records: [{ studentId: id, status, note: 'private teacher note' }],
  })
it('notifies actual arrival and idempotent explicit checkout without opening another family', async () => {
  const f = await family(),
    other = await family()
  expect((await save(f.id, 'present')).status).toBe(200)
  await dispatch()
  await dispatch()
  let notices = await f.parent.get('/notifications?kind=attendance')
  expect(notices.status, JSON.stringify(notices.body)).toBe(200)
  expect(notices.body.items.map((n: { kind: string }) => n.kind)).toEqual(['attendance_arrived'])
  const notice = notices.body.items[0].id
  const detail = await f.parent.get(`/notifications/${notice}/attendance`)
  expect(detail.status, JSON.stringify(detail.body)).toBe(200)
  expect(detail.body.note).toBeUndefined()
  expect((await other.parent.get(`/notifications/${notice}/attendance`)).status).toBe(404)
  const roster = await teacher.get(`/attendance/roster?classId=${cls}&date=${day}`),
    baseline = roster.body.roster.find(
      (r: { studentId: string }) => r.studentId === f.id,
    ).attendance
  const url = `/attendance/students/${f.id}/days/${day}/checkout`
  expect((await f.parent.post(url, { expectedAttendance: baseline })).status).toBe(403)
  const out = await teacher.post(url, { expectedAttendance: baseline })
  expect(out.status, JSON.stringify(out.body)).toBe(200)
  const repeated = await teacher.post(url, { expectedAttendance: baseline })
  expect(repeated.status).toBe(200)
  expect(repeated.body.checkOut).toBe(out.body.checkOut)
  expect(
    (await teacher.post(url, { expectedAttendance: { ...baseline, note: 'stale' } })).status,
  ).toBe(409)
  await dispatch()
  await dispatch()
  notices = await f.parent.get('/notifications?kind=attendance')
  expect(notices.body.items.map((n: { kind: string }) => n.kind).sort()).toEqual([
    'attendance_arrived',
    'attendance_departed',
  ])
  const prefs = await f.parent.get('/notifications/preferences')
  expect(
    (await f.parent.put('/notifications/preferences', { ...prefs.body, attendance: false })).status,
  ).toBe(200)
  expect((await f.parent.get('/notifications?kind=attendance')).body.items).toEqual([])
})
it('requires a complete saved review and fresh fingerprint before explicit absence notification', async () => {
  const f = await family()
  expect((await save(f.id, 'absent')).status).toBe(200)
  await dispatch()
  expect((await f.parent.get('/notifications?kind=attendance')).body.items).toEqual([])
  const url = `/attendance/classes/${cls}/days/${day}`
  expect((await teacher.get(url + '/absence-review')).status).toBe(403)
  const incomplete = await admin.get(url + '/absence-review')
  expect(incomplete.status).toBe(200)
  expect(incomplete.body.missingCount).toBeGreaterThan(0)
  expect(
    (
      await admin.post(url + '/approve-absence', {
        expectedFingerprint: incomplete.body.fingerprint,
      })
    ).status,
  ).toBe(400)
  const roster = await admin.get(`/attendance/roster?classId=${cls}&date=${day}`)
  const blanks = roster.body.roster
    .filter((r: { attendance: unknown }) => !r.attendance)
    .map((r: { studentId: string }) => ({ studentId: r.studentId, status: 'present', note: '' }))
  expect((await admin.put(url, { records: blanks })).status).toBe(200)
  const review = await admin.get(url + '/absence-review')
  expect(review.body.missingCount).toBe(0)
  expect(
    (
      await admin.post(url + '/approve-absence', {
        expectedFingerprint: incomplete.body.fingerprint,
      })
    ).status,
  ).toBe(409)
  expect(
    (await teacher.post(url + '/approve-absence', { expectedFingerprint: review.body.fingerprint }))
      .status,
  ).toBe(403)
  const approved = await admin.post(url + '/approve-absence', {
    expectedFingerprint: review.body.fingerprint,
  })
  expect(approved.status, JSON.stringify(approved.body)).toBe(200)
  expect(approved.body.approved).toBe(1)
  expect(
    (await admin.post(url + '/approve-absence', { expectedFingerprint: review.body.fingerprint }))
      .status,
  ).toBe(200)
  await dispatch()
  await dispatch()
  const notice = (await f.parent.get('/notifications?kind=attendance')).body.items[0]
  expect(notice.kind).toBe('attendance_absent')
  expect((await f.parent.get(`/notifications/${notice.id}/attendance`)).body.absenceApproved).toBe(
    true,
  )
  expect((await save(f.id, 'present')).status).toBe(200)
  await dispatch()
  expect((await f.parent.get(`/notifications/${notice.id}/attendance`)).status).toBe(404)
})
