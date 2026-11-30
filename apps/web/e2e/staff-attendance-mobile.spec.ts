import { expect, test } from './fixtures'
import { expectFinancialAccessibility } from './finance-accessibility'
import {
  expectCardQrDecodes,
  expectCr80PrintSize,
  noIdCardContentOverflow,
  noScanOverflow,
} from './attendance-scan-fixtures'
import {
  fixtureStaffAttendance,
  openStaffCard,
  openStaffScanner,
  staffAttendanceScreenshot,
  staffIdentity,
  staffToken,
  staffUsb,
  submitStaffCard,
} from './staff-attendance-fixtures'

test.use({ viewport: { width: 390, height: 844 }, colorScheme: 'light' })
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' })
})

test('employee photo ID keeps its full name and long branch readable at 390 and 320 pixels in dark mode', async ({
  page,
}) => {
  const identity = {
    ...staffIdentity,
    userName: 'نور محمد سامح صبري عبد الرحمن',
    branchName: 'فرع القاهرة الجديدة التجمع الخامس',
    role: 'custom_staff' as const,
  }
  const audit = await fixtureStaffAttendance(page, { identity })
  await openStaffCard(page)
  await page.getByRole('button', { name: 'إصدار كارت موظف', exact: true }).click()
  const card = page.locator('[data-fk-staff-attendance-card]')
  await expect(card).toBeVisible()
  await expect(
    card.getByRole('img', { name: `صورة ${identity.userName}`, exact: true }),
  ).toBeVisible()
  await expect(card).toContainText(identity.userName)
  await expect(card).toContainText(identity.branchName)
  await expect(card).toContainText('موظف بدور مخصص')
  await noScanOverflow(page)
  await noIdCardContentOverflow(card)
  await expectCardQrDecodes(page, card, undefined, staffToken)
  await expectCr80PrintSize(page, card, staffToken)
  await expectFinancialAccessibility(page)
  await staffAttendanceScreenshot(page, 'staff-card-mobile-390.png')
  await page.setViewportSize({ width: 320, height: 844 })
  await page.getByRole('button', { name: 'تفعيل الوضع الداكن', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await noScanOverflow(page)
  await noIdCardContentOverflow(card)
  await expectCardQrDecodes(page, card, undefined, staffToken)
  await expectFinancialAccessibility(page)
  await staffAttendanceScreenshot(page, 'staff-card-mobile-320-dark.png')
  expect(audit.privateReads).toEqual([])
  expect(audit.blockedWrites).toEqual([])
})

test('mobile staff scanner displays direction and confirmed server receipt at 390 and 320 pixels in dark mode', async ({
  page,
}) => {
  const audit = await fixtureStaffAttendance(page, { actor: 'scan-only' })
  await openStaffScanner(page)
  await staffUsb(page)
  await submitStaffCard(page)
  await expect(page.getByText('تم تسجيل الحضور', { exact: true })).toBeVisible()
  await expect(page.getByText(staffIdentity.userName, { exact: true })).toBeVisible()
  await noScanOverflow(page)
  await expectFinancialAccessibility(page)
  await staffAttendanceScreenshot(page, 'staff-scanner-mobile-390.png')
  await page.setViewportSize({ width: 320, height: 844 })
  await page.getByRole('button', { name: 'تفعيل الوضع الداكن', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.getByRole('combobox', { name: 'اتجاه الحركة', exact: true }).selectOption('check_out')
  await expect(page.getByText('وضع المسح الحالي: انصراف', { exact: true })).toBeVisible()
  await submitStaffCard(page, staffToken, 'check_out')
  await expect(page.getByText('تم تسجيل الانصراف', { exact: true })).toBeVisible()
  await noScanOverflow(page)
  await expectFinancialAccessibility(page)
  await staffAttendanceScreenshot(page, 'staff-scanner-mobile-320-dark.png')
  expect(audit.privateReads).toEqual([])
  expect(audit.blockedWrites).toEqual([])
})
