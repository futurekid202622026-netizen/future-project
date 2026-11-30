import { expect, test } from './fixtures'
import { expectFinancialAccessibility } from './finance-accessibility'
import {
  fixturePayrollReports,
  noPayrollReportsOverflow,
  payrollReportsScreenshot,
  prBranch,
  prClass,
  prDraft,
  prFinal,
  prOtherBranch,
  refreshPayrollReports,
} from './payroll-reports-ui-fixtures'

test.use({ viewport: { width: 1440, height: 1000 }, colorScheme: 'light' })
test.afterEach(async ({ page }) => page.unrouteAll({ behavior: 'wait' }))

test('a forbidden payroll list refresh removes cached employee names, totals and the open record', async ({
  page,
}) => {
  let forbidden = false
  const audit = await fixturePayrollReports(page, {
    payrollRead: (route) =>
      forbidden
        ? route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
        : route.fulfill({ json: { items: [prDraft], nextCursor: null } }),
  })
  await page.clock.install()
  await page.goto('/app/payroll?month=2026-09')
  await page.getByText(prDraft.userName, { exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  forbidden = true
  await refreshPayrollReports(page)
  await expect(page.getByRole('button', { name: 'إعادة المحاولة', exact: true })).toBeVisible()
  await expect(page.getByText(prDraft.userName, { exact: true })).toHaveCount(0)
  await expect(page.getByLabel('ملخص السجلات المحمّلة', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(audit.writes).toEqual([])
})

test('a teacher finance-section override cannot expose the financial report or employee payroll', async ({
  page,
}) => {
  const audit = await fixturePayrollReports(page, { actor: 'teacher-finance' })
  await page.goto('/app/reports?tab=finance')
  await expect(page.getByText('لا توجد تقارير مسموحة لهذا الحساب', { exact: true })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'المالية', exact: true })).toHaveCount(0)
  await page.goto('/app/payroll?month=2026-09')
  await expect(page.getByText('ليست لديك صلاحية عرض المرتبات.', { exact: true })).toBeVisible()
  expect(
    audit.reads.filter(
      (url) => url.pathname.startsWith('/api/reports/') || url.pathname.startsWith('/api/payroll'),
    ),
  ).toEqual([])
  expect(audit.writes).toEqual([])
})

test('payroll URL filters survive reload and the summary distinguishes loaded records from finalized balances', async ({
  page,
}) => {
  const audit = await fixturePayrollReports(page)
  await page.goto(`/app/payroll?month=2026-09&pending=true&branch=${prBranch}`)
  await expect(page.getByLabel('الشهر', { exact: true })).toHaveValue('2026-09')
  await expect(page.getByLabel('نطاق المرتبات', { exact: true })).toHaveValue('true')
  await expect(page.getByLabel('فرع المرتبات', { exact: true })).toHaveValue(prBranch)
  const summary = page.getByLabel('ملخص السجلات المحمّلة', { exact: true })
  await expect(summary).toContainText('2,100 ج.م')
  await expect(summary).toContainText('250 ج.م')
  await expect(summary).toContainText('750 ج.م')
  await expect(summary).not.toContainText('1,850 ج.م')
  await page.reload()
  await expect(page.getByLabel('فرع المرتبات', { exact: true })).toHaveValue(prBranch)
  await expect
    .poll(() =>
      audit.reads.some(
        (url) =>
          url.pathname === '/api/payroll' &&
          url.searchParams.get('month') === '2026-09-01' &&
          url.searchParams.get('pending') === 'true' &&
          url.searchParams.get('branchId') === prBranch,
      ),
    )
    .toBe(true)
  await noPayrollReportsOverflow(page)
  await expectFinancialAccessibility(page)
  await payrollReportsScreenshot(page, 'payroll-desktop.png')
  expect(audit.writes).toEqual([])
})

test('an unavailable payroll list offers retry without inventing an empty result', async ({
  page,
}) => {
  let failed = true
  const audit = await fixturePayrollReports(page, {
    payrollRead: (route) =>
      failed
        ? route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE' } } })
        : route.fulfill({ json: { items: [prDraft], nextCursor: null } }),
  })
  await page.goto('/app/payroll?month=2026-09')
  await expect(page.getByRole('button', { name: 'إعادة المحاولة', exact: true })).toBeVisible()
  await expect(page.getByRole('table', { name: 'المرتبات', exact: true })).toHaveCount(0)
  await expect(page.getByText(/لا توجد مرتبات/)).toHaveCount(0)
  failed = false
  await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click()
  await expect(page.getByText(prDraft.userName, { exact: true })).toBeVisible()
  expect(audit.writes).toEqual([])
})

test('a forbidden payroll detail refresh removes cached amounts and all financial actions', async ({
  page,
}) => {
  let forbidden = false
  const audit = await fixturePayrollReports(page, {
    detailRead: (route) =>
      forbidden
        ? route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
        : route.fulfill({ json: prDraft }),
  })
  await page.clock.install()
  await page.goto('/app/payroll?month=2026-09')
  await page.getByText(prDraft.userName, { exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: 'اعتماد الشهر', exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: 'اعتماد الشهر', exact: true }).click()
  const confirmation = page.getByRole('dialog', { name: 'اعتماد مرتب هذا الشهر؟', exact: true })
  await expect(confirmation).toBeVisible()
  forbidden = true
  await refreshPayrollReports(page)
  await expect(confirmation).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'إعادة المحاولة', exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: /اعتماد الشهر|إضافة|صرف|حذف/ })).toHaveCount(0)
  await expect(dialog.getByRole('textbox')).toHaveCount(0)
  await expect(dialog.getByText('1,100 ج.م', { exact: true })).toHaveCount(0)
  expect(audit.writes).toEqual([])
})

test('changing the global branch closes payroll drafts and does not retain the old branch record', async ({
  page,
}) => {
  const audit = await fixturePayrollReports(page, {
    payrollRead: (route, url) =>
      route.fulfill({
        json: {
          items: url.searchParams.get('branchId') === prOtherBranch ? [] : [prDraft],
          nextCursor: null,
        },
      }),
  })
  await page.goto(`/app/payroll?month=2026-09&branch=${prBranch}`)
  await page.getByText(prDraft.userName, { exact: true }).click()
  await page.getByRole('dialog').getByLabel('المبلغ', { exact: true }).fill('321')
  // The global selector is outside the modal; changing scope is a state event, not a financial write.
  await page.locator('header select').evaluate((element: HTMLSelectElement, value) => {
    element.value = value
    element.dispatchEvent(new Event('change', { bubbles: true }))
  }, prOtherBranch)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByText(prDraft.userName, { exact: true })).toHaveCount(0)
  await expect
    .poll(() =>
      audit.reads.some(
        (url) =>
          url.pathname === '/api/payroll' && url.searchParams.get('branchId') === prOtherBranch,
      ),
    )
    .toBe(true)
  expect(audit.writes).toEqual([])
})

test('a payroll read-only role sees unpaid balance accurately without adjustment or payout controls', async ({
  page,
}) => {
  const audit = await fixturePayrollReports(page, { actor: 'readonly' })
  await page.goto('/app/payroll?month=2026-09')
  await expect(
    page.getByRole('button', { name: 'إعداد / تحديث المسودات', exact: true }),
  ).toHaveCount(0)
  await page.getByText(prFinal.userName, { exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('750 ج.م')
  await expect(dialog.getByText('تم صرف المرتب بالكامل.', { exact: true })).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: /صرف|اعتماد الشهر|حذف|إضافة/ })).toHaveCount(0)
  await expect(dialog.getByRole('textbox')).toHaveCount(0)
  expect(audit.writes).toEqual([])
})

test('invalid payroll filters never issue a payroll read or generation command', async ({
  page,
}) => {
  const audit = await fixturePayrollReports(page)
  for (const [query, message] of [
    ['month=2026-13', 'اختر شهراً صالحاً أو «كل الأشهر».'],
    ['month=2026-09&pending=invalid', 'اختر نطاق مرتبات صالحاً أو امسح الفلاتر.'],
    [
      'month=2026-09&branch=not-a-branch',
      'الفرع المختار غير متاح ضمن نطاقك. اختر فرعاً آخر أو امسح الفلاتر.',
    ],
  ]) {
    await page.goto(`/app/payroll?${query}`)
    await expect(page.locator('main').getByText(message!, { exact: true })).toBeVisible()
    await expect(page.getByRole('table', { name: 'المرتبات', exact: true })).toHaveCount(0)
  }
  expect(audit.reads.filter((url) => url.pathname.startsWith('/api/payroll'))).toEqual([])
  expect(audit.writes).toEqual([])
})

test('student-report filters and pages survive tabs and reload while filter and branch changes reset the scope', async ({
  page,
}) => {
  const audit = await fixturePayrollReports(page)
  await page.goto('/app/reports?tab=students')
  await page.getByLabel('الفصل', { exact: true }).selectOption(prClass)
  await page.getByLabel('الحالة', { exact: true }).selectOption('inactive')
  await expect(page.getByText('طالب تقرير الواجهة 1', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'التالي', exact: true }).click()
  await expect(page.getByText('طالب تقرير الواجهة 51', { exact: true })).toBeVisible()
  await page.getByRole('tab', { name: 'الحضور', exact: true }).click()
  await page.getByLabel('من', { exact: true }).fill('2026-09-01')
  await page.getByLabel('إلى', { exact: true }).fill('2026-09-30')
  await page.getByRole('tab', { name: 'الطلاب', exact: true }).click()
  await expect(page.getByLabel('الفصل', { exact: true })).toHaveValue(prClass)
  await expect(page.getByLabel('الحالة', { exact: true })).toHaveValue('inactive')
  await expect(page.getByText('طالب تقرير الواجهة 51', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByText('طالب تقرير الواجهة 51', { exact: true })).toBeVisible()
  await page.getByLabel('الحالة', { exact: true }).selectOption('active')
  await expect(page.getByText('طالب تقرير الواجهة 1', { exact: true })).toBeVisible()
  await page
    .getByRole('banner')
    .getByRole('combobox', { name: 'الفرع', exact: true })
    .selectOption(prOtherBranch)
  await expect(page.getByLabel('الفصل', { exact: true })).toHaveValue('')
  await expect
    .poll(() =>
      audit.reads.some(
        (url) =>
          url.pathname === '/api/reports/students' &&
          url.searchParams.get('branchId') === prOtherBranch &&
          !url.searchParams.has('classId') &&
          url.searchParams.get('offset') === '0',
      ),
    )
    .toBe(true)
  await page.getByRole('tab', { name: 'الحضور', exact: true }).click()
  await expect(page.getByLabel('من', { exact: true })).toHaveValue('2026-09-01')
  await expect(page.getByLabel('إلى', { exact: true })).toHaveValue('2026-09-30')
  expect(audit.writes).toEqual([])
})

test('a finance-only role opens its report without reading students, classes, attendance or payroll', async ({
  page,
}) => {
  const audit = await fixturePayrollReports(page, { actor: 'finance-only' })
  await page.goto('/app/reports?tab=finance&financeFrom=2026-09-01&financeTo=2026-09-30')
  await expect(page.getByText('مستحقات اختبار التقرير المالي', { exact: true })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'الطلاب', exact: true })).toHaveCount(0)
  await expect(page.getByRole('tab', { name: 'الحضور', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'تصدير Excel', exact: true })).toBeDisabled()
  expect(audit.reads.every((url) => url.pathname === '/api/reports/finance')).toBe(true)
  expect(audit.privateReads).toEqual([])
  expect(audit.exports).toEqual([])
  await expectFinancialAccessibility(page)
  await payrollReportsScreenshot(page, 'finance-report-desktop.png')
})

test('forbidden financial-report refresh hides cached balances and disables export', async ({
  page,
}) => {
  let forbidden = false
  const audit = await fixturePayrollReports(page, {
    financeRead: (route) =>
      forbidden
        ? route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
        : route.fulfill({
            json: {
              summary: {
                revenue: 300000,
                expenses: 20000,
                payroll: 100000,
                net: 180000,
                outstanding: 175000,
              },
              aging: {},
              topDebtors: [
                {
                  studentId: prDraft.id,
                  studentName: 'مستحقات اختبار التقرير المالي',
                  outstandingMinor: 175000,
                },
              ],
            },
          }),
  })
  await page.clock.install()
  await page.goto('/app/reports?tab=finance')
  await expect(page.getByText('مستحقات اختبار التقرير المالي', { exact: true })).toBeVisible()
  forbidden = true
  await refreshPayrollReports(page)
  await expect(page.getByRole('button', { name: 'إعادة المحاولة', exact: true })).toBeVisible()
  await expect(page.getByText('مستحقات اختبار التقرير المالي', { exact: true })).toHaveCount(0)
  await expect(page.getByText('3,000 ج.م', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'تصدير Excel', exact: true })).toBeDisabled()
  expect(audit.exports).toEqual([])
})

test('a failed student report is retryable and cannot be exported as an empty successful report', async ({
  page,
}) => {
  let failed = true
  const audit = await fixturePayrollReports(page, {
    studentsRead: (route) =>
      failed
        ? route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE' } } })
        : route.fulfill({
            json: {
              rows: [],
              totals: { active: 0, inactive: 0, withdrawn: 0, total: 0 },
              totalRows: 0,
              nextOffset: null,
              truncated: false,
            },
          }),
  })
  await page.goto('/app/reports?tab=students')
  await expect(page.getByRole('button', { name: 'إعادة المحاولة', exact: true })).toBeVisible()
  await expect(page.getByRole('table', { name: 'تقرير الطلاب', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'تصدير Excel', exact: true })).toBeDisabled()
  failed = false
  await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click()
  await expect(page.getByRole('button', { name: 'إعادة المحاولة', exact: true })).toHaveCount(0)
  expect(audit.exports).toEqual([])
})

test('invalid report dates and pagination do not request or export a report', async ({ page }) => {
  const audit = await fixturePayrollReports(page)
  for (const query of [
    'tab=students&studentsOffset=-50',
    'tab=attendance&attendanceFrom=2026-01-01&attendanceTo=2026-10-01',
    'tab=finance&financeFrom=2026-10-10&financeTo=2026-10-01',
  ]) {
    await page.goto(`/app/reports?${query}`)
    await expect(page.locator('main').getByRole('alert')).toBeVisible()
    await expect(page.getByRole('button', { name: 'تصدير Excel', exact: true })).toBeDisabled()
  }
  expect(audit.reads.filter((url) => url.pathname.startsWith('/api/reports/'))).toEqual([])
  expect(audit.exports).toEqual([])
})

test('a forbidden class-options refresh hides cached class names and the dependent student report', async ({
  page,
}) => {
  let forbidden = false
  const audit = await fixturePayrollReports(page, {
    classesRead: (route) =>
      forbidden
        ? route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
        : route.fulfill({
            json: {
              items: [
                { id: prClass, branchId: prBranch, name: 'فصل اختبار التقارير', status: 'active' },
              ],
            },
          }),
  })
  await page.clock.install()
  await page.goto('/app/reports?tab=students')
  await expect(page.getByText('طالب تقرير الواجهة 1', { exact: true })).toBeVisible()
  forbidden = true
  await refreshPayrollReports(page)
  await expect(page.getByRole('button', { name: 'إعادة المحاولة', exact: true })).toBeVisible()
  await expect(
    page.getByLabel('الفصل', { exact: true }).getByRole('option', { name: /فصل اختبار التقارير/ }),
  ).toHaveCount(0)
  await expect(page.getByText('طالب تقرير الواجهة 1', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'تصدير Excel', exact: true })).toBeDisabled()
  expect(audit.exports).toEqual([])
})
