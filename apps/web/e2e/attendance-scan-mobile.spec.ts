import { expect, test } from './fixtures'
import { expectFinancialAccessibility } from './finance-accessibility'
import {
  attendanceScanScreenshot,
  expectCardQrDecodes,
  expectCr80PrintSize,
  fixtureAttendanceScan,
  noIdCardContentOverflow,
  noScanOverflow,
  scanCardId,
  scanCardMetadata,
  scanDirectoryStudent,
  scanResult,
  scanStudentId,
  scanToken,
  submitCard,
  switchToUsb,
} from './attendance-scan-fixtures'

test.use({ viewport: { width: 390, height: 844 }, colorScheme: 'light' })
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' })
})

test('mobile photo ID preserves full child, class, branch and stage names at 390 and 320 pixels', async ({
  page,
}) => {
  const identity = {
    ...scanCardMetadata,
    studentName: 'نور محمد سامح صبري عبد الرحمن',
    className: 'فصل فراشات المستقبل المتميز',
    branchName: 'فرع القاهرة الجديدة التجمع الخامس',
    educationStageName: 'مرحلة التعليم التمهيدي الأولى',
  }
  let active = false
  const audit = await fixtureAttendanceScan(page, {
    actor: 'manager',
    cardDirectoryRead: (route) =>
      route.fulfill({
        json: { items: [{ ...scanDirectoryStudent, ...identity }], nextCursor: null },
      }),
    cardRead: (route) =>
      route.fulfill({
        json: {
          ...identity,
          card: active ? { id: scanCardId, issuedAt: '2026-10-09T05:00:00.000Z' } : null,
        },
      }),
    cardWrite: (route) => {
      active = true
      return route.fulfill({
        json: {
          studentId: scanStudentId,
          token: scanToken,
          card: { id: scanCardId, issuedAt: '2026-10-09T05:00:00.000Z' },
        },
      })
    },
  })
  await page.goto('/app/attendance/cards')
  await page.getByLabel('الطالب', { exact: true }).selectOption(scanStudentId)
  await page.getByRole('button', { name: 'إصدار كارت حضور', exact: true }).click()
  const card = page.locator('[data-fk-attendance-card]')
  await expect(card).toBeVisible()
  await expect(
    card.getByRole('img', { name: `صورة ${identity.studentName}`, exact: true }),
  ).toBeVisible()
  for (const value of [
    identity.studentName,
    identity.className,
    identity.branchName,
    identity.educationStageName,
  ])
    await expect(card).toContainText(value)
  await attendanceScanScreenshot(page, 'attendance-id-card-mobile-390.png')
  await noScanOverflow(page)
  await noIdCardContentOverflow(card)
  await expectCardQrDecodes(page, card)
  await expectCr80PrintSize(page, card)
  await expectFinancialAccessibility(page)
  await page.setViewportSize({ width: 320, height: 844 })
  await page.getByRole('button', { name: 'تفعيل الوضع الداكن', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await attendanceScanScreenshot(page, 'attendance-id-card-mobile-320-dark.png')
  await noScanOverflow(page)
  await noIdCardContentOverflow(card)
  await expectCardQrDecodes(page, card)
  await expectFinancialAccessibility(page)
  expect(audit.privateReads).toEqual([])
  expect(audit.blockedWrites).toEqual([])
})

test('mobile scanner controls and receipt remain readable at 390 and 320 pixels in both themes', async ({
  page,
}) => {
  const audit = await fixtureAttendanceScan(page, { actor: 'scan-only' })
  await page.goto('/app/attendance/scan')
  await switchToUsb(page)
  await submitCard(page)
  await expect(page.getByText(scanResult.studentName, { exact: true })).toBeVisible()
  await expect(page.getByText('تم تسجيل الوصول', { exact: true })).toBeVisible()
  await noScanOverflow(page)
  await expectFinancialAccessibility(page)
  await attendanceScanScreenshot(page, 'scanner-mobile-390.png')
  await page.setViewportSize({ width: 320, height: 844 })
  await noScanOverflow(page)
  await page.getByRole('button', { name: 'تفعيل الوضع الداكن', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.getByLabel('كود الكارت', { exact: true })).toBeVisible()
  await noScanOverflow(page)
  await expectFinancialAccessibility(page)
  await attendanceScanScreenshot(page, 'scanner-mobile-320-dark.png')
  expect(audit.privateReads).toEqual([])
  expect(audit.blockedWrites).toEqual([])
})
