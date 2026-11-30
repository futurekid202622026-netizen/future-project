import { withTenant } from '@fk/db'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { adminCtx, seedFixture, type Fixture } from './fixture'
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
let foreignAdmin: Actor
let classA: string
let classB: string
const kids: Record<string, string> = {}

let seq = 0
const phone = () => `010${String(2_000_000 + Math.floor(Math.random() * 6_000_000))}${seq++ % 10}`
const today = () => new Date().toISOString().slice(0, 10)
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10)

async function register(name: string, branchId: string | undefined, classId: string | null) {
  const res = await admin.post('/students', {
    branchId,
    classId,
    name,
    dob: '2022-05-01',
    guardians: [{ name: `Parent of ${name}`, phone: phone(), relation: 'mother' }],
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
  foreignAdmin = await actor(app, other.id.admin!)
  classA = (
    await admin.post('/classes', { branchId: fx.id.a1, name: 'Sun', teacherIds: [fx.id.t1] })
  ).body.id
  classB = (
    await admin.post('/classes', { branchId: fx.id.a2, name: 'Moon', teacherIds: [fx.id.t2] })
  ).body.id
  kids.ali = await register('Ali', fx.id.a1, classA)
  kids.bassem = await register('Bassem', fx.id.a1, classA)
  kids.chris = await register('Chris', fx.id.a1, classA)
  kids.dina = await register('Dina', fx.id.a1, classA)
  kids.eman = await register('Eman', fx.id.a2, classB)
})
afterAll(async () => {
  await app.close()
})

describe('student attendance', () => {
  const record = (studentId: string, status: string, extra: Record<string, unknown> = {}) => ({
    studentId,
    status,
    ...extra,
  })

  it('the class teacher records a day; absent children carry no times; a second save corrects it', async () => {
    const res = await teacher.put(`/attendance/classes/${classA}/days/${today()}`, {
      records: [
        record(kids.ali!, 'present', { checkIn: `${today()}T07:30:00Z` }),
        record(kids.bassem!, 'late'),
        record(kids.chris!, 'absent', { checkIn: `${today()}T07:00:00Z`, note: 'sick' }),
      ],
    })
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    const byName = Object.fromEntries(
      res.body.roster.map((r: { studentName: string }) => [r.studentName, r]),
    )
    expect(byName.Ali.attendance).toMatchObject({ status: 'present' })
    expect(byName.Bassem.attendance.checkIn).toBeTruthy() // defaults to now for today
    expect(byName.Chris.attendance).toMatchObject({ status: 'absent', checkIn: null, note: 'sick' })
    expect(byName.Dina.attendance).toBeNull() // not marked yet

    const fixed = await teacher.put(`/attendance/classes/${classA}/days/${today()}`, {
      records: [record(kids.chris!, 'present')],
    })
    expect(fixed.status).toBe(200)
    const count = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query('SELECT count(*)::int AS n FROM student_attendance WHERE student_id = $1', [
        kids.chris,
      ]),
    )
    expect(count.rows[0]).toEqual({ n: 1 })
  })

  it('refuses future dates, unknown children and other teachers’ classes', async () => {
    const tomorrow = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10)
    expect(
      (
        await teacher.put(`/attendance/classes/${classA}/days/${tomorrow}`, {
          records: [record(kids.ali!, 'present')],
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await teacher.put(`/attendance/classes/${classA}/days/${today()}`, {
          records: [record(kids.eman!, 'present')],
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await teacher.put(`/attendance/classes/${classA}/days/${today()}`, {
          records: [record(kids.ali!, 'present'), record(kids.ali!, 'late')],
        })
      ).status,
    ).toBe(400)
    for (const who of [teacher2, manager2, foreignAdmin]) {
      expect(
        (
          await who.put(`/attendance/classes/${classA}/days/${today()}`, {
            records: [record(kids.ali!, 'absent')],
          })
        ).status,
      ).toBe(404)
      expect((await who.get(`/attendance/roster?classId=${classA}`)).status).toBe(404)
    }
    expect(
      (await teacher.put(`/attendance/classes/${classA}/days/2026-13-45`, { records: [] })).status,
    ).toBe(400)
  })

  it('lists by day or range with paging, and summarizes a month', async () => {
    await manager.put(`/attendance/classes/${classA}/days/${daysAgo(1)}`, {
      records: [
        record(kids.ali!, 'present'),
        record(kids.bassem!, 'absent'),
        record(kids.dina!, 'late'),
      ],
    })
    const day = await teacher.get(`/attendance/students?classId=${classA}&date=${daysAgo(1)}`)
    expect(day.body.items).toHaveLength(3)
    const range = await manager.get(
      `/attendance/students?classId=${classA}&from=${daysAgo(3)}&to=${today()}&limit=2`,
    )
    expect(range.body.items).toHaveLength(2)
    expect(range.body.nextCursor).toEqual(expect.any(String))
    const next = await manager.get(
      `/attendance/students?classId=${classA}&from=${daysAgo(3)}&to=${today()}&limit=2&cursor=${range.body.nextCursor}`,
    )
    expect(next.body.items.length).toBeGreaterThan(0)
    expect((await manager.get(`/attendance/students?from=2020-01-01&to=2026-01-01`)).status).toBe(
      400,
    )

    const month = `${today().slice(0, 7)}`
    const summary = await manager.get(`/attendance/summary?month=${month}&classId=${classA}`)
    expect(summary.status).toBe(200)
    const dayOneIsInThisMonth = daysAgo(1).startsWith(month)
    const expectedTotal = dayOneIsInThisMonth ? 6 : 3
    expect(summary.body.summary.total).toBe(expectedTotal)
    const ali = summary.body.byStudent.find((s: { studentName: string }) => s.studentName === 'Ali')
    expect(ali.present).toBe(dayOneIsInThisMonth ? 2 : 1)
    expect((await manager.get('/attendance/summary?month=2026-13')).status).toBe(400)
  })

  it('a teacher sees only their own class; only managers erase a record', async () => {
    const mine = await teacher.get(`/attendance/students?date=${today()}`)
    expect(mine.body.items.every((r: { classId: string }) => r.classId === classA)).toBe(true)
    expect((await teacher2.get(`/attendance/students?date=${today()}`)).body.items).toHaveLength(0)
    expect((await teacher.delete(`/attendance/students/${kids.ali}/days/${today()}`)).status).toBe(
      403,
    )
    expect((await manager2.delete(`/attendance/students/${kids.ali}/days/${today()}`)).status).toBe(
      404,
    )
    expect((await manager.delete(`/attendance/students/${kids.ali}/days/${today()}`)).status).toBe(
      204,
    )
    expect((await manager.delete(`/attendance/students/${kids.ali}/days/${today()}`)).status).toBe(
      404,
    )
  })
})

describe('staff attendance', () => {
  it('managers record it for their own branch; each person reads their own', async () => {
    const ok = await manager.put(`/attendance/staff/days/${today()}`, {
      branchId: fx.id.a1,
      records: [
        { userId: fx.id.t1, status: 'present' },
        { userId: fx.id.acc1, status: 'absent', note: 'leave' },
      ],
    })
    expect(ok.status, JSON.stringify(ok.body)).toBe(204)
    const own = await teacher.get(`/attendance/staff?from=${today()}`)
    expect(own.body.items.map((r: { userId: string }) => r.userId)).toEqual([fx.id.t1])
    const all = await manager.get(`/attendance/staff?from=${today()}`)
    expect(all.body.items).toHaveLength(2)
  })

  it('refuses people from other branches, other branches’ managers and teachers', async () => {
    expect(
      (
        await manager.put(`/attendance/staff/days/${today()}`, {
          branchId: fx.id.a1,
          records: [{ userId: fx.id.t2, status: 'present' }],
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await manager.put(`/attendance/staff/days/${today()}`, {
          branchId: fx.id.a2,
          records: [{ userId: fx.id.t2, status: 'present' }],
        })
      ).status,
    ).toBe(403)
    expect(
      (
        await teacher.put(`/attendance/staff/days/${today()}`, {
          branchId: fx.id.a1,
          records: [{ userId: fx.id.t1, status: 'present' }],
        })
      ).status,
    ).toBe(403)
  })
})

describe('evaluations', () => {
  const month = `${today().slice(0, 7)}-01`
  const criteria = [
    { name: 'Language', score: 4 },
    { name: 'Motor', score: 5, note: 'great' },
  ]

  it('offers default criteria per age group', async () => {
    const res = await teacher.get('/evaluations/criteria?ageGroup=3-4')
    expect(res.body.ageGroup).toBe('3-4')
    expect(res.body.criteria).toHaveLength(5)
    expect((await teacher.get('/evaluations/criteria?ageGroup=9-9')).body.ageGroup).toBe('general')
  })

  it('a teacher evaluates a child of their class once a month; saving again corrects it', async () => {
    const first = await teacher.put(`/evaluations/students/${kids.ali}/months/${month}`, {
      criteria,
      overallNote: 'Doing well',
    })
    expect(first.status, JSON.stringify(first.body)).toBe(200)
    expect(first.body).toMatchObject({
      studentName: 'Ali',
      month,
      averageScore: 4.5,
      overallNote: 'Doing well',
    })
    const again = await teacher.put(`/evaluations/students/${kids.ali}/months/${month}`, {
      criteria: [{ name: 'Language', score: 2 }],
    })
    expect(again.body.id).toBe(first.body.id)
    expect(again.body.criteria).toEqual([{ name: 'Language', score: 2, note: '' }])
    expect((await teacher.get(`/evaluations?studentId=${kids.ali}`)).body.items).toHaveLength(1)
  })

  it('validates the input and the child’s scope', async () => {
    const put = (who: Actor, student: string, body: unknown, m = month) =>
      who.put(`/evaluations/students/${student}/months/${m}`, body)
    expect((await put(teacher, kids.ali!, { criteria: [{ name: 'X', score: 6 }] })).status).toBe(
      400,
    )
    expect((await put(teacher, kids.ali!, { criteria: [] })).status).toBe(400)
    expect(
      (
        await put(teacher, kids.ali!, {
          criteria: [
            { name: 'X', score: 1 },
            { name: 'x', score: 2 },
          ],
        })
      ).status,
    ).toBe(400)
    expect((await put(teacher, kids.ali!, { criteria }, '2026-05-15')).status).toBe(400)
    expect((await put(teacher, kids.ali!, { criteria }, '2999-01-01')).status).toBe(400)
    expect((await put(teacher, kids.eman!, { criteria })).status).toBe(404) // another branch's child
    expect((await put(teacher2, kids.ali!, { criteria })).status).toBe(404)
    expect((await foreignAdmin.get(`/evaluations?studentId=${kids.ali}`)).body.items).toHaveLength(
      0,
    )
  })

  it('only managers delete an evaluation', async () => {
    const id = (await teacher.get(`/evaluations?studentId=${kids.ali}`)).body.items[0].id
    expect((await teacher.delete(`/evaluations/${id}`)).status).toBe(403)
    expect((await manager2.delete(`/evaluations/${id}`)).status).toBe(404)
    expect((await manager.delete(`/evaluations/${id}`)).status).toBe(204)
    expect((await teacher.get(`/evaluations/${id}`)).status).toBe(404)
  })
})

describe('behavior notes', () => {
  it('teachers note behavior of their own children; managers edit and remove', async () => {
    const created = await teacher.post('/behavior', {
      studentId: kids.bassem,
      type: 'positive',
      description: 'Helped a friend',
    })
    expect(created.status, JSON.stringify(created.body)).toBe(201)
    expect(created.body).toMatchObject({ studentName: 'Bassem', type: 'positive' })
    expect(created.body.occurredOn).toBe(today())
    expect(
      (
        await teacher.post('/behavior', {
          studentId: kids.eman,
          type: 'negative',
          description: 'Shouting',
        })
      ).status,
    ).toBe(404)
    expect(
      (await teacher.post('/behavior', { studentId: kids.bassem, type: 'bad', description: 'xx' }))
        .status,
    ).toBe(400)

    const changed = await teacher.patch(`/behavior/${created.body.id}`, {
      type: 'negative',
      description: 'Pushed a friend',
    })
    expect(changed.body).toMatchObject({ type: 'negative', description: 'Pushed a friend' })
    const listed = await teacher.get(`/behavior?studentId=${kids.bassem}&type=negative`)
    expect(listed.body.items).toHaveLength(1)
    expect((await teacher2.get(`/behavior?studentId=${kids.bassem}`)).body.items).toHaveLength(0)

    expect((await teacher.delete(`/behavior/${created.body.id}`)).status).toBe(403)
    expect((await manager.delete(`/behavior/${created.body.id}`)).status).toBe(204)
    expect((await manager.get(`/behavior?studentId=${kids.bassem}`)).body.items).toHaveLength(0)
  })
})
