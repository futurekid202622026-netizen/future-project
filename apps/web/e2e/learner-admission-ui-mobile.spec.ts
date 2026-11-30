import { expect, test } from './fixtures'
import { expectFinancialAccessibility } from './finance-accessibility'
import { fixtureAdmission } from './learner-admission-ui-fixtures'
import {
  independentLearner,
  learnerId,
  learnerScreenshot,
  noLearnerOverflow,
} from './learner-identity-ui-fixtures'

test.afterEach(async ({ page }) => page.unrouteAll({ behavior: 'wait' }))

for (const width of [320, 390]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`reused nursery application is accessible at ${width}px in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 })
      await page.emulateMedia({ colorScheme: theme })
      await page.addInitScript((value) => localStorage.setItem('fk.theme', value), theme)
      const audit = await fixtureAdmission(page)
      await page.goto(`/app/learners/${learnerId}/nursery/new`)
      await expect(
        page.getByRole('heading', { name: 'تسجيل المتعلم في الحضانة', exact: true }),
      ).toBeVisible()
      await expect(page.getByText(independentLearner.name, { exact: true })).toBeVisible()
      await expect(page.getByRole('textbox', { name: 'اسم الطفل', exact: true })).toHaveCount(0)
      await noLearnerOverflow(page)
      await expectFinancialAccessibility(page)
      await learnerScreenshot(page, `learner-nursery-application-${width}-${theme}.png`)
      expect(audit.writes).toEqual([])
      expect(audit.serviceReads).toEqual([])
    })
  }
}
