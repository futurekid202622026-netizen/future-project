import { expect, test } from './fixtures'
import { expectFinancialAccessibility } from './finance-accessibility'
import { noEducationOverflow } from './education-redesign-fixtures'
import {
  fixtureStageFilters,
  stageClasses,
  stageId,
  stageRows,
  stageScreenshot,
} from './education-stage-fixtures'

test.use({ viewport: { width: 390, height: 844 }, colorScheme: 'light' })
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' })
})

test('stage, vacancy and decimal-age filters remain usable and accessible on narrow screens in both themes', async ({
  page,
}) => {
  const audit = await fixtureStageFilters(page)
  await page.goto('/app/classes')
  await expect(page.getByRole('article')).toHaveCount(4)
  const first = page.getByRole('article', { name: stageClasses[0]!.name, exact: true })
  await expect(first).toContainText(stageRows[0]!.name)
  await expect(first).toContainText('3–4 سنوات')
  await page.getByLabel('المرحلة التعليمية', { exact: true }).selectOption(stageId)
  await page.getByLabel('الأماكن المتاحة', { exact: true }).selectOption('available')
  await page.getByLabel('عمر الطفل بالسنوات', { exact: true }).fill('3.5')
  await expect(page.getByRole('article')).toHaveCount(1)
  await expect(first).toBeVisible()
  await expect(page.getByRole('button', { name: 'إدارة المراحل', exact: true })).toHaveCount(0)
  await noEducationOverflow(page)
  await expectFinancialAccessibility(page)
  await stageScreenshot(page, 'classes-filters-mobile.png')
  await page.setViewportSize({ width: 320, height: 844 })
  await noEducationOverflow(page)
  await expectFinancialAccessibility(page)
  await page.getByRole('button', { name: 'تفعيل الوضع الداكن', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await noEducationOverflow(page)
  await expectFinancialAccessibility(page)
  await stageScreenshot(page, 'classes-filters-mobile-320-dark.png')
  await page.getByRole('button', { name: 'مسح الفلاتر', exact: true }).click()
  await expect(page.getByRole('article')).toHaveCount(4)
  expect(
    ['q', 'status', 'stageId', 'availability', 'age'].every(
      (key) => !new URL(page.url()).searchParams.get(key),
    ),
  ).toBe(true)
  expect(audit.writes).toEqual([])
  expect(audit.privateReads).toEqual([])
  expect(audit.financialReads).toEqual([])
})
