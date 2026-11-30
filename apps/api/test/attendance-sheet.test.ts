import { randomInt } from 'node:crypto'
import { withTenant } from '@fk/db'
import { type Permission } from '@fk/shared'
import ExcelJS from 'exceljs'
import { PDFDocument } from 'pdf-lib'
import type request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fx: Fixture
let admin: Actor
let teacher: Actor
let manager2: Actor
let accountant: Actor
let foreign: Actor
let classId: string
let otherClassId: string
const kids: Record<string, string> = {}
const MONTH = '2024-02'

function binary(res: request.Response, callback: (err: Error | null, body: Buffer) => void) {
  const chunks: Buffer[] = []
  res.on('data', (chunk: Buffer) => chunks.push(chunk))
  res.on('end', () => callback(null, Buffer.concat(chunks)))
}

beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  const other = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  admin = await actor(app, fx.id.admin!)
  teacher = await actor(app, fx.id.t1!)
  manager2 = await actor(app, fx.id.m2!)
  accountant = await actor(app, fx.id.acc1!)
  foreign = await actor(app, other.id.admin!)
  const first = await admin.post('/classes', {
    branchId: fx.id.a1,
    name: 'فصل الشمس',
    teacherIds: [fx.id.t1],
  })
  expect(first.status, JSON.stringify(first.body)).toBe(201)
  classId = first.body.id
  const second = await admin.post('/classes', { branchId: fx.id.a1, name: 'فصل آخر' })
  expect(second.status).toBe(201)
  otherClassId = second.body.id
  for (const [key, name] of [
    ['present', 'نور أحمد'],
    ['moved', 'طالب انتقل'],
    ['withdrawn', 'طالب انسحب'],
    ['unmarked', 'طالب غير مسجل'],
  ] as const) {
    const response = await admin.post('/students', {
      branchId: fx.id.a1,
      classId,
      name,
      dob: '2020-01-01',
      guardians: [
        {
          name: 'بيانات أسرة خاصة',
          phone: `010${randomInt(10_000_000, 99_999_999)}`,
          relation: 'mother',
        },
      ],
      health: { allergies: 'بيانات طبية خاصة' },
      enrollment: { consent: true },
    })
    expect(response.status, JSON.stringify(response.body)).toBe(201)
    kids[key] = response.body.id
  }
  const marked = await admin.put(`/attendance/classes/${classId}/days/${MONTH}-01`, {
    records: [
      { studentId: kids.present, status: 'present', note: 'ملاحظة خاصة' },
      { studentId: kids.moved, status: 'late' },
      { studentId: kids.withdrawn, status: 'absent' },
    ],
  })
  expect(marked.status, JSON.stringify(marked.body)).toBe(200)
  await withTenant(app.db, adminCtx(fx.org), async (tx) => {
    await tx.query('UPDATE students SET class_id = $1 WHERE id = $2', [otherClassId, kids.moved])
    await tx.query(
      "UPDATE students SET status = 'withdrawn', withdrawn_on = current_date WHERE id = $1",
      [kids.withdrawn],
    )
  })
})

afterAll(async () => {
  await app.close()
})

async function custom(permissions: Permission[]): Promise<Actor> {
  const suffix = `${Date.now()}-${randomInt(1_000_000)}`
  const definition = await admin.post('/roles', {
    name: `Monthly ${suffix}`,
    permissions: [...new Set<Permission>([...permissions, 'classes', 'classes.read'])],
    scopeMode: 'classes',
    requireMfa: false,
    status: 'active',
  })
  expect(definition.status, JSON.stringify(definition.body)).toBe(201)
  const member = await admin.post('/users', {
    name: `Monthly ${suffix}`,
    email: `monthly-${suffix}@fk.test`,
    role: 'custom_staff',
    customRoleId: definition.body.id,
    branchIds: [fx.id.a1],
    classIds: [classId],
  })
  expect(member.status, JSON.stringify(member.body)).toBe(201)
  return actor(app, member.body.id)
}

describe('monthly attendance register', () => {
  it('returns a real leap-month grid, minimal identities, blank unrecorded days and authorized class history', async () => {
    const response = await teacher.get(`/reports/attendance-sheet/${classId}/${MONTH}`)
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    expect(response.headers['cache-control']).toBe('private, no-store')
    expect(response.body).toMatchObject({
      month: MONTH,
      days: 29,
      class: { id: classId, name: 'فصل الشمس' },
      totals: { students: 4, present: 1, late: 1, absent: 1, unrecorded: 113 },
    })
    const rows = response.body.rows as {
      studentId: string
      days: (string | null)[]
      absent: number
    }[]
    expect(rows.map((row) => row.studentId).sort()).toEqual(Object.values(kids).sort())
    expect(rows.find((row) => row.studentId === kids.present)?.days).toEqual([
      'present',
      ...Array<null>(28).fill(null),
    ])
    expect(rows.find((row) => row.studentId === kids.unmarked)).toMatchObject({
      absent: 0,
      days: Array<null>(29).fill(null),
    })
    expect(JSON.stringify(response.body)).not.toContain('بيانات أسرة خاصة')
    expect(JSON.stringify(response.body)).not.toContain('بيانات طبية خاصة')
    expect(JSON.stringify(response.body)).not.toContain('ملاحظة خاصة')
    expect((await teacher.get(`/students/${kids.moved}`)).status).toBe(404)
    const empty = await teacher.get(`/reports/attendance-sheet/${classId}/2024-03`)
    expect(empty.status).toBe(200)
    expect(empty.body.days).toBe(31)
    expect(empty.body.totals.students).toBe(2)
    expect(empty.body.totals.absent).toBe(0)
  })

  it('enforces class, branch, organization and role boundaries for every representation', async () => {
    for (const suffix of ['', '.pdf', '.xlsx']) {
      const path = `/reports/attendance-sheet/${classId}/${MONTH}${suffix}`
      expect((await manager2.get(path)).status).toBe(404)
      expect((await foreign.get(path)).status).toBe(404)
      expect((await accountant.get(path)).status).toBe(403)
      expect(
        (await teacher.get(`/reports/attendance-sheet/${otherClassId}/${MONTH}${suffix}`)).status,
      ).toBe(404)
    }
    expect((await teacher.get(`/reports/attendance-sheet/${classId}/2024-13`)).status).toBe(400)
    expect((await teacher.get(`/reports/attendance-sheet/${classId}/0000-02`)).status).toBe(400)
  })

  it('separates custom report reading from export and does not require private student access', async () => {
    const readOnly = await custom([
      'dashboard',
      'attendance',
      'attendance.read',
      'reports',
      'reports.read',
    ])
    const data = await readOnly.get(`/reports/attendance-sheet/${classId}/${MONTH}`)
    expect(data.status, JSON.stringify(data.body)).toBe(200)
    expect(data.body.totals.students).toBe(4)
    expect((await readOnly.get('/students')).status).toBe(403)
    for (const suffix of ['.pdf', '.xlsx'])
      expect(
        (await readOnly.get(`/reports/attendance-sheet/${classId}/${MONTH}${suffix}`)).status,
      ).toBe(403)
    expect((await readOnly.get(`/reports/attendance-sheet/${otherClassId}/${MONTH}`)).status).toBe(
      404,
    )
    const noReports = await custom(['dashboard', 'attendance', 'attendance.read'])
    expect((await noReports.get(`/reports/attendance-sheet/${classId}/${MONTH}`)).status).toBe(403)
  })

  it('downloads a genuine landscape PDF with embedded Arabic fonts and audits its scoped export', async () => {
    const exporter = await custom([
      'dashboard',
      'attendance',
      'attendance.read',
      'attendance.export',
      'reports',
      'reports.read',
    ])
    const response = await exporter
      .get(`/reports/attendance-sheet/${classId}/${MONTH}.pdf`)
      .buffer(true)
      .parse(binary)
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    expect(response.headers['content-type']).toBe('application/pdf')
    expect(response.headers['content-disposition']).toContain(
      `attachment; filename="attendance-${MONTH}.pdf"`,
    )
    expect(response.headers['cache-control']).toBe('private, no-store')
    expect(response.body.subarray(0, 5).toString()).toBe('%PDF-')
    expect(response.body.length).toBeGreaterThan(5_000)
    const pdf = await PDFDocument.load(response.body)
    expect(pdf.getPageCount()).toBe(1)
    expect(pdf.getPage(0).getWidth()).toBeGreaterThan(pdf.getPage(0).getHeight())
    const audit = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        "SELECT after_data AS after FROM audit_logs WHERE action = 'export.attendance_sheet' AND entity_id = $1 AND after_data->>'format' = 'pdf'",
        [classId],
      ),
    )
    expect(audit.rows).toHaveLength(1)
    expect(audit.rows[0]?.after).toMatchObject({ month: MONTH, format: 'pdf', rows: 4 })
  })

  it('keeps the explicitly chosen Excel export consistent with the visible monthly register', async () => {
    const response = await teacher
      .get(`/reports/attendance-sheet/${classId}/${MONTH}.xlsx`)
      .buffer(true)
      .parse(binary)
    expect(response.status).toBe(200)
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(response.body)
    const sheet = book.worksheets[0]!
    expect(sheet.views[0]).toMatchObject({ rightToLeft: true })
    expect(sheet.rowCount).toBe(5)
    const names = sheet.getColumn(1).values
    expect(names).toContain('طالب انتقل')
    expect(names).toContain('طالب انسحب')
    expect(sheet.getColumn(3).values.filter(Boolean)).toEqual(['2'])
  })

  it('retains authorized historical marks after a child is soft-deleted without showing them in new blank months', async () => {
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query('UPDATE students SET deleted_at=now() WHERE id=$1', [kids.present]),
    )
    try {
      const report = await teacher.get(`/reports/attendance-sheet/${classId}/${MONTH}`)
      expect(report.status).toBe(200)
      expect(report.body.rows).toContainEqual(
        expect.objectContaining({ studentId: kids.present, present: 1 }),
      )
      expect(report.body.totals.students).toBe(4)
      const future = await teacher.get(`/reports/attendance-sheet/${classId}/2024-03`)
      expect(future.body.rows.map((row: { studentId: string }) => row.studentId)).not.toContain(
        kids.present,
      )
      expect(future.body.totals.students).toBe(1)
    } finally {
      await withTenant(app.db, adminCtx(fx.org), (tx) =>
        tx.query('UPDATE students SET deleted_at=NULL WHERE id=$1', [kids.present]),
      )
    }
  })
})
