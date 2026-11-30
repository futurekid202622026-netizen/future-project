import { expect, test } from './fixtures'
import { expectFinancialAccessibility } from './finance-accessibility'
import {
  account,
  fixtureFinance,
  invoices,
  noOverflow,
  syntheticScreenshot,
} from './finance-redesign-fixtures'

test.use({ viewport: { width: 390, height: 844 }, colorScheme: 'light' })

test.afterEach(async ({ page }) => {
  // Wait for genuine auth/branch reads left by a final reload before fixture disposal.
  await page.unrouteAll({ behavior: 'wait' })
})

test('invoice mobile cards retain every financial fact and action at 390px and 320px in both themes', async ({
  page,
}) => {
  const audit = await fixtureFinance(page)
  await page.goto('/app/finance?tab=invoices')
  const list = page.getByRole('list', { name: 'الفواتير', exact: true })
  const partial = list.getByRole('listitem').filter({ hasText: invoices[0]!.studentName })
  await expect(partial).toContainText('1,250 ج.م')
  await expect(partial).toContainText('350 ج.م')
  await expect(partial).toContainText('900 ج.م')
  await expect(partial).toContainText('1 أكتوبر 2026')
  await expect(partial.getByText('مدفوع جزئيًا', { exact: true })).toBeVisible()
  await expect(partial.getByText('متأخر', { exact: true })).toBeVisible()
  await expect(partial.getByRole('button', { name: 'تحصيل', exact: true })).toBeEnabled()
  const paid = list.getByRole('listitem').filter({ hasText: invoices[1]!.studentName })
  await expect(paid.getByText('مدفوع', { exact: true })).toBeVisible()
  await expect(paid.getByRole('button', { name: 'تحصيل', exact: true })).toHaveCount(0)
  await noOverflow(page)
  await expectFinancialAccessibility(page)
  await syntheticScreenshot(page, 'invoices-mobile.png')
  await page.setViewportSize({ width: 320, height: 844 })
  await noOverflow(page)
  await expectFinancialAccessibility(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'تفعيل الوضع الداكن', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expectFinancialAccessibility(page)
  await syntheticScreenshot(page, 'invoices-mobile-dark.png')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(partial.getByText('متأخر', { exact: true })).toBeVisible()
  expect(audit.financialWrites).toEqual([])
  expect(audit.privateStudentReads).toEqual([])
})

test('mobile financial-account search and statement return keep their context without private student data', async ({
  page,
}) => {
  const audit = await fixtureFinance(page)
  await page.goto('/app/finance?tab=accounts')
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
  await expect(page.getByRole('link', { name: account.name, exact: true })).toBeVisible()
  await noOverflow(page)
  await expectFinancialAccessibility(page)
  await syntheticScreenshot(page, 'accounts-mobile.png')
  const context = new URL(page.url()).pathname + new URL(page.url()).search
  await page.getByRole('link', { name: account.name, exact: true }).click()
  await expect(page.getByRole('heading', { name: 'كشف الحساب المالي', exact: true })).toBeVisible()
  await expect(page.getByRole('list', { name: 'فواتير الحساب', exact: true })).toContainText(
    '900 ج.م',
  )
  await expect(page.getByRole('link', { name: 'عرض الإيصال', exact: true })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'الصحة', exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'أولياء الأمور', exact: true })).toHaveCount(0)
  await noOverflow(page)
  await page.setViewportSize({ width: 320, height: 844 })
  await noOverflow(page)
  await expectFinancialAccessibility(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await syntheticScreenshot(page, 'statement-mobile.png')
  const back = page.getByRole('link', { name: 'العودة للحسابات المالية', exact: true })
  await expect(back).toHaveAttribute('href', context)
  await back.click()
  await expect(page.getByLabel('بحث حساب مالي', { exact: true })).toHaveValue('ST-REDESIGN-01')
  await page.reload()
  await expect(page.getByLabel('بحث حساب مالي', { exact: true })).toHaveValue('ST-REDESIGN-01')
  expect(audit.financialWrites).toEqual([])
  expect(audit.privateStudentReads).toEqual([])
})
