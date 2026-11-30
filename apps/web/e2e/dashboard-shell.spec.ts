import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from './fixtures'
import { accounts, signIn } from './helpers'
import { expectReadFailure, failRead } from './query-error-cases'

const firstBranch = '00000000-0000-4000-8000-00000000d301'
const secondBranch = '00000000-0000-4000-8000-00000000d302'
const dashboardRead = /\/api\/dashboard\/overview(?:\?|$)/
const screenshotDirectory = path.resolve(import.meta.dirname, '../../../.data/qa/dashboard')

const managerPermissions = [
  'dashboard',
  'students',
  'classes',
  'teachers',
  'attendance',
  'lms',
  'finance',
  'payroll',
  'reports',
  'users',
  'meetings',
  'transport',
]

/** UI acceptance fixtures only: the underlying signed-in session remains a real teacher. */
async function fixtureStaff(page: Page, kind: 'manager' | 'cashier') {
  await page.route('**/api/auth/me', async (route) => {
    const response = await route.fetch()
    const actual = (await response.json()) as Record<string, unknown>
    await route.fulfill({
      json: {
        ...actual,
        name: kind === 'manager' ? 'سارة أحمد' : 'محمود محمد',
        role: kind === 'manager' ? 'branch_manager' : 'custom_staff',
        customRoleId: kind === 'cashier' ? '00000000-0000-4000-8000-00000000d303' : null,
        customRoleName: kind === 'cashier' ? 'محاسب التحصيل' : null,
        branchIds: [firstBranch, secondBranch],
        classIds: [],
        scopeMode: 'branches',
        permissions:
          kind === 'manager'
            ? managerPermissions
            : ['dashboard', 'finance', 'finance.read', 'finance.collect', 'finance.receipts'],
      },
    })
  })
  await page.route(/\/api\/branches(?:\?|$)/, (route) =>
    route.fulfill({
      json: {
        items: [
          { id: firstBranch, name: 'فرع النزهة', status: 'active' },
          { id: secondBranch, name: 'فرع المعادي', status: 'active' },
        ],
        nextCursor: null,
      },
    }),
  )
}

function overview(branchId: string | null = null, refreshed = false) {
  return {
    generatedAt: '2026-10-08T09:45:00.000Z',
    date: '2026-10-08',
    canViewFinance: true,
    scope: { branchId, branchName: branchId === firstBranch ? 'فرع النزهة' : null },
    kpis: {
      activeStudents: branchId ? 18 : refreshed ? 37 : 36,
      activeTeachers: 6,
      activeClasses: 3,
      todayPresent: branchId ? 14 : refreshed ? 29 : 28,
      todayAbsent: branchId ? 2 : 4,
      todayLate: branchId ? 1 : 2,
      todayUnmarked: branchId ? 1 : 2,
      todayRate: !branchId && refreshed ? 84 : 83,
      monthRevenueMinor: 6_250_000,
      monthNetMinor: 4_180_000,
      outstandingMinor: 920_000,
      pendingPayroll: 3,
      overdueInvoices: 4,
    },
    attendanceTrend: Array.from({ length: 7 }, (_, index) => ({
      date: `2026-10-${String(index + 2).padStart(2, '0')}`,
      present: 24 + Math.min(index, 4),
      absent: index === 6 ? 4 : 5 - Math.min(index, 3),
      late: 2,
    })),
    recentStudents: [
      {
        id: '00000000-0000-4000-8000-00000000d304',
        name: 'طفل اختبار الواجهة',
        className: 'فصل النجوم',
        createdAt: '2026-10-08T08:00:00.000Z',
      },
    ],
    // The cashier test deliberately receives obsolete, overbroad alert data.
    // The interface must still hide every destination outside its current grants.
    alerts: [
      { type: 'danger', code: 'overdue_invoices', count: 4, href: '/finance' },
      { type: 'warning', code: 'pending_payroll', count: 3, href: '/payroll' },
      { type: 'warning', code: 'attendance_unmarked', count: 2, href: '/attendance' },
      { type: 'info', code: 'absent_today', count: 4, href: '/attendance' },
    ],
  }
}

test('teacher dashboard offers attendance without financial indicators or destinations', async ({
  page,
}) => {
  await signIn(page, accounts.teacher, /\/app$/)
  await expect(page.getByRole('heading', { name: /أهلاً/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'مهام اليوم', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'الوصول السريع', exact: true })).toBeVisible()
  await expect(
    page.getByRole('heading', { name: 'الحضور في آخر 7 أيام', exact: true }),
  ).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'القائمة الرئيسية' })).toBeVisible()
  await expect(page.locator('main a[href^="/app/finance"]')).toHaveCount(0)
  await expect(
    page.getByRole('navigation').getByRole('link', { name: 'الحسابات', exact: true }),
  ).toHaveCount(0)
  await expect(page.getByText('إيرادات هذا الشهر', { exact: true })).toHaveCount(0)
})

test('cashier UI fixture hides student details and academic tasks even with obsolete alerts', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await fixtureStaff(page, 'cashier')
  await page.route(dashboardRead, (route) => route.fulfill({ json: overview() }))
  await signIn(page, accounts.teacher, /\/app$/)
  const main = page.getByRole('main')
  await expect(page.getByRole('heading', { name: /أهلاً، محمود/ })).toBeVisible()
  await expect(main.locator('a[href^="/app/finance"]')).not.toHaveCount(0)
  await expect(main.locator('a[href^="/app/students"]')).toHaveCount(0)
  await expect(main.locator('a[href^="/app/attendance"]')).toHaveCount(0)
  await expect(main.locator('a[href^="/app/payroll"]')).toHaveCount(0)
  await expect(main.locator('a[href^="/app/reports"]')).toHaveCount(0)
  await expect(main.getByText('طفل اختبار الواجهة', { exact: true })).toHaveCount(0)
  await expect(
    page.getByRole('heading', { name: 'الحضور في آخر 7 أيام', exact: true }),
  ).toHaveCount(0)
  await expect(main.locator('a[href="/app/finance?tab=invoices&status=overdue"]')).toHaveCount(1)
  mkdirSync(screenshotDirectory, { recursive: true })
  await page.screenshot({
    path: path.join(screenshotDirectory, 'cashier-desktop.png'),
    fullPage: true,
  })
})

test('manager UI fixture automatically refreshes live values and preserves the selected branch', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await fixtureStaff(page, 'manager')
  let refreshed = false
  const requestedBranches: (string | null)[] = []
  await page.route(dashboardRead, (route) => {
    const branchId = new URL(route.request().url()).searchParams.get('branchId')
    requestedBranches.push(branchId)
    return route.fulfill({ json: overview(branchId, refreshed) })
  })
  await signIn(page, accounts.teacher, /\/app$/)
  const indicators = page.getByRole('region', { name: 'المؤشرات', exact: true })
  await expect(indicators.getByText('36', { exact: true })).toBeVisible()
  await expect(
    page
      .getByRole('navigation', { name: 'القائمة الرئيسية' })
      .getByRole('heading', { name: 'التعليم والتشغيل', exact: true }),
  ).toBeVisible()
  mkdirSync(screenshotDirectory, { recursive: true })
  await page.screenshot({
    path: path.join(screenshotDirectory, 'dashboard-desktop.png'),
    fullPage: true,
  })
  refreshed = true
  await expect(page.getByRole('button', { name: 'تحديث المؤشرات', exact: true })).toHaveCount(0)
  await expect(indicators.getByText('37', { exact: true })).toBeVisible({ timeout: 7_000 })
  const picker = page.getByRole('banner').getByRole('combobox', { name: 'الفرع', exact: true })
  await expect(picker).toHaveCount(1)
  await picker.selectOption(firstBranch)
  await expect.poll(() => requestedBranches.at(-1)).toBe(firstBranch)
  await expect(indicators.getByText('18', { exact: true })).toBeVisible()
  await page.reload()
  await expect(picker).toHaveValue(firstBranch)
  await expect(indicators.getByText('18', { exact: true })).toBeVisible()
})

test('dashboard pauses polling while hidden and immediately refreshes on simulated return', async ({
  page,
}) => {
  await fixtureStaff(page, 'manager')
  let refreshed = false
  let reads = 0
  await page.route(dashboardRead, (route) => {
    reads += 1
    return route.fulfill({ json: overview(null, refreshed) })
  })
  await signIn(page, accounts.teacher, /\/app$/)
  const indicators = page.getByRole('region', { name: 'المؤشرات', exact: true })
  await expect(indicators.getByText('36', { exact: true })).toBeVisible()

  // Simulate the browser visibility event using real timers, without mocking QueryClient.
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    })
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
  })
  const readsWhenHidden = reads
  refreshed = true
  // Cross a complete five-second polling interval to prove hidden pages make no read.
  await page.waitForTimeout(6_000)
  expect(reads).toBe(readsWhenHidden)
  await expect(indicators.getByText('36', { exact: true })).toBeVisible()

  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    })
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
  })
  await expect(indicators.getByText('37', { exact: true })).toBeVisible({ timeout: 3_000 })
  expect(reads).toBeGreaterThan(readsWhenHidden)
})

test('overdue-invoice task keeps its invoice filter when opened and reloaded', async ({ page }) => {
  await fixtureStaff(page, 'manager')
  await page.route(dashboardRead, (route) => route.fulfill({ json: overview() }))
  await signIn(page, accounts.teacher, /\/app$/)
  const overdue = page.locator('main a[href="/app/finance?tab=invoices&status=overdue"]')
  await expect(overdue).toHaveCount(1)
  await overdue.click()
  await expect(page).toHaveURL(/\/app\/finance\?tab=invoices&status=overdue$/)
  await page.reload()
  await expect(page).toHaveURL(/\/app\/finance\?tab=invoices&status=overdue$/)
})

test('an offline first dashboard read shows Retry without invented zero statistics', async ({
  page,
}) => {
  await page.route(dashboardRead, (route) => failRead(route, 'offline'))
  await signIn(page, accounts.teacher, /\/app$/)
  await expectReadFailure(page, 'offline')
  await expect(page.getByRole('region', { name: 'المؤشرات', exact: true })).toHaveCount(0)
  await expect(page.getByText('لا يوجد أطفال مسجلون بعد', { exact: true })).toHaveCount(0)
  await page.unroute(dashboardRead)
  await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click()
  await expect(page.getByRole('region', { name: 'المؤشرات', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'إعادة المحاولة', exact: true })).toHaveCount(0)
})
