import { expect, test } from './fixtures'
import { expectFinancialAccessibility } from './finance-accessibility'
import {
  account,
  fixtureFinance,
  invoices,
  noOverflow,
  summary,
  syntheticScreenshot,
} from './finance-redesign-fixtures'

test.use({ viewport: { width: 1440, height: 1000 }, colorScheme: 'light' })

test.afterEach(async ({ page }) => {
  // A final reload can still be reading genuine auth/branch responses at teardown.
  // Finish those handlers before the request context is disposed; errors remain visible.
  await page.unrouteAll({ behavior: 'wait' })
})

test('invoice search, status and inclusive due filters survive reload and a financial-account return', async ({
  page,
}) => {
  const audit = await fixtureFinance(page)
  await page.goto('/app/finance?tab=invoices')
  await page.getByLabel('بحث الفواتير', { exact: true }).fill('ST-REDESIGN-01')
  await page.getByLabel('الحالة', { exact: true }).selectOption('overdue')
  await page.getByLabel('الاستحقاق من', { exact: true }).fill('2026-10-01')
  await page.getByLabel('الاستحقاق إلى', { exact: true }).fill('2026-10-31')
  const filtered = () =>
    audit.reads.find(
      (url) =>
        url.pathname === '/api/finance/invoices' &&
        url.searchParams.get('q') === 'ST-REDESIGN-01' &&
        url.searchParams.get('status') === 'overdue' &&
        url.searchParams.get('from') === '2026-10-01' &&
        url.searchParams.get('to') === '2026-10-31',
    )
  await expect.poll(filtered).toBeTruthy()
  expect(filtered()!.searchParams.get('includeSummary')).toBe('true')
  const context = new URL(page.url()).pathname + new URL(page.url()).search
  await page.reload()
  await expect(page.getByLabel('بحث الفواتير', { exact: true })).toHaveValue('ST-REDESIGN-01')
  await expect(page.getByLabel('الحالة', { exact: true })).toHaveValue('overdue')
  await expect(page.getByLabel('الاستحقاق من', { exact: true })).toHaveValue('2026-10-01')
  await expect(page.getByLabel('الاستحقاق إلى', { exact: true })).toHaveValue('2026-10-31')
  const row = page.getByRole('row').filter({ hasText: invoices[0]!.description })
  await row.getByRole('link', { name: invoices[0]!.studentName, exact: true }).click()
  await expect(page.getByRole('heading', { name: 'كشف الحساب المالي', exact: true })).toBeVisible()
  const back = page.getByRole('link', { name: 'العودة للفواتير', exact: true })
  await expect(back).toHaveAttribute('href', context)
  await back.click()
  await expect(page).toHaveURL((url) => url.pathname + url.search === context)
  await expect(page.getByLabel('بحث الفواتير', { exact: true })).toHaveValue('ST-REDESIGN-01')
  expect(audit.financialWrites).toEqual([])
  expect(audit.privateStudentReads).toEqual([])
})

test('invoice summary represents every matched invoice, remains stable through pagination and passes both themes', async ({
  page,
}) => {
  const second = { ...invoices[1]!, description: 'آخر فاتورة بعد المؤشر' }
  const audit = await fixtureFinance(page, {
    invoiceRead: (route, url) =>
      route.fulfill({
        json: {
          items: [url.searchParams.get('cursor') ? second : invoices[0]],
          nextCursor: url.searchParams.get('cursor') ? null : 'invoice-redesign-page-two',
          summary,
        },
      }),
  })
  await page.goto('/app/finance?tab=invoices')
  const totals = page.getByRole('region', { name: 'ملخص الفواتير', exact: true })
  await expect(totals).toContainText('23,456 ج.م')
  await expect(totals).toContainText('12,345 ج.م')
  await expect(totals).toContainText('11,111 ج.م')
  await expect(totals).toContainText('6,543 ج.م')
  await page.getByRole('button', { name: 'عرض المزيد', exact: true }).click()
  await expect(page.getByRole('row').filter({ hasText: second.description })).toBeVisible()
  await expect(totals).toContainText('23,456 ج.م')
  expect(
    audit.reads.some((url) => url.searchParams.get('cursor') === 'invoice-redesign-page-two'),
  ).toBe(true)
  await noOverflow(page)
  await expectFinancialAccessibility(page)
  await syntheticScreenshot(page, 'invoices-desktop.png')
  await page.getByRole('button', { name: 'تفعيل الوضع الداكن', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expectFinancialAccessibility(page)
  await syntheticScreenshot(page, 'invoices-desktop-dark.png')
  expect(audit.financialWrites).toEqual([])
})

for (const failure of ['503', 'offline'] as const) {
  test(`an initial ${failure} invoice read shows retry without fabricated zero totals`, async ({
    page,
  }) => {
    let failing = true
    const audit = await fixtureFinance(page, {
      invoiceRead: async (route) => {
        if (!failing) return route.fulfill({ json: { items: invoices, nextCursor: null, summary } })
        if (failure === 'offline') return route.abort('internetdisconnected')
        return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE' } } })
      },
    })
    await page.goto('/app/finance?tab=invoices')
    await expect(page.getByRole('alert').first()).toContainText(
      failure === 'offline' ? 'تعذر الاتصال بالخادم' : 'الخدمة غير متاحة الآن',
    )
    await expect(page.getByRole('region', { name: 'ملخص الفواتير', exact: true })).toHaveCount(0)
    await expect(page.getByText('لا توجد فواتير', { exact: true })).toHaveCount(0)
    expect(audit.financialWrites).toEqual([])
    failing = false
    await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click()
    await expect(page.getByRole('region', { name: 'ملخص الفواتير', exact: true })).toContainText(
      '23,456 ج.م',
    )
    await expect(page.getByRole('row').filter({ hasText: invoices[0]!.description })).toBeVisible()
  })
}

test('a failed invoice cursor retains already loaded rows and retries only the failed read', async ({
  page,
}) => {
  let failing = true
  const audit = await fixtureFinance(page, {
    invoiceRead: async (route, url) => {
      if (url.searchParams.get('cursor') && failing)
        return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE' } } })
      return route.fulfill({
        json: {
          items: [url.searchParams.get('cursor') ? invoices[1] : invoices[0]],
          nextCursor: url.searchParams.get('cursor') ? null : 'invoice-redesign-retry',
          summary,
        },
      })
    },
  })
  await page.goto('/app/finance?tab=invoices')
  const first = page.getByRole('row').filter({ hasText: invoices[0]!.description })
  await expect(first).toBeVisible()
  await page.getByRole('button', { name: 'عرض المزيد', exact: true }).click()
  await expect(page.getByRole('alert').first()).toContainText('آخر بيانات تم تحميلها')
  await expect(first).toBeVisible()
  await expect(first.getByRole('button', { name: 'تحصيل', exact: true })).toBeDisabled()
  await expect(page.getByRole('region', { name: 'ملخص الفواتير', exact: true })).toContainText(
    '23,456 ج.م',
  )
  const firstPageReadCount = audit.reads.filter(
    (url) => url.pathname === '/api/finance/invoices' && !url.searchParams.has('cursor'),
  ).length
  failing = false
  await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click()
  await expect(page.getByRole('row').filter({ hasText: invoices[1]!.description })).toBeVisible()
  expect(
    audit.reads.filter(
      (url) => url.pathname === '/api/finance/invoices' && !url.searchParams.has('cursor'),
    ),
  ).toHaveLength(firstPageReadCount)
  expect(audit.financialWrites).toEqual([])
})

test('read-only finance UI exposes statement and receipt reads without collection or issue actions', async ({
  page,
}) => {
  const audit = await fixtureFinance(page, { readOnly: true })
  await page.goto('/app/finance?tab=invoices')
  await expect(page.getByRole('row').filter({ hasText: invoices[0]!.description })).toBeVisible()
  await expect(page.getByRole('button', { name: 'تحصيل', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'فواتير الشهر', exact: true })).toHaveCount(0)
  await page.getByRole('tab', { name: 'حسابات الطلاب المالية', exact: true }).click()
  await page.getByLabel('بحث حساب مالي', { exact: true }).fill('ST-REDESIGN-01')
  await expect
    .poll(() =>
      audit.reads.some(
        (url) =>
          url.pathname === '/api/finance/students' &&
          url.searchParams.get('q') === 'ST-REDESIGN-01',
      ),
    )
    .toBe(true)
  const context = new URL(page.url()).pathname + new URL(page.url()).search
  await page.getByRole('link', { name: account.name, exact: true }).click()
  await expect(page.getByRole('heading', { name: 'كشف الحساب المالي', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'تحصيل', exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'عرض الإيصال', exact: true })).toBeVisible()
  const back = page.getByRole('link', { name: 'العودة للحسابات المالية', exact: true })
  await expect(back).toHaveAttribute('href', context)
  await expect(page.getByRole('tab', { name: 'الصحة', exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'أولياء الأمور', exact: true })).toHaveCount(0)
  await expectFinancialAccessibility(page)
  await syntheticScreenshot(page, 'statement-desktop.png')
  await back.click()
  await expect(page.getByLabel('بحث حساب مالي', { exact: true })).toHaveValue('ST-REDESIGN-01')
  expect(audit.financialWrites).toEqual([])
  expect(audit.privateStudentReads).toEqual([])
})
