import { withTenant } from '@fk/db'
import ExcelJS from 'exceljs'
import type request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fixture: Fixture
let accountant: Actor
let manager: Actor
let teacher: Actor
let studentId: string
let classId: string
const range = 'from=2030-01-01&to=2030-01-31'
const privateGuardian = 'PRIVATE guardian qualification'
const privateNote = 'PRIVATE attendance note'
const privateDOB = '2021-02-03'

beforeAll(async () => {
  app = buildApp()
  fixture = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  await withTenant(app.db, adminCtx(fixture.org), async (tx) => {
    classId = (
      await tx.query<{ id: string }>(
        "INSERT INTO classes (organization_id,branch_id,name) VALUES ($1,$2,'Report privacy class') RETURNING id",
        [fixture.org, fixture.id.a1],
      )
    ).rows[0]!.id
    studentId = (
      await tx.query<{ id: string }>(
        `INSERT INTO students (organization_id,branch_id,class_id,name,dob,address)
         VALUES ($1,$2,$3,'Finance account child',$4,'PRIVATE address') RETURNING id`,
        [fixture.org, fixture.id.a1, classId, privateDOB],
      )
    ).rows[0]!.id
    const guardian = (
      await tx.query<{ id: string }>(
        "INSERT INTO guardians (organization_id,name,phone_e164) VALUES ($1,$2,'+201012345678') RETURNING id",
        [fixture.org, privateGuardian],
      )
    ).rows[0]!.id
    await tx.query(
      `INSERT INTO student_guardians (organization_id,student_id,guardian_id,relation,is_primary)
       VALUES ($1,$2,$3,'mother',true)`,
      [fixture.org, studentId, guardian],
    )
    await tx.query(
      `INSERT INTO student_attendance (organization_id,branch_id,class_id,student_id,date,status,note)
       VALUES ($1,$2,$3,$4,'2030-01-15','present',$5)`,
      [fixture.org, fixture.id.a1, classId, studentId, privateNote],
    )
    for (const [branchId, name, received, billed] of [
      [fixture.id.a1, 'Finance account child', 1500, 3000],
      [fixture.id.a2, 'PRIVATE other branch child', 9000, 9000],
    ] as const) {
      const id =
        branchId === fixture.id.a1
          ? studentId
          : (
              await tx.query<{ id: string }>(
                "INSERT INTO students (organization_id,branch_id,name,dob) VALUES ($1,$2,$3,'2021-01-01') RETURNING id",
                [fixture.org, branchId, name],
              )
            ).rows[0]!.id
      await tx.query(
        `INSERT INTO invoices (organization_id,branch_id,student_id,fee_type,amount_minor,due_on)
         VALUES ($1,$2,$3,'tuition',$4,'2030-01-20')`,
        [fixture.org, branchId, id, billed],
      )
      await tx.query(
        `INSERT INTO payments (organization_id,branch_id,student_id,income_type,amount_minor,paid_at)
         VALUES ($1,$2,$3,'tuition',$4,'2030-01-15T10:00:00Z')`,
        [fixture.org, branchId, id, received],
      )
    }
  })
  accountant = await actor(app, fixture.id.acc1!)
  manager = await actor(app, fixture.id.m1!)
  teacher = await actor(app, fixture.id.t1!)
})

afterAll(async () => {
  await app.close()
})

async function setOverrides(userId: string, overrides: Record<string, boolean>) {
  await withTenant(app.db, adminCtx(fixture.org), async (tx) => {
    await tx.query('DELETE FROM user_permission_overrides WHERE user_id=$1', [userId])
    for (const [permission, granted] of Object.entries(overrides)) {
      await tx.query(
        'INSERT INTO user_permission_overrides (organization_id,user_id,permission,granted) VALUES ($1,$2,$3,$4)',
        [fixture.org, userId, permission, granted],
      )
    }
  })
}

async function exportCount() {
  return withTenant(
    app.db,
    adminCtx(fixture.org),
    async (tx) =>
      (
        await tx.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM audit_logs
         WHERE actor_user_id=$1 AND action IN ('export.finance','export.students','export.attendance')`,
          [fixture.id.acc1],
        )
      ).rows[0]!.n,
  )
}

function binary(res: request.Response, callback: (err: Error | null, body: Buffer) => void) {
  const chunks: Buffer[] = []
  res.on('data', (chunk: Buffer) => chunks.push(chunk))
  res.on('end', () => callback(null, Buffer.concat(chunks)))
}

async function financeWorkbook() {
  const response = await accountant.get(`/reports/finance.xlsx?${range}`).buffer(true).parse(binary)
  expect(response.status).toBe(200)
  expect(response.headers['content-type']).toContain(
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  )
  expect(response.headers['cache-control']).toBe('private, no-store')
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(response.body as Parameters<typeof book.xlsx.load>[0])
  return book
}

describe('accountant report privacy', () => {
  it.each([
    ['student JSON', '/reports/students'],
    ['student Excel', '/reports/students.xlsx'],
    ['attendance JSON', `/reports/attendance?${range}`],
    ['attendance Excel', `/reports/attendance.xlsx?${range}`],
  ])(
    'denies %s before data or an export audit, including a supplied studentId query',
    async (_label, path) => {
      const before = await exportCount()
      for (const target of [
        path,
        `${path}${path.includes('?') ? '&' : '?'}studentId=${studentId}`,
      ]) {
        const response = await accountant.get(target)
        expect(response.status).toBe(403)
        expect(response.body.error.code).toBe('FORBIDDEN')
        expect(response.body).not.toHaveProperty('rows')
        expect(JSON.stringify(response.body)).not.toContain(privateGuardian)
        expect(JSON.stringify(response.body)).not.toContain(privateNote)
        expect(response.headers['content-disposition']).toBeUndefined()
      }
      expect(await exportCount()).toBe(before)
    },
  )

  it('denies the single-child report and attendance sheet while an authorized manager can read real private rows', async () => {
    const me = await accountant.get('/auth/me')
    expect(me.body.permissions).toContain('reports')
    expect(me.body.permissions).not.toContain('students')
    expect(me.body.permissions).not.toContain('attendance')
    expect((await accountant.get(`/reports/students/${studentId}`)).status).toBe(403)
    expect((await accountant.get(`/reports/attendance-sheet/${classId}/2030-01.xlsx`)).status).toBe(
      403,
    )
    const students = await manager.get('/reports/students')
    expect(students.status).toBe(200)
    expect(students.body.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: studentId, dob: privateDOB, guardian: privateGuardian }),
      ]),
    )
    const attendance = await manager.get(`/reports/attendance?${range}`)
    expect(attendance.status).toBe(200)
    expect(attendance.body.rows).toEqual(
      expect.arrayContaining([expect.objectContaining({ studentId, note: privateNote })]),
    )
  })

  it('keeps financial JSON and Excel scoped to the accountant branch without student private fields', async () => {
    const report = await accountant.get(`/reports/finance?${range}`)
    expect(report.status).toBe(200)
    expect(report.headers['cache-control']).toBe('private, no-store')
    expect(report.body.summary).toMatchObject({ revenue: 1500, outstanding: 3000 })
    expect(report.body.topDebtors).toEqual([
      {
        accountId: expect.any(String),
        studentId,
        studentName: 'Finance account child',
        serviceAccountId: null,
        serviceName: 'الحضانة',
        currency: 'EGP',
        outstandingMinor: 3000,
      },
    ])
    const json = JSON.stringify(report.body)
    for (const privateValue of [
      privateGuardian,
      privateNote,
      privateDOB,
      'PRIVATE address',
      'PRIVATE other branch child',
    ]) {
      expect(json).not.toContain(privateValue)
    }
    const before = await exportCount()
    const book = await financeWorkbook()
    expect(book.getWorksheet('Summary')!.getCell('B2').value).toBe(15)
    const debtors = book.getWorksheet('Debtors')!
    expect(debtors.rowCount).toBe(2)
    expect(debtors.getCell('A2').value).toBe('Finance account child')
    expect(debtors.getCell('B2').value).toBe('الحضانة')
    expect(debtors.getCell('C2').value).toBe('EGP')
    expect(debtors.getCell('D2').value).toBe(30)
    const allCells: unknown[] = []
    for (const sheet of book.worksheets) sheet.eachRow((row) => allCells.push(row.values))
    for (const privateValue of [
      privateGuardian,
      privateNote,
      privateDOB,
      'PRIVATE address',
      'PRIVATE other branch child',
    ]) {
      expect(JSON.stringify(allCells)).not.toContain(privateValue)
    }
    expect(await exportCount()).toBe(before + 1)
  })

  it('revokes finance export on the next request with the same session while preserving financial reads', async () => {
    const before = await exportCount()
    await setOverrides(fixture.id.acc1!, { 'finance.export': false })
    try {
      expect((await accountant.get(`/reports/finance?${range}`)).status).toBe(200)
      const denied = await accountant.get(`/reports/finance.xlsx?${range}`)
      expect(denied.status).toBe(403)
      expect(denied.body.error.code).toBe('FORBIDDEN')
      expect(denied.headers['content-disposition']).toBeUndefined()
      expect(await exportCount()).toBe(before)
    } finally {
      await setOverrides(fixture.id.acc1!, {})
    }
    await financeWorkbook()
    expect(await exportCount()).toBe(before + 1)
  })

  it('an export capability cannot bypass a revoked finance section or grant financial reports to a teacher', async () => {
    await setOverrides(fixture.id.acc1!, { finance: false, 'finance.export': true })
    await setOverrides(fixture.id.t1!, { finance: true, 'finance.export': true, reports: true })
    try {
      for (const caller of [accountant, teacher]) {
        expect((await caller.get(`/reports/finance?${range}`)).status).toBe(403)
        expect((await caller.get(`/reports/finance.xlsx?${range}`)).status).toBe(403)
      }
    } finally {
      await setOverrides(fixture.id.acc1!, {})
      await setOverrides(fixture.id.t1!, {})
    }
    expect((await accountant.get(`/reports/finance?${range}`)).status).toBe(200)
  })
})
