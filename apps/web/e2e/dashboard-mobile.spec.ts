import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from './fixtures'
import { accounts, signIn } from './helpers'

test.use({ viewport: { width: 390, height: 844 }, colorScheme: 'light' })

const branchId = '00000000-0000-4000-8000-00000000d311'
const secondBranchId = '00000000-0000-4000-8000-00000000d313'
const screenshotDirectory = path.resolve(import.meta.dirname, '../../../.data/qa/dashboard')

/** Read-only presentation fixtures, using the genuine teacher session for login only. */
async function dashboardFixture(page: Page, kind: 'manager' | 'cashier') {
  await page.route('**/api/auth/me', async (route) => {
    const response = await route.fetch()
    const actual = (await response.json()) as Record<string, unknown>
    await route.fulfill({
      json: {
        ...actual,
        name: kind === 'manager' ? 'سارة أحمد' : 'محمود محمد',
        role: kind === 'manager' ? 'branch_manager' : 'custom_staff',
        customRoleId: kind === 'cashier' ? '00000000-0000-4000-8000-00000000d312' : null,
        customRoleName: kind === 'cashier' ? 'محاسب التحصيل' : null,
        scopeMode: 'branches',
        branchIds: [branchId, secondBranchId],
        classIds: [],
        permissions:
          kind === 'manager'
            ? [
                'dashboard',
                'students',
                'attendance',
                'classes',
                'lms',
                'finance',
                'payroll',
                'reports',
                'users',
              ]
            : ['dashboard', 'finance', 'finance.read', 'finance.collect', 'finance.receipts'],
      },
    })
  })
  await page.route(/\/api\/branches(?:\?|$)/, (route) =>
    route.fulfill({
      json: {
        items: [
          { id: branchId, name: 'فرع النزهة', status: 'active' },
          { id: secondBranchId, name: 'فرع المعادي', status: 'active' },
        ],
        nextCursor: null,
      },
    }),
  )
  await page.route(/\/api\/dashboard\/overview(?:\?|$)/, (route) =>
    route.fulfill({
      json: {
        generatedAt: '2026-10-08T09:45:00.000Z',
        date: '2026-10-08',
        canViewFinance: true,
        scope: { branchId: null, branchName: null },
        kpis: {
          activeStudents: 36,
          activeTeachers: 6,
          activeClasses: 3,
          todayPresent: 28,
          todayAbsent: 4,
          todayLate: 2,
          todayUnmarked: 2,
          todayRate: 83,
          monthRevenueMinor: 6_250_000,
          monthNetMinor: 4_180_000,
          outstandingMinor: 920_000,
          pendingPayroll: 0,
          overdueInvoices: 4,
        },
        attendanceTrend: Array.from({ length: 7 }, (_, index) => ({
          date: `2026-10-${String(index + 2).padStart(2, '0')}`,
          present: 24 + Math.min(index, 4),
          absent: index === 6 ? 4 : 2,
          late: 2,
        })),
        recentStudents: [],
        alerts: [{ type: 'danger', code: 'overdue_invoices', count: 4, href: '/finance' }],
      },
    }),
  )
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(1)
}

test('390px dashboard UI fixture has usable navigation and remembers the chosen theme', async ({
  page,
}) => {
  await dashboardFixture(page, 'manager')
  await signIn(page, accounts.teacher, /\/app$/)
  await expect(page.getByRole('heading', { name: /أهلاً، سارة/ })).toBeVisible()
  await expect(page.getByRole('region', { name: 'المؤشرات', exact: true })).toBeVisible()
  await expectNoHorizontalOverflow(page)
  await page.setViewportSize({ width: 320, height: 844 })
  await expectNoHorizontalOverflow(page)
  await page.setViewportSize({ width: 390, height: 844 })
  mkdirSync(screenshotDirectory, { recursive: true })
  await page.screenshot({
    path: path.join(screenshotDirectory, 'dashboard-mobile.png'),
    fullPage: true,
  })
  await page.getByRole('button', { name: 'تفعيل الوضع الداكن', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect.poll(() => page.evaluate(() => localStorage.getItem('fk.theme'))).toBe('dark')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.getByRole('button', { name: 'تفعيل الوضع الفاتح', exact: true })).toBeVisible()
  await page.screenshot({
    path: path.join(screenshotDirectory, 'dashboard-mobile-dark.png'),
    fullPage: true,
  })
  const bottom = page.getByRole('navigation', { name: 'القائمة السريعة', exact: true })
  await expect(bottom).toBeVisible()
  await bottom.getByRole('button', { name: 'المزيد', exact: true }).click()
  const drawer = page.getByRole('dialog', { name: 'القائمة', exact: true })
  await expect(drawer).toBeVisible()
  await expect(drawer.getByRole('heading', { name: 'التعليم والتشغيل', exact: true })).toBeVisible()
  await expectNoHorizontalOverflow(page)
  await drawer.getByRole('link', { name: 'المنهج والدروس', exact: true }).click()
  await expect(page).toHaveURL(/\/app\/lms$/)
  await expect(drawer).toHaveCount(0)
})

test('cashier mobile UI fixture exposes only its finance and account destinations', async ({
  page,
}) => {
  await dashboardFixture(page, 'cashier')
  await signIn(page, accounts.teacher, /\/app$/)
  await expect(page.getByRole('heading', { name: /أهلاً، محمود/ })).toBeVisible()
  await expect(page.locator('main a[href^="/app/finance"]')).not.toHaveCount(0)
  await expect(page.locator('main a[href^="/app/students"]')).toHaveCount(0)
  await expect(page.locator('main a[href^="/app/attendance"]')).toHaveCount(0)
  await expectNoHorizontalOverflow(page)
  mkdirSync(screenshotDirectory, { recursive: true })
  await page.screenshot({
    path: path.join(screenshotDirectory, 'cashier-mobile.png'),
    fullPage: true,
  })
  const bottom = page.getByRole('navigation', { name: 'القائمة السريعة', exact: true })
  await expect(bottom.getByRole('link', { name: 'الحسابات', exact: true })).toBeVisible()
  await bottom.getByRole('button', { name: 'المزيد', exact: true }).click()
  const drawer = page.getByRole('dialog', { name: 'القائمة', exact: true })
  await expect(drawer).toBeVisible()
  await expect(drawer.getByRole('link', { name: 'حسابي', exact: true })).toBeVisible()
  await expect(drawer.getByRole('link', { name: 'الطلاب', exact: true })).toHaveCount(0)
  await expect(drawer.getByRole('link', { name: 'الحضور', exact: true })).toHaveCount(0)
  await expect(drawer.getByRole('link', { name: 'المرتبات', exact: true })).toHaveCount(0)
  await expectNoHorizontalOverflow(page)
})
