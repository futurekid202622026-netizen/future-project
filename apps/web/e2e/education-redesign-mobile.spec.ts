import { expect, test } from './fixtures'
import { expectFinancialAccessibility } from './finance-accessibility'
import {
  educationClasses,
  educationProfile,
  educationScreenshot,
  educationStudents,
  fixtureEducation,
  noEducationOverflow,
} from './education-redesign-fixtures'

test.use({ viewport: { width: 390, height: 844 }, colorScheme: 'light' })

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' })
})

test('student and profile cards keep complete facts and accessible actions at 390px and 320px in both themes', async ({
  page,
}) => {
  const audit = await fixtureEducation(page)
  await page.goto('/app/students')
  const list = page.getByRole('list', { name: 'قائمة الطلاب', exact: true })
  const first = list.getByRole('listitem').filter({ hasText: educationStudents[0]!.name })
  await expect(first).toContainText(educationStudents[0]!.className)
  await expect(first).toContainText(educationStudents[0]!.branchName)
  await expect(first).toContainText(educationStudents[0]!.guardianName)
  await expect(first).toContainText('01001234567')
  await expect(first).toContainText('العمر')
  await expect(first.getByText('نشط', { exact: true })).toBeVisible()
  expect((await first.getByRole('button').boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await noEducationOverflow(page)
  await expectFinancialAccessibility(page)
  await educationScreenshot(page, 'students-mobile.png')
  await page.setViewportSize({ width: 320, height: 844 })
  await noEducationOverflow(page)
  await expectFinancialAccessibility(page)
  await first.getByRole('button').click()
  const summary = page.getByRole('region', { name: 'ملخص ملف الطالب', exact: true })
  await expect(summary).toContainText(educationProfile.name)
  await expect(summary).toContainText(educationProfile.className)
  await expect(summary).toContainText(educationProfile.branchName)
  await expect(summary).toContainText('1 سبتمبر 2026')
  await expect(page.getByRole('tab', { name: 'الرسوم', exact: true })).toHaveCount(0)
  await noEducationOverflow(page)
  await expectFinancialAccessibility(page)
  await educationScreenshot(page, 'profile-mobile-320.png')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'تفعيل الوضع الداكن', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expectFinancialAccessibility(page)
  await educationScreenshot(page, 'profile-mobile-dark.png')
  await page.getByRole('link', { name: 'العودة للطلاب', exact: true }).click()
  await expect(first).toContainText('01001234567')
  await noEducationOverflow(page)
  await expectFinancialAccessibility(page)
  await educationScreenshot(page, 'students-mobile-dark.png')
  await page.setViewportSize({ width: 320, height: 844 })
  await noEducationOverflow(page)
  await expectFinancialAccessibility(page)
  expect(audit.writes).toEqual([])
  expect(audit.financialReads).toEqual([])
})

test('read-only class mobile cards retain teachers, capacity and student links at 320px and 390px in both themes', async ({
  page,
}) => {
  const audit = await fixtureEducation(page, { actor: 'read-only' })
  await page.goto('/app/classes')
  const available = page.getByRole('article', { name: educationClasses[0]!.name, exact: true })
  await expect(available).toContainText('12 / 20')
  await expect(available).toContainText('8 أماكن متاحة')
  await expect(available).toContainText('3–5 سنوات')
  await expect(available).toContainText(educationClasses[0]!.teachers[0]!.name)
  const full = page.getByRole('article', { name: educationClasses[2]!.name, exact: true })
  await expect(full).toContainText('الفصل مكتمل')
  await expect(page.getByRole('button', { name: 'فصل جديد', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'تعديل', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'حذف', exact: true })).toHaveCount(0)
  const studentsLink = available.getByRole('link', { name: 'الطلاب', exact: true })
  expect((await studentsLink.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await noEducationOverflow(page)
  await expectFinancialAccessibility(page)
  await educationScreenshot(page, 'classes-mobile.png')
  await page.setViewportSize({ width: 320, height: 844 })
  await noEducationOverflow(page)
  await expectFinancialAccessibility(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'تفعيل الوضع الداكن', exact: true }).click()
  await expectFinancialAccessibility(page)
  await educationScreenshot(page, 'classes-mobile-dark.png')
  await page.setViewportSize({ width: 320, height: 844 })
  await noEducationOverflow(page)
  await expectFinancialAccessibility(page)
  await studentsLink.click()
  await expect(page.getByLabel('الفصل', { exact: true })).toHaveValue(educationClasses[0]!.id)
  await expect(page.getByRole('list', { name: 'قائمة الطلاب', exact: true })).toBeVisible()
  expect(audit.writes).toEqual([])
  expect(audit.privateReads).toEqual([])
  expect(audit.financialReads).toEqual([])
})
