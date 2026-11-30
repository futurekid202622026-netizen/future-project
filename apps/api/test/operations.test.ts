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
let teacher: Actor
let teacher2: Actor
let accountant: Actor
let foreignAdmin: Actor
let classId: string
const kids: Record<string, string> = {}

let seq = 0
const phone = () => `010${String(4_000_000 + Math.floor(Math.random() * 5_000_000))}${seq++ % 10}`
const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()

async function register(name: string, branchId: string | undefined, cls: string | null) {
  const res = await admin.post('/students', {
    branchId,
    classId: cls,
    name,
    dob: '2022-05-01',
    guardians: [{ name: `Parent of ${name}`, phone: phone(), relation: 'father' }],
    enrollment: { consent: true },
  })
  expect(res.status, JSON.stringify(res.body)).toBe(201)
  return res.body.id as string
}

beforeAll(async () => {
  app = buildApp()
  const owner = process.env.TEST_MIGRATION_DATABASE_URL!
  fx = await seedFixture(app.db, owner)
  other = await seedFixture(app.db, owner)
  admin = await actor(app, fx.id.admin!)
  manager = await actor(app, fx.id.m1!)
  manager2 = await actor(app, fx.id.m2!)
  teacher = await actor(app, fx.id.t1!)
  teacher2 = await actor(app, fx.id.t2!)
  accountant = await actor(app, fx.id.acc1!)
  foreignAdmin = await actor(app, other.id.admin!)
  classId = (
    await admin.post('/classes', { branchId: fx.id.a1, name: 'Stars', teacherIds: [fx.id.t1] })
  ).body.id
  // Teachers get the curriculum permission from their manager (it is off by default).
  expect(
    (await manager.put(`/users/${fx.id.t1}/permissions`, { permissions: { lms: true } })).status,
  ).toBe(200)
  expect(
    (await manager2.put(`/users/${fx.id.t2}/permissions`, { permissions: { lms: true } })).status,
  ).toBe(200)
  kids.near = await register('Near', fx.id.a1, classId)
  kids.far = await register('Far', fx.id.a2, null)
})
afterAll(async () => {
  await app.close()
})

describe('curriculum', () => {
  let subjectId: string
  let lessonId: string

  it('a class teacher builds the curriculum of their own class', async () => {
    const subject = await teacher.post(`/lms/classes/${classId}/subjects`, {
      name: 'Arabic',
      sortOrder: 1,
    })
    expect(subject.status, JSON.stringify(subject.body)).toBe(201)
    subjectId = subject.body.id
    const lesson = await teacher.post(`/lms/subjects/${subjectId}/lessons`, {
      title: 'Letter Alef',
      published: true,
      videoUrl: 'https://videos.example/alef',
      homeworkText: 'Trace the letter',
      homeworkDueAt: future(3),
      pageFrom: 4,
      pageTo: 6,
    })
    expect(lesson.status, JSON.stringify(lesson.body)).toBe(201)
    lessonId = lesson.body.id
    expect(lesson.body).toMatchObject({ title: 'Letter Alef', published: true, subjectId, classId })
    const listed = await teacher.get(`/lms/classes/${classId}/subjects`)
    expect(listed.body.items[0]).toMatchObject({
      name: 'Arabic',
      lessonCount: 1,
      publishedCount: 1,
    })
    const textbook = await teacher.post(`/lms/subjects/${subjectId}/textbooks`, {
      title: 'Alphabet book',
    })
    expect(textbook.status).toBe(201)
    const linked = await teacher.patch(`/lms/lessons/${lessonId}`, {
      textbookId: textbook.body.id,
      published: false,
    })
    expect(linked.body).toMatchObject({ textbookId: textbook.body.id, published: false })
  })

  it('only accepts https links and sensible values', async () => {
    for (const videoUrl of [
      'javascript:alert(1)',
      'http://plain.example',
      'data:text/html,hi',
      'not a url',
    ]) {
      const res = await teacher.post(`/lms/subjects/${subjectId}/lessons`, {
        title: 'Bad link',
        videoUrl,
      })
      expect(res.status, videoUrl).toBe(400)
    }
    expect(
      (
        await teacher.post(`/lms/subjects/${subjectId}/lessons`, {
          title: 'Pages',
          pageFrom: 9,
          pageTo: 2,
        })
      ).status,
    ).toBe(400)
    expect((await teacher.patch(`/lms/lessons/${lessonId}`, { pageFrom: 99 })).status).toBe(400) // after the existing pageTo = 6
    expect(
      (
        await teacher.post(`/lms/subjects/${subjectId}/lessons`, {
          title: 'File',
          pdfFileId: '00000000-0000-7000-8000-000000000000',
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await teacher.post(`/lms/subjects/${subjectId}/lessons`, {
          title: 'Other textbook',
          textbookId: '00000000-0000-7000-8000-000000000000',
        })
      ).status,
    ).toBe(400)
    expect(
      (await teacher.post(`/lms/subjects/${subjectId}/lessons`, { title: 'X', isAdmin: true }))
        .status,
    ).toBe(400)
  })

  it('other classes’ teachers, other branches and other organizations cannot see or touch it', async () => {
    for (const who of [teacher2, manager2, foreignAdmin]) {
      expect((await who.get(`/lms/subjects/${subjectId}`)).status).toBe(404)
      expect((await who.get(`/lms/subjects/${subjectId}/lessons`)).status).toBe(404)
      expect(
        (await who.post(`/lms/subjects/${subjectId}/lessons`, { title: 'Intruder' })).status,
      ).toBe(404)
      expect((await who.patch(`/lms/lessons/${lessonId}`, { title: 'Pwned' })).status).toBe(404)
      expect((await who.get(`/lms/classes/${classId}/subjects`)).status).toBe(404)
    }
    expect((await accountant.get(`/lms/subjects/${subjectId}`)).status).toBe(403)
  })

  it('only managers delete; deleting a subject removes its lessons and textbooks from view', async () => {
    expect((await teacher.delete(`/lms/lessons/${lessonId}`)).status).toBe(403)
    expect((await teacher.delete(`/lms/subjects/${subjectId}`)).status).toBe(403)
    expect((await manager.delete(`/lms/subjects/${subjectId}`)).status).toBe(204)
    expect((await manager.get(`/lms/lessons/${lessonId}`)).status).toBe(404)
    expect((await manager.get(`/lms/classes/${classId}/subjects`)).body.items).toHaveLength(0)
  })
})

describe('meetings', () => {
  it('managers schedule them; each audience sees its own', async () => {
    const both = await manager.post('/meetings', {
      branchId: fx.id.a1,
      title: 'Open day',
      startsAt: future(5),
      meetingUrl: 'https://meet.example/open',
    })
    const parents = await manager.post('/meetings', {
      branchId: fx.id.a1,
      title: 'Parents only',
      audience: 'parents',
      startsAt: future(6),
    })
    const staff = await manager.post('/meetings', {
      branchId: fx.id.a1,
      title: 'Staff only',
      audience: 'teachers',
      startsAt: future(7),
    })
    for (const res of [both, parents, staff]) expect(res.status, JSON.stringify(res.body)).toBe(201)
    const titles = (await teacher.get('/meetings')).body.items.map(
      (m: { title: string }) => m.title,
    )
    expect(titles).toEqual(expect.arrayContaining(['Open day', 'Staff only']))
    expect(titles).not.toContain('Parents only')
    expect(
      (await manager.get('/meetings')).body.items.map((m: { title: string }) => m.title),
    ).toContain('Parents only')
    expect((await manager2.get('/meetings')).body.items).toHaveLength(0)
    expect((await foreignAdmin.get('/meetings')).body.items).toHaveLength(0)
  })

  it('validates, and only managers change them', async () => {
    expect(
      (await manager.post('/meetings', { branchId: fx.id.a1, title: 'x', startsAt: 'tomorrow' }))
        .status,
    ).toBe(400)
    expect(
      (
        await manager.post('/meetings', {
          branchId: fx.id.a1,
          title: 'x',
          startsAt: future(1),
          meetingUrl: 'http://insecure.example',
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await manager.post('/meetings', {
          branchId: fx.id.a2,
          title: 'Elsewhere',
          startsAt: future(1),
        })
      ).status,
    ).toBe(403)
    expect(
      (await teacher.post('/meetings', { branchId: fx.id.a1, title: 'Mine', startsAt: future(1) }))
        .status,
    ).toBe(403)
    const id = (await manager.get('/meetings')).body.items[0].id
    expect((await teacher.patch(`/meetings/${id}`, { title: 'Hijack' })).status).toBe(403)
    expect((await manager2.patch(`/meetings/${id}`, { title: 'Hijack' })).status).toBe(404)
    expect(
      (await manager.patch(`/meetings/${id}`, { title: 'Renamed', audience: 'both' })).body.title,
    ).toBe('Renamed')
    expect((await manager.delete(`/meetings/${id}`)).status).toBe(204)
    expect((await manager.get(`/meetings/${id}`)).status).toBe(404)
  })
})

describe('transport', () => {
  let routeId: string

  it('managers set up routes with a driver from their own staff', async () => {
    const route = await manager.post('/transport/routes', {
      branchId: fx.id.a1,
      name: 'Maadi morning',
      busName: 'Bus 3',
      driverUserId: fx.id.t1,
      feeMinor: 30_000,
    })
    expect(route.status, JSON.stringify(route.body)).toBe(201)
    routeId = route.body.id
    expect(route.body).toMatchObject({
      name: 'Maadi morning',
      feeMinor: 30_000,
      kind: 'round_trip',
      riderCount: 0,
    })
    expect(
      (
        await manager.post('/transport/routes', {
          branchId: fx.id.a1,
          name: 'Bad driver',
          driverUserId: fx.id.t2,
        })
      ).status,
    ).toBe(400)
    expect(
      (await manager.post('/transport/routes', { branchId: fx.id.a2, name: 'Elsewhere' })).status,
    ).toBe(403)
    expect(
      (await manager.post('/transport/routes', { branchId: fx.id.a1, name: 'maadi morning' }))
        .status,
    ).toBe(201) // names are free text
  })

  it('carries only children of the route’s own branch', async () => {
    const ok = await manager.put(`/transport/routes/${routeId}/students`, {
      studentIds: [kids.near],
    })
    expect(ok.status, JSON.stringify(ok.body)).toBe(200)
    expect(ok.body.riders.map((r: { id: string }) => r.id)).toEqual([kids.near])
    expect(ok.body.riderCount).toBe(1)
    const far = await manager.put(`/transport/routes/${routeId}/students`, {
      studentIds: [kids.near, kids.far],
    })
    expect(far.status).toBe(400)
    expect((await manager.get(`/transport/routes/${routeId}`)).body.riders).toHaveLength(1) // unchanged
    expect(
      (await manager.put(`/transport/routes/${routeId}/students`, { studentIds: [] })).body.riders,
    ).toHaveLength(0)
  })

  it('is closed to other branches, teachers and accountants', async () => {
    expect((await manager2.get(`/transport/routes/${routeId}`)).status).toBe(404)
    expect((await foreignAdmin.get('/transport/routes')).body.items).toHaveLength(0)
    expect((await teacher.get('/transport/routes')).status).toBe(403)
    expect((await accountant.get('/transport/routes')).status).toBe(403)
    expect(
      (await teacher.post('/transport/routes', { branchId: fx.id.a1, name: 'Mine' })).status,
    ).toBe(403)
    expect(
      (await manager2.patch(`/transport/routes/${routeId}`, { name: 'Hijacked' })).status,
    ).toBe(404)
  })

  it('can be changed and retired', async () => {
    const changed = await manager.patch(`/transport/routes/${routeId}`, {
      feeMinor: 35_000,
      status: 'inactive',
      driverUserId: null,
    })
    expect(changed.body).toMatchObject({ feeMinor: 35_000, status: 'inactive', driverUserId: null })
    expect(
      (await manager.get('/transport/routes?status=active')).body.items.map(
        (r: { id: string }) => r.id,
      ),
    ).not.toContain(routeId)
    expect((await manager.delete(`/transport/routes/${routeId}`)).status).toBe(204)
    expect((await manager.get(`/transport/routes/${routeId}`)).status).toBe(404)
  })
})
