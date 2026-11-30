import { expect, test } from './fixtures'
import { expectFinancialAccessibility } from './finance-accessibility'
import {
  fixturePayrollReports,
  noPayrollReportsOverflow,
  payrollReportsScreenshot,
  prBranchName,
  prFinal,
} from './payroll-reports-ui-fixtures'

test.use({ viewport: { width: 390, height: 844 }, colorScheme: 'light' })
test.afterEach(async ({ page }) => page.unrouteAll({ behavior: 'wait' }))

test('payroll phone cards and read-only details retain branch and unpaid balances at 390 and 320 pixels', async ({
  page,
}) => {
  const record = {
    ...prFinal,
    userName: 'موظفة اختبار ذات اسم طويل للتأكد من قراءة بيانات المرتب على الهاتف',
  }
  const audit = await fixturePayrollReports(page, {
    actor: 'readonly',
    payrollRows: [record],
    detailRead: (route) => route.fulfill({ json: record }),
  })
  await page.goto('/app/payroll?month=2026-09')
  const cards = page.getByRole('list', { name: 'المرتبات', exact: true })
  await expect(cards.getByText(record.userName, { exact: true })).toBeVisible()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(cards).toContainText(prBranchName)
    await expect(cards).toContainText('750 ج.م')
    await noPayrollReportsOverflow(page)
    await expectFinancialAccessibility(page)
  }
  await page.getByRole('button', { name: 'تفعيل الوضع الداكن', exact: true }).click()
  await expectFinancialAccessibility(page)
  await payrollReportsScreenshot(page, 'payroll-mobile-320-dark.png')
  await cards.getByText(record.userName, { exact: true }).click()
  const dialog = page.getByRole('dialog')
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(dialog).toContainText(prBranchName)
    await expect(dialog).toContainText('750 ج.م')
    await expect(dialog.getByRole('textbox')).toHaveCount(0)
    await noPayrollReportsOverflow(page)
    await expectFinancialAccessibility(page)
  }
  await payrollReportsScreenshot(page, 'payroll-detail-mobile-320-dark.png')
  expect(audit.writes).toEqual([])
})

test('student and attendance report cards keep contact and note fields on small phones in both themes', async ({
  page,
}) => {
  const audit = await fixturePayrollReports(page)
  await page.goto('/app/reports?tab=students')
  const students = page.getByRole('list', { name: 'تقرير الطلاب', exact: true })
  await expect(students.getByText('طالب تقرير الواجهة 1', { exact: true })).toBeVisible()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(students.getByText('ولي أمر تقرير الواجهة 1', { exact: true })).toBeVisible()
    await expect(students.getByText(/0100/).first()).toBeVisible()
    await noPayrollReportsOverflow(page)
    await expectFinancialAccessibility(page)
  }
  await page.getByRole('button', { name: 'تفعيل الوضع الداكن', exact: true }).click()
  await expectFinancialAccessibility(page)
  await payrollReportsScreenshot(page, 'students-report-mobile-320-dark.png')
  await page.getByRole('tab', { name: 'الحضور', exact: true }).click()
  const attendance = page.getByRole('list', { name: 'سجل الحضور', exact: true })
  await expect(attendance.getByText('ملاحظة اختبار الحضور محفوظة', { exact: true })).toBeVisible()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(attendance).toContainText('فصل اختبار التقارير')
    await noPayrollReportsOverflow(page)
    await expectFinancialAccessibility(page)
  }
  await payrollReportsScreenshot(page, 'attendance-report-mobile-320-dark.png')
  expect(audit.writes).toEqual([])
})

test('financial current-balance and period totals remain readable at 390 and 320 pixels in dark mode', async ({
  page,
}) => {
  const audit = await fixturePayrollReports(page, { actor: 'finance-only' })
  await page.goto('/app/reports?tab=finance&financeFrom=2026-09-01&financeTo=2026-09-30')
  await expect(page.getByText('مستحقات اختبار التقرير المالي', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'تفعيل الوضع الداكن', exact: true }).click()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(page.getByText('3,000 ج.م', { exact: true })).toBeVisible()
    await expect(page.getByText('1,750 ج.م', { exact: true }).first()).toBeVisible()
    await noPayrollReportsOverflow(page)
    await expectFinancialAccessibility(page)
  }
  await payrollReportsScreenshot(page, 'finance-report-mobile-320-dark.png')
  expect(audit.privateReads).toEqual([])
  expect(audit.exports).toEqual([])
})
