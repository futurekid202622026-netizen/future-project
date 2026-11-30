import { expect, test } from './fixtures'
import { expectFinancialAccessibility } from './finance-accessibility'
import {
  fixtureStaffUi,
  noStaffUiOverflow,
  staffUiBranchName,
  staffUiScreenshot,
  staffUiUser,
  staffUiUserId,
} from './staff-ui-redesign-fixtures'

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' })
})

test('employee cards expose both contacts, branch and activation at 390 and 320 pixels in both themes', async ({
  page,
}) => {
  const name = 'موظفة اختبار العرض ذات الاسم الطويل للتأكد من وضوح المعلومات على الهاتف'
  const audit = await fixtureStaffUi(page, {
    user: {
      name,
      status: 'inactive',
      activated: false,
      email: 'long.employee.address.for.mobile.layout@example.test',
    },
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/app/users?status=inactive')
  const table = page.getByRole('list', { name: 'قائمة الموظفين', exact: true })
  await expect(table.getByRole('link', { name: `عرض ملف ${name}`, exact: true })).toBeVisible()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    for (const label of [
      staffUiBranchName,
      'بانتظار التفعيل',
      'موقوف',
      'long.employee.address.for.mobile.layout@example.test',
    ])
      await expect(table.getByText(label, { exact: true })).toBeVisible()
    await expect(table.getByText(/0100/)).toBeVisible()
    await noStaffUiOverflow(page)
    await expectFinancialAccessibility(page)
    await staffUiScreenshot(page, `employee-directory-mobile-${width}.png`)
  }
  await page.getByRole('button', { name: 'تفعيل الوضع الداكن', exact: true }).click()
  await noStaffUiOverflow(page)
  await expectFinancialAccessibility(page)
  await staffUiScreenshot(page, 'employee-directory-mobile-320-dark.png')
  expect(audit.writes).toEqual([])
  expect(audit.privateReads).toEqual([])
})

test('employee detail sections and teacher assignments remain reachable at 390 and 320 pixels in dark mode', async ({
  page,
}) => {
  const audit = await fixtureStaffUi(page, {
    user: { name: staffUiUser.name + ' ذات اسم إضافي طويل لاختبار ملف الموظف' },
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/app/users/${staffUiUserId}`)
  await expect(page.getByLabel('ملخص الموظف', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'تفعيل الوضع الداكن', exact: true }).click()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await page
      .getByRole('navigation', { name: 'أقسام ملف الموظف', exact: true })
      .getByRole('link', { name: 'الفصول الحالية', exact: true })
      .click()
    await expect(page.getByText('فصل اختبار تعيين المعلم', { exact: true })).toBeVisible()
    await noStaffUiOverflow(page)
    await expectFinancialAccessibility(page)
    await staffUiScreenshot(page, `employee-profile-mobile-${width}-dark.png`)
  }
  expect(audit.writes).toEqual([])
  expect(audit.privateReads).toEqual([])
})
