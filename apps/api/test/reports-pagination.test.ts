import { withTenant } from '@fk/db'
import ExcelJS from 'exceljs'
import type request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fx: Fixture
let manager: Actor
let manager2: Actor
let foreignAdmin: Actor
let classId: string
let studentIds: string[]
let attendanceIds: string[]
const to = new Date().toISOString().slice(0, 10)
const from = new Date(Date.parse(`${to}T00:00:00Z`) - 16 * 86_400_000).toISOString().slice(0, 10)

function binary(res: request.Response, callback: (err: Error | null, body: Buffer) => void) {
  const chunks: Buffer[] = []
  res.on('data', (chunk: Buffer) => chunks.push(chunk))
  res.on('end', () => callback(null, Buffer.concat(chunks)))
}

beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  const foreign = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  manager = await actor(app, fx.id.m1!)
  manager2 = await actor(app, fx.id.m2!)
  foreignAdmin = await actor(app, foreign.id.admin!)
  const admin = await actor(app, fx.id.admin!)
  const created = await manager.post('/classes', {
    branchId: fx.id.a1,
    name: 'Report class',
    capacity: 400,
  })
  expect(created.status).toBe(201)
  classId = created.body.id
  const otherClass = await admin.post('/classes', {
    branchId: fx.id.a2,
    name: 'Other branch class',
  })
  expect(otherClass.status).toBe(201)

  await withTenant(app.db, adminCtx(fx.org), async (tx) => {
    await tx.query(
      `INSERT INTO students (organization_id, branch_id, class_id, name, dob)
       SELECT $1, $2, $3, 'Same student name', '2022-01-01' FROM generate_series(1, 305)`,
      [fx.org, fx.id.a1, classId],
    )
    studentIds = (
      await tx.query<{ id: string }>('SELECT id FROM students WHERE class_id = $1 ORDER BY id', [
        classId,
      ])
    ).rows.map((row) => row.id)
    await tx.query(
      `INSERT INTO student_attendance (organization_id, branch_id, class_id, student_id, date, status)
       SELECT s.organization_id, s.branch_id, s.class_id, s.id, d::date, 'present'
         FROM students s CROSS JOIN generate_series($2::date, $3::date, interval '1 day') d
        WHERE s.class_id = $1`,
      [classId, from, to],
    )
    attendanceIds = (
      await tx.query<{ id: string }>(
        'SELECT id FROM student_attendance WHERE class_id = $1 ORDER BY date DESC, id',
        [classId],
      )
    ).rows.map((row) => row.id)
    const elsewhere = (
      await tx.query<{ id: string }>(
        `INSERT INTO students (organization_id, branch_id, class_id, name, dob)
         VALUES ($1, $2, $3, 'Same student name', '2022-01-01') RETURNING id`,
        [fx.org, fx.id.a2, otherClass.body.id],
      )
    ).rows[0]!.id
    await tx.query(
      `INSERT INTO student_attendance (organization_id, branch_id, class_id, student_id, date, status)
       VALUES ($1, $2, $3, $4, $5, 'absent')`,
      [fx.org, fx.id.a2, otherClass.body.id, elsewhere, to],
    )
  })
})

afterAll(async () => {
  await app.close()
})

describe('report pagination and stable row identity', () => {
  it('returns 50 students by default, reaches student 301, and keeps totals independent of the page', async () => {
    const first = await manager.get('/reports/students')
    expect(first.status).toBe(200)
    expect(first.body.rows).toHaveLength(50)
    expect(first.body).toMatchObject({ totalRows: 305, nextOffset: 50, truncated: false })
    expect(first.body.totals).toMatchObject({ active: 305, total: 305 })
    const ids: string[] = []
    let offset: number | null = 0
    while (offset !== null) {
      const res = await manager.get(`/reports/students?limit=50&offset=${offset}`)
      expect(res.status).toBe(200)
      expect(res.body.totals).toEqual(first.body.totals)
      ids.push(...res.body.rows.map((row: { id: string }) => row.id))
      offset = res.body.nextOffset as number | null
    }
    expect(ids).toEqual(studentIds)
    expect(new Set(ids).size).toBe(305)
    const beyond = await manager.get('/reports/students?offset=305')
    expect(beyond.body).toMatchObject({ rows: [], totalRows: 305, nextOffset: null })
  })

  it('pages all attendance beyond the previous 5000 cap without duplicate names losing identity', async () => {
    const first = await manager.get(`/reports/attendance?from=${from}&to=${to}`)
    expect(first.status).toBe(200)
    expect(first.body.rows).toHaveLength(50)
    expect(first.body).toMatchObject({ totalRows: 5185, nextOffset: 50, truncated: false })
    expect(first.body.summary).toMatchObject({
      present: 5185,
      absent: 0,
      late: 0,
      total: 5185,
      rate: 100,
    })
    expect(first.body.rows.every((row: { classId: string }) => row.classId === classId)).toBe(true)
    expect(new Set(first.body.rows.map((row: { studentId: string }) => row.studentId)).size).toBe(
      50,
    )
    const ids: string[] = []
    let offset: number | null = 0
    while (offset !== null) {
      const res = await manager.get(
        `/reports/attendance?from=${from}&to=${to}&limit=100&offset=${offset}`,
      )
      expect(res.status).toBe(200)
      expect(res.body.summary).toEqual(first.body.summary)
      expect(res.body.byClass).toEqual(first.body.byClass)
      ids.push(...res.body.rows.map((row: { attendanceId: string }) => row.attendanceId))
      offset = res.body.nextOffset as number | null
    }
    expect(ids).toEqual(attendanceIds)
    expect(new Set(ids).size).toBe(5185)
    // Traverses53 scoped API requests with repeated full summaries. This checks
    // completeness and stable identity, rather than a single-request latency SLA.
  }, 180_000)

  it('keeps rows and full totals inside the role, branch and organization scopes', async () => {
    const otherBranch = await manager2.get(`/reports/attendance?from=${from}&to=${to}`)
    expect(otherBranch.body).toMatchObject({ totalRows: 1, nextOffset: null })
    expect(otherBranch.body.summary).toMatchObject({ absent: 1, total: 1 })
    const blockedScope = await manager.get(
      `/reports/attendance?from=${from}&to=${to}&branchId=${fx.id.a2}`,
    )
    expect(blockedScope.body).toMatchObject({ rows: [], totalRows: 0, nextOffset: null })
    const foreign = await foreignAdmin.get(`/reports/attendance?from=${from}&to=${to}`)
    expect(foreign.body).toMatchObject({ rows: [], totalRows: 0, nextOffset: null })
    expect((await foreignAdmin.get('/reports/students')).body.totals.total).toBe(0)
  })

  it('exports the entire filtered report even when paging parameters are present', async () => {
    const students = await manager
      .get('/reports/students.xlsx?offset=300&limit=1')
      .buffer(true)
      .parse(binary)
    expect(students.status).toBe(200)
    const studentBook = new ExcelJS.Workbook()
    await studentBook.xlsx.load(students.body as Parameters<typeof studentBook.xlsx.load>[0])
    expect(studentBook.getWorksheet('Students')!.rowCount).toBe(306)
    const attendance = await manager
      .get(`/reports/attendance.xlsx?from=${from}&to=${to}&offset=5000&limit=1`)
      .buffer(true)
      .parse(binary)
    expect(attendance.status).toBe(200)
    const attendanceBook = new ExcelJS.Workbook()
    await attendanceBook.xlsx.load(
      attendance.body as Parameters<typeof attendanceBook.xlsx.load>[0],
    )
    expect(attendanceBook.getWorksheet('Attendance')!.rowCount).toBe(5186)
  })

  it('rejects malformed and excessive page bounds before a report runs', async () => {
    for (const query of [
      'limit=0',
      'limit=101',
      'offset=-1',
      'offset=1.5',
      'offset=9007199254740992',
    ]) {
      expect((await manager.get(`/reports/students?${query}`)).status).toBe(400)
    }
  })
})
