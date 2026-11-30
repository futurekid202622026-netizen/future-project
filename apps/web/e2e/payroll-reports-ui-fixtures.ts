import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { expect, type Page, type Request, type Route } from './fixtures'
import { accounts, signIn } from './helpers'

export const prBranch = '00000000-0000-4000-8000-00000000fa01'
export const prOtherBranch = '00000000-0000-4000-8000-00000000fa02'
export const prClass = '00000000-0000-4000-8000-00000000fa03'
export const prBranchName = 'فرع اختبار الرواتب والتقارير'
export const prOtherBranchName = 'الفرع الآخر لاختبار الرواتب والتقارير'
export const prDraftId = '00000000-0000-4000-8000-00000000fa04'
export const prFinalId = '00000000-0000-4000-8000-00000000fa05'

export const prDraft = {
  id: prDraftId,
  userId: '00000000-0000-4000-8000-00000000fa06',
  userName: 'موظفة مسودة اختبار الواجهة',
  branchId: prBranch,
  month: '2026-09-01',
  status: 'draft',
  baseSalaryMinor: 100000,
  absenceDays: 0,
  absenceDeductionMinor: 0,
  netMinor: 110000,
  paidMinor: 0,
  notes: 'ملاحظة مصطنعة للعرض فقط',
  adjustments: [
    {
      id: '00000000-0000-4000-8000-00000000fa07',
      type: 'bonus',
      amountMinor: 10000,
      note: 'مكافأة محفوظة لاختبار العرض',
    },
  ],
  payouts: [] as {
    id: string
    amountMinor: number
    paidAt: string
    method: string
    note: string
    reversesPayoutId: string | null
    reversedMinor: number
  }[],
}

export const prFinal = {
  ...prDraft,
  id: prFinalId,
  userName: 'موظفة صرف اختبار الواجهة',
  status: 'finalized',
  netMinor: 100000,
  paidMinor: 25000,
  adjustments: [],
  payouts: [
    {
      id: '00000000-0000-4000-8000-00000000fa08',
      amountMinor: 25000,
      paidAt: '2026-09-30',
      method: 'cash',
      note: '',
      reversesPayoutId: null,
      reversedMinor: 0,
    },
  ],
}

type Read = (route: Route, url: URL) => Promise<void>

/** Real teacher login; all financial/report reads and writes are isolated HTTP fixtures. */
export async function fixturePayrollReports(
  page: Page,
  options: {
    actor?: 'manager' | 'readonly' | 'finance-only' | 'teacher' | 'teacher-finance'
    payrollRead?: Read
    detailRead?: Read
    studentsRead?: Read
    attendanceRead?: Read
    financeRead?: Read
    classesRead?: Read
    payrollRows?: (typeof prDraft)[]
  } = {},
) {
  const actor = options.actor ?? 'manager'
  const isTeacher = actor === 'teacher' || actor === 'teacher-finance'
  const reads: URL[] = []
  const writes: Request[] = []
  const exports: URL[] = []
  const privateReads: string[] = []
  await page.route('**/api/auth/me', async (route) => {
    const response = await route.fetch()
    const actual = (await response.json()) as { role: string }
    expect(actual.role).toBe('teacher')
    const financial = ['finance', 'finance.read', 'reports', 'reports.read']
    const permission =
      actor === 'teacher-finance'
        ? ['dashboard', ...financial]
        : actor === 'teacher'
          ? ['dashboard']
          : actor === 'finance-only'
            ? ['dashboard', ...financial]
            : [
                'dashboard',
                'payroll',
                'payroll.read',
                'students',
                'students.read',
                'attendance',
                'attendance.read',
                'classes',
                'classes.read',
                ...financial,
                ...(actor === 'manager'
                  ? ['payroll.write', 'students.export', 'attendance.export', 'finance.export']
                  : []),
              ]
    await route.fulfill({
      json: {
        ...actual,
        role: actor === 'manager' ? 'branch_manager' : isTeacher ? 'teacher' : 'custom_staff',
        name: 'مسؤول اختبار الرواتب والتقارير',
        customRoleId: actor === 'readonly' || actor === 'finance-only' ? prDraftId : null,
        scopeMode: 'branches',
        classIds: [],
        branchIds: [prBranch, prOtherBranch],
        permissions: permission,
      },
    })
  })
  await page.route(/\/api\/branches(?:\?|$)/, (route) =>
    route.fulfill({
      json: {
        items: [
          { id: prBranch, name: prBranchName, status: 'active' },
          { id: prOtherBranch, name: prOtherBranchName, status: 'active' },
        ],
        nextCursor: null,
      },
    }),
  )
  await page.route(
    /\/api\/(?:payroll|reports|classes|users|teachers|students|attendance|finance)(?:\/|\?|$)/,
    async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (request.method() !== 'GET') {
        writes.push(request)
        return route.fulfill({ status: 405, json: { error: { code: 'FIXTURE_UNEXPECTED' } } })
      }
      reads.push(url)
      if (url.pathname.endsWith('.xlsx')) {
        exports.push(url)
        return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE' } } })
      }
      if (url.pathname === '/api/payroll')
        return options.payrollRead
          ? options.payrollRead(route, url)
          : route.fulfill({
              json: { items: options.payrollRows ?? [prDraft, prFinal], nextCursor: null },
            })
      if (url.pathname.startsWith('/api/payroll/'))
        return options.detailRead
          ? options.detailRead(route, url)
          : route.fulfill({ json: url.pathname.endsWith(prFinalId) ? prFinal : prDraft })
      if (url.pathname === '/api/classes') {
        if (options.classesRead) return options.classesRead(route, url)
        const selected = url.searchParams.get('branchId')
        return route.fulfill({
          json: {
            items: [
              { id: prClass, branchId: prBranch, name: 'فصل اختبار التقارير', status: 'active' },
              {
                id: '00000000-0000-4000-8000-00000000fa09',
                branchId: prOtherBranch,
                name: 'فصل الفرع الآخر للتقارير',
                status: 'active',
              },
            ].filter((row) => !selected || row.branchId === selected),
          },
        })
      }
      if (url.pathname === '/api/reports/students') {
        if (options.studentsRead) return options.studentsRead(route, url)
        const offset = Number(url.searchParams.get('offset') ?? 0)
        const total = 51
        const rows = Array.from(
          { length: Math.max(0, Math.min(50, total - offset)) },
          (_, index) => ({
            id: `00000000-0000-4000-8000-${String(50000 + offset + index).padStart(12, '0')}`,
            name: `طالب تقرير الواجهة ${offset + index + 1}`,
            dob: '2022-03-15',
            branch: prBranchName,
            className: 'فصل اختبار التقارير',
            guardian: `ولي أمر تقرير الواجهة ${offset + index + 1}`,
            phone: '+201000000000',
            status: url.searchParams.get('status') || 'active',
          }),
        )
        return route.fulfill({
          json: {
            rows,
            totals: { active: 51, inactive: 0, withdrawn: 0, total },
            totalRows: total,
            nextOffset: offset + rows.length < total ? offset + rows.length : null,
            truncated: false,
          },
        })
      }
      if (url.pathname === '/api/reports/attendance')
        return options.attendanceRead
          ? options.attendanceRead(route, url)
          : route.fulfill({
              json: {
                summary: { present: 7, absent: 1, late: 2, total: 10, rate: 90 },
                byClass: [
                  {
                    classId: prClass,
                    className: 'فصل اختبار التقارير',
                    present: 7,
                    absent: 1,
                    late: 2,
                    total: 10,
                  },
                ],
                rows: [
                  {
                    attendanceId: prFinalId,
                    studentId: prDraftId,
                    date: '2026-10-01',
                    student: 'طالب سجل اختبار الواجهة',
                    className: 'فصل اختبار التقارير',
                    status: 'late',
                    note: 'ملاحظة اختبار الحضور محفوظة',
                  },
                ],
                totalRows: 1,
                nextOffset: null,
              },
            })
      if (url.pathname === '/api/reports/finance')
        return options.financeRead
          ? options.financeRead(route, url)
          : route.fulfill({
              json: {
                summary: {
                  revenue: 300000,
                  expenses: 20000,
                  payroll: 100000,
                  net: 180000,
                  outstanding: 175000,
                },
                aging: {
                  notDueMinor: 50000,
                  days1to30Minor: 125000,
                  days31to60Minor: 0,
                  days61to90Minor: 0,
                  over90Minor: 0,
                },
                topDebtors: [
                  {
                    studentId: prDraftId,
                    studentName: 'مستحقات اختبار التقرير المالي',
                    outstandingMinor: 175000,
                  },
                ],
              },
            })
      privateReads.push(url.pathname)
      return route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
    },
  )
  await signIn(page, accounts.teacher, /\/app$/)
  return { reads, writes, exports, privateReads }
}

export async function refreshPayrollReports(page: Page) {
  await page.clock.fastForward(31_000)
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
}

export async function noPayrollReportsOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
}

export async function payrollReportsScreenshot(page: Page, name: string) {
  const directory = path.resolve(import.meta.dirname, '../../../.data/qa/payroll-reports-ui')
  mkdirSync(directory, { recursive: true })
  await page.screenshot({ path: path.join(directory, name), fullPage: true })
}
