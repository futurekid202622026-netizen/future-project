import { expect, test } from './fixtures'
import { expectFinancialAccessibility } from './finance-accessibility'
import {
  fixtureLearners,
  independentLearner,
  learnerId,
  learnerScreenshot,
  noLearnerOverflow,
} from './learner-identity-ui-fixtures'

test.afterEach(async ({ page }) => page.unrouteAll({ behavior: 'wait' }))

for (const width of [320, 390]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`learner identity list, new form and profile are usable at ${width}px in ${theme}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 })
      await page.emulateMedia({ colorScheme: theme })
      await page.addInitScript((value) => localStorage.setItem('fk.theme', value), theme)
      const audit = await fixtureLearners(page)
      await page.goto('/app/learners')
      await expect(page.getByText(independentLearner.name, { exact: true })).toBeVisible()
      await noLearnerOverflow(page)
      await expectFinancialAccessibility(page)
      await page.goto('/app/learners/new')
      await expect(page.getByRole('textbox', { name: 'اسم المتعلم', exact: true })).toBeVisible()
      await expect(
        page.getByRole('combobox', { name: 'فرع إنشاء الملف', exact: true }),
      ).toBeVisible()
      await noLearnerOverflow(page)
      await expectFinancialAccessibility(page)
      await page.goto(`/app/learners/${learnerId}`)
      await expect(
        page.getByRole('heading', { name: independentLearner.name, exact: true }),
      ).toBeVisible()
      await page.getByRole('button', { name: 'تعديل الهوية', exact: true }).click()
      await expect(page.getByRole('textbox', { name: 'اسم المتعلم', exact: true })).toHaveValue(
        independentLearner.name,
      )
      await noLearnerOverflow(page)
      await expectFinancialAccessibility(page)
      await learnerScreenshot(page, `learner-profile-${width}-${theme}.png`)
      expect(audit.writes).toEqual([])
      expect(audit.serviceReads).toEqual([])
    })
  }
}
