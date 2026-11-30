import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { expect, type Page, type Request, type Route } from './fixtures'
import { accounts, signIn } from './helpers'

export const branchId = '00000000-0000-4000-8000-00000000fd01'
export const studentId = '00000000-0000-4000-8000-00000000fd02'
export const invoices = [
  {
    id: '00000000-0000-4000-8000-00000000fd03',
    studentId,
    studentName: 'طفل اختبار الحسابات',
    studentCode: 'ST-REDESIGN-01',
    branchId,
    branchName: 'فرع اختبار الحسابات',
    feeType: 'tuition',
    description: 'رسوم أكتوبر — قبول الواجهة',
    dueOn: '2026-10-01',
    billedMinor: 125_000,
    paidMinor: 35_000,
    outstandingMinor: 90_000,
    status: 'overdue',
  },
  {
    id: '00000000-0000-4000-8000-00000000fd04',
    studentId: '00000000-0000-4000-8000-00000000fd05',
    studentName: 'طفل اختبار مسدد',
    studentCode: 'ST-REDESIGN-02',
    branchId,
    branchName: 'فرع اختبار الحسابات',
    feeType: 'books',
    description: 'كتب الفصل — قبول الواجهة',
    dueOn: '2026-10-15',
    billedMinor: 80_000,
    paidMinor: 80_000,
    outstandingMinor: 0,
    status: 'paid',
  },
]

// All-filter aggregate deliberately exceeds the visible rows: the UI must not sum a cursor page.
export const summary = {
  invoiceCount: 37,
  billedMinor: 2_345_600,
  paidMinor: 1_234_500,
  outstandingMinor: 1_111_100,
  overdueMinor: 654_300,
}

export const account = {
  id: studentId,
  name: invoices[0]!.studentName,
  branchId,
  branchName: 'فرع اختبار الحسابات',
  code: invoices[0]!.studentCode,
}

export const statement = {
  student: account,
  totals: {
    billedMinor: 125_000,
    paidMinor: 35_000,
    outstandingMinor: 90_000,
    unallocatedMinor: 0,
  },
  invoices: [invoices[0]],
  payments: [
    {
      id: '00000000-0000-4000-8000-00000000fd06',
      paidAt: '2026-10-08T10:00:00Z',
      amountMinor: 35_000,
      method: 'cash',
      incomeType: 'tuition',
      reversesPaymentId: null,
    },
  ],
  invoiceNextCursor: null,
  paymentNextCursor: null,
}

/** Genuine accountant login; only read DTOs are replaced with explicitly synthetic UI data. */
export async function fixtureFinance(
  page: Page,
  options: {
    readOnly?: boolean
    invoiceRead?: (route: Route, url: URL) => Promise<void>
  } = {},
) {
  const reads: URL[] = []
  const financialWrites: Request[] = []
  const privateStudentReads: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname.startsWith('/api/students')) privateStudentReads.push(url.pathname)
  })
  await page.route('**/api/auth/me', async (route) => {
    const response = await route.fetch()
    const me = (await response.json()) as { role: string; permissions: string[] }
    expect(me.role).toBe('accountant')
    await route.fulfill({
      json: {
        ...me,
        name: 'محاسب اختبار الواجهة',
        ...(options.readOnly
          ? {
              role: 'custom_staff',
              customRoleId: '00000000-0000-4000-8000-00000000fd07',
              customRoleName: 'قراءة الحسابات',
              scopeMode: 'branches',
              classIds: [],
              permissions: ['dashboard', 'finance', 'finance.read', 'finance.receipts'],
            }
          : {}),
      },
    })
  })
  await page.route(/\/api\/branches(?:\?|$)/, async (route) => {
    const response = await route.fetch()
    const body = (await response.json()) as { items: Record<string, unknown>[] }
    await route.fulfill({
      json: {
        ...body,
        items: body.items.map((item, index) => ({ ...item, name: `فرع اختبار ${index + 1}` })),
      },
    })
  })
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() !== 'GET') {
      financialWrites.push(request)
      // Presentation acceptance never executes a real financial command.
      return route.fulfill({ status: 500, json: { error: { code: 'INTERNAL' } } })
    }
    reads.push(url)
    if (url.pathname === '/api/finance/invoices')
      return options.invoiceRead
        ? options.invoiceRead(route, url)
        : route.fulfill({ json: { items: invoices, nextCursor: null, summary } })
    if (url.pathname === '/api/finance/students')
      return route.fulfill({ json: { items: [account], nextCursor: null } })
    if (url.pathname === `/api/finance/students/${studentId}/statement`)
      return route.fulfill({ json: statement })
    if (url.pathname === '/api/finance/summary')
      return route.fulfill({
        json: {
          revenue: 350_000,
          expenses: 100_000,
          payroll: 50_000,
          outstanding: 90_000,
          overdue: 90_000,
          net: 200_000,
          revenueByType: [],
          expensesByCategory: [],
        },
      })
    if (['/api/finance/payments', '/api/finance/expenses'].includes(url.pathname))
      return route.fulfill({ json: { items: [], nextCursor: null } })
    const invoice = invoices.find((item) => url.pathname === `/api/finance/invoices/${item.id}`)
    if (invoice) return route.fulfill({ json: invoice })
    return route.continue()
  })
  await signIn(page, accounts.accountant, /\/app$/)
  return { reads, financialWrites, privateStudentReads }
}

export async function noOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
}

export async function syntheticScreenshot(page: Page, name: string) {
  const directory = path.resolve(import.meta.dirname, '../../../.data/qa/finance-redesign')
  mkdirSync(directory, { recursive: true })
  await page.screenshot({ path: path.join(directory, name), fullPage: true })
}
