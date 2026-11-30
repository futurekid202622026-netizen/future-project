import ExcelJS from 'exceljs'
import type { Permission } from '@fk/shared'
import type request from 'supertest'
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
let accountant: Actor
let foreignAdmin: Actor
let classA: string
const kids: Record<string, string> = {}

let seq = 0
const phone = () => `010${String(7_000_000 + Math.floor(Math.random() * 2_000_000))}${seq++ % 10}`
const today = () => new Date().toISOString().slice(0, 10)
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10)

async function register(
  name: string,
  branchId: string | undefined,
  classId: string | null,
  fee = 0,
) {
  const res = await admin.post('/students', {
    branchId,
    classId,
    name,
    dob: '2022-05-01',
    guardians: [{ name: `Parent ${name}`, phone: phone(), relation: 'mother' }],
    enrollment: { consent: true, monthlyFeeMinor: fee, feeCycle: 'monthly' },
  })
  expect(res.status, JSON.stringify(res.body)).toBe(201)
  return res.body.id as string
}

function binary(res: request.Response, callback: (err: Error | null, body: Buffer) => void) {
  const chunks: Buffer[] = []
  res.on('data', (chunk: Buffer) => chunks.push(chunk))
  res.on('end', () => callback(null, Buffer.concat(chunks)))
}

async function workbook(res: request.Response) {
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(res.body as Parameters<typeof book.xlsx.load>[0])
  return book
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
  accountant = await actor(app, fx.id.acc1!)
  foreignAdmin = await actor(app, other.id.admin!)
  classA = (
    await admin.post('/classes', { branchId: fx.id.a1, name: 'Sun', teacherIds: [fx.id.t1] })
  ).body.id
  kids.ali = await register('Ali', fx.id.a1, classA, 100_000)
  kids.badr = await register('=HYPERLINK("http://evil.example","click")', fx.id.a1, classA)
  kids.far = await register('Far away', fx.id.a2, null, 90_000)
  await manager.put(`/attendance/classes/${classA}/days/${today()}`, {
    records: [
      { studentId: kids.ali, status: 'present' },
      { studentId: kids.badr, status: 'absent' },
    ],
  })
  await manager.put(`/attendance/classes/${classA}/days/${daysAgo(1)}`, {
    records: [{ studentId: kids.ali, status: 'late' }],
  })
  await manager.post('/finance/invoices', {
    studentId: kids.ali,
    feeType: 'tuition',
    amountMinor: 100_000,
    dueOn: daysAgo(40),
  })
  await accountant.post('/finance/payments', {
    studentId: kids.ali,
    incomeType: 'tuition',
    amountMinor: 40_000,
  })
  await admin.post('/finance/invoices', {
    studentId: kids.far,
    feeType: 'tuition',
    amountMinor: 90_000,
    dueOn: daysAgo(5),
  })
  await manager.put(`/users/${fx.id.t1}/profile`, {
    baseSalaryMinor: 600_000,
    expectedRevision: (await manager.get(`/users/${fx.id.t1}/profile`)).body.revision,
  })
  const payroll = await manager.post('/payroll/generate', {
    branchId: fx.id.a1,
    month: `${today().slice(0, 7)}-01`,
  })
  expect(payroll.status, JSON.stringify(payroll.body)).toBe(200)
})
afterAll(async () => {
  await app.close()
})

describe('dashboard', () => {
  async function customMember(permissions: Permission[]) {
    const suffix = `${Date.now()}-${seq++}`
    const definition = await admin.post('/roles', {
      name: `Dashboard ${suffix}`,
      permissions,
      scopeMode: 'branches',
      requireMfa: false,
      status: 'active',
    })
    expect(definition.status, JSON.stringify(definition.body)).toBe(201)
    const user = await admin.post('/users', {
      name: `Dashboard member ${suffix}`,
      email: `dashboard-${suffix}@fk.test`,
      role: 'custom_staff',
      customRoleId: definition.body.id,
      branchIds: [fx.id.a1],
    })
    expect(user.status, JSON.stringify(user.body)).toBe(201)
    return { id: user.body.id as string, caller: await actor(app, user.body.id) }
  }

  it('a manager sees their branch: children, attendance today, money and alerts', async () => {
    const res = await manager.get('/dashboard/overview')
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    expect(res.headers['cache-control']).toBe('private, no-store')
    expect(res.body.kpis).toMatchObject({
      activeStudents: 2,
      activeClasses: 1,
      todayPresent: 1,
      todayAbsent: 1,
      todayUnmarked: 0,
      todayRate: 50,
      outstandingMinor: 60_000,
      overdueInvoices: 1,
      monthRevenueMinor: 40_000,
    })
    expect(res.body.canViewFinance).toBe(true)
    expect(res.body.attendanceTrend).toHaveLength(7)
    expect(res.body.attendanceTrend.at(-1)).toMatchObject({ date: today(), present: 1, absent: 1 })
    expect(res.body.alerts.map((a: { code: string }) => a.code)).toEqual(
      expect.arrayContaining(['overdue_invoices', 'absent_today']),
    )
    expect(res.body.recentStudents.map((s: { id: string }) => s.id)).not.toContain(kids.far)
  })

  it('a teacher sees their classes and no money; another organization sees none of it', async () => {
    const res = await teacher.get('/dashboard/overview')
    expect(res.status).toBe(200)
    expect(res.body.canViewFinance).toBe(false)
    expect(res.body.finance).toBeNull()
    expect(res.body.kpis).toMatchObject({
      activeStudents: 2,
      activeTeachers: 0,
      monthRevenueMinor: 0,
      outstandingMinor: 0,
    })
    const foreign = await foreignAdmin.get('/dashboard/overview')
    expect(foreign.body.kpis.activeStudents).toBe(0)
    expect(foreign.body.kpis.outstandingMinor).toBe(0)
  })

  it('the super admin sees every branch or one; a manager cannot ask for someone else’s', async () => {
    const all = await admin.get('/dashboard/overview')
    expect(all.body.kpis.activeStudents).toBe(3)
    expect(all.body.kpis.outstandingMinor).toBe(150_000)
    const one = await admin.get(`/dashboard/overview?branchId=${fx.id.a2}`)
    expect(one.body.kpis.activeStudents).toBe(1)
    expect(one.body.scope.branchName).toBe('Branch Two')
    expect((await manager.get(`/dashboard/overview?branchId=${fx.id.a2}`)).status).toBe(403)
    expect((await manager2.get('/dashboard/overview')).body.kpis.activeStudents).toBe(1)
  })

  it('a collection-only custom role gets finance without child, attendance or payroll data', async () => {
    const { caller } = await customMember([
      'dashboard',
      'finance',
      'finance.read',
      'finance.collect',
      'finance.receipts',
    ])
    const res = await caller.get('/dashboard/overview')
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    expect(res.body.canViewFinance).toBe(true)
    expect(res.body.kpis).toMatchObject({
      activeStudents: 0,
      activeClasses: 0,
      activeTeachers: 0,
      todayPresent: 0,
      todayAbsent: 0,
      todayLate: 0,
      todayUnmarked: 0,
      todayRate: 0,
      pendingPayroll: 0,
      monthRevenueMinor: 40_000,
      outstandingMinor: 60_000,
      overdueInvoices: 1,
    })
    expect(res.body.recentStudents).toEqual([])
    expect(res.body.attendanceTrend).toEqual([])
    expect(res.body.alerts.map((alert: { code: string }) => alert.code)).toEqual([
      'overdue_invoices',
    ])
    expect((await caller.get(`/students/${kids.ali}`)).status).toBe(403)
  })

  it('student read alone does not synthesize missing-attendance tasks', async () => {
    const { caller } = await customMember(['dashboard', 'students', 'students.read'])
    const res = await caller.get('/dashboard/overview')
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    expect(res.body.kpis).toMatchObject({ activeStudents: 2, todayUnmarked: 0, todayRate: 0 })
    expect(res.body.recentStudents.map((student: { id: string }) => student.id)).toEqual(
      expect.arrayContaining([kids.ali, kids.badr]),
    )
    expect(res.body.recentStudents).toHaveLength(2)
    expect(res.body.attendanceTrend).toEqual([])
    expect(res.body.finance).toBeNull()
    expect(res.body.alerts).toEqual([])
  })

  it('a payroll reader sees pending payroll without needing a finance grant', async () => {
    const { caller } = await customMember(['dashboard', 'payroll', 'payroll.read'])
    const res = await caller.get('/dashboard/overview')
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    expect(res.body.canViewFinance).toBe(false)
    expect(res.body.finance).toBeNull()
    expect(res.body.kpis).toMatchObject({ pendingPayroll: 1, overdueInvoices: 0 })
    expect(res.body.recentStudents).toEqual([])
    expect(res.body.attendanceTrend).toEqual([])
    expect(res.body.alerts).toEqual([
      { type: 'warning', code: 'pending_payroll', count: 1, href: '/payroll' },
    ])
  })

  it('the legacy accountant receives no student names, classes or attendance through overview', async () => {
    const res = await accountant.get('/dashboard/overview')
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    expect(res.body.kpis).toMatchObject({
      activeStudents: 0,
      activeClasses: 0,
      todayUnmarked: 0,
      pendingPayroll: 1,
      outstandingMinor: 60_000,
    })
    expect(res.body.recentStudents).toEqual([])
    expect(res.body.attendanceTrend).toEqual([])
    expect(
      res.body.alerts.every((alert: { code: string }) => !alert.code.includes('attendance')),
    ).toBe(true)
  })

  it('revoking attendance read removes its trend and tasks from an existing session immediately', async () => {
    const { id, caller } = await customMember([
      'dashboard',
      'students',
      'students.read',
      'classes',
      'classes.read',
      'attendance',
      'attendance.read',
    ])
    const before = await caller.get('/dashboard/overview')
    expect(before.status, JSON.stringify(before.body)).toBe(200)
    expect(before.body.attendanceTrend).toHaveLength(7)
    expect(before.body.kpis.todayAbsent).toBe(1)
    expect(before.body.alerts.map((alert: { code: string }) => alert.code)).toContain(
      'absent_today',
    )
    const revoke = await admin.put(`/users/${id}/permissions`, {
      permissions: { 'attendance.read': false },
    })
    expect(revoke.status, JSON.stringify(revoke.body)).toBe(200)
    const after = await caller.get('/dashboard/overview')
    expect(after.status).toBe(200)
    expect(after.body.kpis).toMatchObject({
      activeStudents: 2,
      todayPresent: 0,
      todayAbsent: 0,
      todayUnmarked: 0,
    })
    expect(after.body.attendanceTrend).toEqual([])
    expect(after.body.alerts).toEqual([])
  })
})

describe('teacher directory', () => {
  it('is for people with the teachers permission, scoped to their branches', async () => {
    const res = await manager.get('/teachers')
    expect(res.status).toBe(200)
    expect(res.body.items.map((t: { id: string }) => t.id)).toEqual([fx.id.t1])
    expect(res.body.items[0].classes).toEqual([{ id: classA, name: 'Sun' }])
    expect((await accountant.get('/teachers')).status).toBe(200)
    expect((await teacher.get('/teachers')).status).toBe(403)
    expect((await manager.get(`/teachers/${fx.id.t2}`)).status).toBe(404)
    expect((await admin.get('/teachers')).body.items).toHaveLength(2)
  })
})

describe('reports', () => {
  it('lists children with totals only when both reports and student access are allowed', async () => {
    const res = await manager.get('/reports/students')
    expect(res.status).toBe(200)
    expect(res.body.totals).toMatchObject({ active: 2, total: 2 })
    expect(res.body.rows.map((r: { id: string }) => r.id)).not.toContain(kids.far)
    expect((await teacher.get('/reports/students')).status).toBe(403)
    expect((await accountant.get('/reports/students')).status).toBe(403)
    expect((await foreignAdmin.get('/reports/students')).body.totals.total).toBe(0)
  })

  it('exports to Excel with right-to-left sheets and no formula injection', async () => {
    const res = await manager.get('/reports/students.xlsx').buffer(true).parse(binary)
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toContain('spreadsheetml')
    expect(res.headers['content-disposition']).toContain('students.xlsx')
    const book = await workbook(res)
    const sheet = book.getWorksheet('Students')!
    expect(sheet.views[0]).toMatchObject({ rightToLeft: true })
    const names = sheet.getColumn(1).values.filter(Boolean).map(String)
    expect(names).toContain('Ali')
    const dangerous = names.find((value) => value.includes('HYPERLINK'))!
    expect(dangerous.startsWith("'")).toBe(true)
    for (const row of sheet.getSheetValues()) {
      for (const cell of (row as unknown[]) ?? []) {
        expect(typeof cell === 'object' && cell !== null && 'formula' in cell).toBe(false)
      }
    }
  })

  it('summarize attendance over a bounded period', async () => {
    const res = await manager.get(
      `/reports/attendance?from=${daysAgo(7)}&to=${today()}&classId=${classA}`,
    )
    expect(res.status).toBe(200)
    expect(res.body.summary).toMatchObject({ present: 1, absent: 1, late: 1, total: 3, rate: 66.7 })
    expect(res.body.byClass[0]).toMatchObject({ className: 'Sun', total: 3 })
    expect((await manager.get(`/reports/attendance?from=2026-01-01&to=2026-12-31`)).status).toBe(
      400,
    )
    expect((await manager.get(`/reports/attendance?from=${today()}&to=${daysAgo(3)}`)).status).toBe(
      400,
    )
    const xlsx = await manager
      .get(`/reports/attendance.xlsx?from=${daysAgo(7)}&to=${today()}`)
      .buffer(true)
      .parse(binary)
    expect(xlsx.status).toBe(200)
    expect((await workbook(xlsx)).getWorksheet('Attendance')!.rowCount).toBe(4)
  })

  it('produce a month sheet per class with a letter per day', async () => {
    const res = await teacher
      .get(`/reports/attendance-sheet/${classA}/${today().slice(0, 7)}.xlsx`)
      .buffer(true)
      .parse(binary)
    expect(res.status).toBe(200)
    const book = await workbook(res)
    const sheet = book.worksheets[0]!
    const header = sheet.getRow(1).values as unknown[]
    expect(header).toContain('الاسم')
    expect(header).toContain('حاضر')
    const day = Number(today().slice(8, 10))
    const ali = sheet.getRows(2, sheet.rowCount - 1)!.find((row) => row.getCell(1).value === 'Ali')!
    expect(ali.getCell(1 + day).value).toBe('ح')
    expect(
      (await manager2.get(`/reports/attendance-sheet/${classA}/${today().slice(0, 7)}.xlsx`))
        .status,
    ).toBe(404)
  })

  it('give finance staff the money picture with ageing and top debtors', async () => {
    const res = await accountant.get(`/reports/finance?from=${daysAgo(30)}&to=${today()}`)
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    expect(res.body.summary).toMatchObject({ revenue: 40_000, outstanding: 60_000, net: 40_000 })
    expect(res.body.aging.days31to60Minor).toBe(60_000)
    expect(res.body.topDebtors[0]).toMatchObject({ studentId: kids.ali, outstandingMinor: 60_000 })
    expect((await teacher.get(`/reports/finance?from=${daysAgo(30)}&to=${today()}`)).status).toBe(
      403,
    )
    const all = await admin.get(`/reports/finance?from=${daysAgo(30)}&to=${today()}`)
    expect(all.body.aging.days1to30Minor).toBe(90_000)
    const xlsx = await accountant
      .get(`/reports/finance.xlsx?from=${daysAgo(30)}&to=${today()}`)
      .buffer(true)
      .parse(binary)
    expect((await workbook(xlsx)).worksheets.map((w) => w.name)).toEqual([
      'Summary',
      'Income',
      'Expenses',
      'Debtors',
    ])
  })

  it('build one child’s report; the money part only for finance staff', async () => {
    await teacher.post('/behavior', {
      studentId: kids.ali,
      type: 'positive',
      description: 'Shared toys',
    })
    const forManager = await manager.get(`/reports/students/${kids.ali}`)
    expect(forManager.status).toBe(200)
    expect(forManager.body.attendanceLast90Days).toMatchObject({ present: 1, late: 1, total: 2 })
    expect(forManager.body.behavior.lastYear.positive).toBe(1)
    expect(forManager.body.finance).toMatchObject({
      billedMinor: 100_000,
      paidMinor: 40_000,
      outstandingMinor: 60_000,
    })
    const forTeacher = await teacher.get(`/reports/students/${kids.ali}`)
    expect(forTeacher.body.finance).toBeNull()
    expect((await manager2.get(`/reports/students/${kids.ali}`)).status).toBe(404)
  })

  it('every export is recorded in the audit log', async () => {
    const res = await admin.get('/audit?entity=report')
    const actions = res.body.items.map((e: { action: string }) => e.action)
    expect(actions).toEqual(
      expect.arrayContaining(['export.students', 'export.attendance', 'export.finance']),
    )
  })
})

describe('audit log', () => {
  it('the super admin reads everything, a manager only their branches, others nothing', async () => {
    const all = await admin.get('/audit?limit=100')
    expect(all.status).toBe(200)
    expect(all.body.items.length).toBeGreaterThan(5)
    const entry = all.body.items.find((e: { action: string }) => e.action === 'payment.create')
    expect(entry).toMatchObject({
      actorUserId: fx.id.acc1,
      actorRole: 'accountant',
      branchId: fx.id.a1,
    })
    expect(entry.actorName).toBe('User acc1')

    const mine = await manager.get('/audit?limit=100')
    expect(mine.body.items.every((e: { branchId: string | null }) => e.branchId === fx.id.a1)).toBe(
      true,
    )
    expect(
      (await manager2.get('/audit?limit=100')).body.items.map(
        (e: { entityId: string }) => e.entityId,
      ),
    ).not.toContain(kids.ali)
    expect((await teacher.get('/audit')).status).toBe(403)
    expect((await accountant.get('/audit')).status).toBe(403)
    expect(
      (await foreignAdmin.get('/audit?limit=100')).body.items.map(
        (e: { entityId: string }) => e.entityId,
      ),
    ).not.toContain(kids.ali)
  })

  it('filters by entity and pages with a cursor', async () => {
    const filtered = await admin.get(`/audit?entity=student&entityId=${kids.ali}`)
    expect(filtered.body.items.length).toBeGreaterThan(0)
    expect(filtered.body.items.every((e: { entityId: string }) => e.entityId === kids.ali)).toBe(
      true,
    )
    const first = await admin.get('/audit?limit=3')
    const second = await admin.get(`/audit?limit=3&cursor=${first.body.nextCursor}`)
    const ids = [...first.body.items, ...second.body.items].map((e: { id: string }) => e.id)
    expect(new Set(ids).size).toBe(6)
  })
})
