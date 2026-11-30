import { CSRF_HEADER, CSRF_VALUE } from '@fk/shared'
import request from 'supertest'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fx: Fixture
let admin: Actor
let manager: Actor
let teacher: Actor
let parent: Actor
let otherParent: Actor
let classId: string
let otherClass: string
const kids: Record<string, string> = {}
let sharedPhone: string
let parentUserId: string

let seq = 0
const phone = () => `011${String(1_000_000 + Math.floor(Math.random() * 8_000_000))}${seq++ % 10}`
const today = () => new Date().toISOString().slice(0, 10)
const PARENT_PASSWORD = 'a parent passphrase 2026'

async function register(name: string, cls: string, guardianPhone: string) {
  const res = await admin.post('/students', {
    branchId: fx.id.a1,
    classId: cls,
    name,
    dob: '2022-05-01',
    guardians: [{ name: 'Mona', phone: guardianPhone, relation: 'mother', isPrimary: true }],
    health: { diseases: 'Asthma', allergies: '', notes: '' },
    enrollment: { consent: true, monthlyFeeMinor: 120_000 },
    pickups: [{ name: 'Grandpa', relation: 'grandfather' }],
  })
  expect(res.status, JSON.stringify(res.body)).toBe(201)
  return res.body.id as string
}

const post = (path: string, body: unknown) =>
  request(app.app)
    .post(`/api${path}`)
    .set(CSRF_HEADER, CSRF_VALUE)
    .set('X-Forwarded-For', `10.9.0.${++seq % 250}`)
    .send(body as object)

beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  admin = await actor(app, fx.id.admin!)
  manager = await actor(app, fx.id.m1!)
  teacher = await actor(app, fx.id.t1!)
  await manager.put(`/users/${fx.id.t1}/permissions`, { permissions: { lms: true } })
  classId = (
    await admin.post('/classes', { branchId: fx.id.a1, name: 'Sun', teacherIds: [fx.id.t1] })
  ).body.id
  otherClass = (await admin.post('/classes', { branchId: fx.id.a1, name: 'Moon' })).body.id
  sharedPhone = phone()
  kids.first = await register('First child', classId, sharedPhone)
  kids.sibling = await register('Second child', otherClass, sharedPhone)
  kids.stranger = await register('Not mine', classId, phone())
})
afterAll(async () => {
  await app.close()
})

describe('becoming a portal user', () => {
  it('the manager creates the account; the parent activates it and signs in with their phone number', async () => {
    const before = app.notifier.sent.length
    expect((await manager.post(`/students/${kids.first}/parent-account`, {})).status).toBe(201)
    expect(app.notifier.sent.length).toBe(before + 1)
    const link = app.notifier.sent.at(-1)!
    parentUserId = link.userId
    const token = new URL(link.url).searchParams.get('token')!
    expect((await post('/auth/activate', { token, password: PARENT_PASSWORD })).status).toBe(204)

    const login = await post('/auth/login', {
      identifier: `0${sharedPhone.slice(1)}`.replace(/^00/, '0'),
      password: PARENT_PASSWORD,
    })
    expect(login.status, JSON.stringify(login.body)).toBe(200)
    expect(login.body.user).toMatchObject({ role: 'parent', permissions: [] })
    parent = await actor(app, parentUserId)

    // The sibling shares the guardian, so the same login covers both children.
    expect((await manager.post(`/students/${kids.sibling}/parent-account`, {})).status).toBe(200)
  })
})

describe('what a parent sees', () => {
  it('their own children only — never another family’s', async () => {
    const res = await parent.get('/portal/children')
    expect(res.status).toBe(200)
    expect(res.headers['cache-control']).toBe('private, no-store')
    expect(res.body.items.map((c: { id: string }) => c.id).sort()).toEqual(
      [kids.first, kids.sibling].sort(),
    )
    expect((await parent.get(`/portal/children/${kids.stranger}`)).status).toBe(404)
    expect((await parent.get(`/portal/children/${kids.stranger}/attendance`)).status).toBe(404)
    expect((await parent.get(`/portal/children/${kids.stranger}/evaluations`)).status).toBe(404)
  })

  it('the child’s page shows class and pickups, but not health notes, identity data or fees (ADR-038)', async () => {
    const res = await parent.get(`/portal/children/${kids.first}`)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      name: 'First child',
      className: 'Sun',
      branchName: 'Branch One',
    })
    expect(res.body.pickups).toEqual([{ name: 'Grandpa', relation: 'grandfather' }])
    const text = JSON.stringify(res.body)
    expect(text).not.toMatch(/Asthma|120000|monthlyFee|national/i)
  })

  it('attendance, evaluations and behavior notes', async () => {
    await teacher.put(`/attendance/classes/${classId}/days/${today()}`, {
      records: [
        { studentId: kids.first, status: 'late', note: 'traffic' },
        { studentId: kids.stranger, status: 'absent' },
      ],
    })
    const savedEvaluation = await teacher.put(
      `/evaluations/students/${kids.first}/months/${today().slice(0, 7)}-01`,
      {
        criteria: [{ name: 'Language', score: 4 }],
        overallNote: 'Lovely progress',
      },
    )
    expect((await parent.get(`/portal/children/${kids.first}/evaluations`)).body.items).toEqual([])
    expect(
      (
        await admin.post(`/evaluations/${savedEvaluation.body.id}/publish`, {
          expectedFingerprint: savedEvaluation.body.fingerprint,
          expectedPublishedReportId: null,
          expectedPublicationRevision: savedEvaluation.body.publicationRevision,
        })
      ).status,
    ).toBe(200)
    await teacher.post('/behavior', {
      studentId: kids.first,
      type: 'positive',
      description: 'Helped tidy up',
    })

    const attendance = await parent.get(`/portal/children/${kids.first}/attendance`)
    expect(attendance.body.summary).toEqual({ present: 0, absent: 0, late: 1, total: 1 })
    expect(attendance.body.days[0]).toMatchObject({
      date: today(),
      status: 'late',
      note: 'traffic',
    })
    expect(
      (await parent.get(`/portal/children/${kids.first}/attendance?from=2020-01-01&to=${today()}`))
        .status,
    ).toBe(400)

    const evaluations = await parent.get(`/portal/children/${kids.first}/evaluations`)
    expect(evaluations.body.items[0]).toMatchObject({
      overallNote: 'Lovely progress',
      averageScore: 4,
    })
    const behavior = await parent.get(`/portal/children/${kids.first}/behavior`)
    expect(behavior.body.items[0]).toMatchObject({
      type: 'positive',
      description: 'Helped tidy up',
    })
  })

  it('only published lessons of their child’s class', async () => {
    const subject = (await teacher.post(`/lms/classes/${classId}/subjects`, { name: 'Arabic' }))
      .body.id
    const published = await teacher.post(`/lms/subjects/${subject}/lessons`, {
      title: 'Alef',
      published: true,
      homeworkText: 'Trace it',
    })
    const draft = await teacher.post(`/lms/subjects/${subject}/lessons`, {
      title: 'Draft lesson',
      published: false,
    })
    const curriculum = await parent.get(`/portal/children/${kids.first}/curriculum`)
    expect(curriculum.body.items).toHaveLength(1)
    expect(curriculum.body.items[0].lessons.map((l: { title: string }) => l.title)).toEqual([
      'Alef',
    ])
    expect((await parent.get(`/portal/lessons/${published.body.id}`)).body).toMatchObject({
      title: 'Alef',
      homeworkText: 'Trace it',
    })
    expect((await parent.get(`/portal/lessons/${draft.body.id}`)).status).toBe(404)
    expect(
      (await parent.get(`/portal/children/${kids.sibling}/curriculum`)).body.items,
    ).toHaveLength(0)
  })

  it('meetings meant for parents of their branch, not staff-only ones', async () => {
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString()
    await manager.post('/meetings', {
      branchId: fx.id.a1,
      title: 'Parents evening',
      audience: 'parents',
      startsAt: soon,
    })
    await manager.post('/meetings', {
      branchId: fx.id.a1,
      title: 'Staff briefing',
      audience: 'teachers',
      startsAt: soon,
    })
    const titles = (await parent.get('/portal/meetings')).body.items.map(
      (m: { title: string }) => m.title,
    )
    expect(titles).toContain('Parents evening')
    expect(titles).not.toContain('Staff briefing')
  })

  it('their child’s photo through a signed link, nobody else’s', async () => {
    const png = await sharp({
      create: { width: 16, height: 16, channels: 3, background: '#ff00ff' },
    })
      .png()
      .toBuffer()
    const upload = await manager.upload(
      '/files',
      { purpose: 'student_photo', branchId: fx.id.a1! },
      { buffer: png, filename: 'p.png', contentType: 'image/png' },
    )
    const other = await manager.upload(
      '/files',
      { purpose: 'student_photo', branchId: fx.id.a1! },
      { buffer: png, filename: 'q.png', contentType: 'image/png' },
    )
    await app.runScans()
    await manager.patch(`/students/${kids.first}`, { photoFileId: upload.body.id })
    await manager.patch(`/students/${kids.stranger}`, { photoFileId: other.body.id })
    expect((await parent.get(`/files/${upload.body.id}/url`)).status).toBe(200)
    expect((await parent.get(`/files/${other.body.id}/url`)).status).toBe(404)
  })

  it('cannot use any staff screen', async () => {
    for (const path of [
      '/students',
      `/students/${kids.first}`,
      '/classes',
      '/finance/invoices',
      '/attendance/students',
      '/users',
      '/dashboard/overview',
      '/reports/students',
      '/audit',
      '/teachers',
      '/payroll/mine',
    ]) {
      expect((await parent.get(path)).status, path).toBe(403)
    }
    expect(
      (
        await parent.post('/behavior', {
          studentId: kids.first,
          type: 'positive',
          description: 'self-praise',
        })
      ).status,
    ).toBe(403)
    expect((await teacher.get('/portal/children')).status).toBe(403)
  })
})

describe('when a guardian link ends (finding M5)', () => {
  it('the parent loses that child at once, keeps the other, and a new account cannot reach either', async () => {
    const first = (await manager.get(`/students/${kids.first}`)).body.guardians[0].id
    await manager.delete(`/students/${kids.first}/guardians/${first}`)
    expect(
      (await parent.get('/portal/children')).body.items.map((c: { id: string }) => c.id),
    ).toEqual([kids.sibling])
    expect((await parent.get(`/portal/children/${kids.first}`)).status).toBe(404)
    expect((await parent.get(`/portal/children/${kids.first}/attendance`)).status).toBe(404)

    // a different family's parent account sees nothing of these children
    const strangerPhone = (await manager.get(`/students/${kids.stranger}`)).body.guardians[0]
    expect(strangerPhone).toBeTruthy()
    await manager.post(`/students/${kids.stranger}/parent-account`, {})
    otherParent = await actor(app, app.notifier.sent.at(-1)!.userId)
    expect(
      (await otherParent.get('/portal/children')).body.items.map((c: { id: string }) => c.id),
    ).toEqual([kids.stranger])
    expect((await otherParent.get(`/portal/children/${kids.sibling}`)).status).toBe(404)
  })
})
