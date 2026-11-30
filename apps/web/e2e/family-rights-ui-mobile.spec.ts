import { expect, test } from './fixtures'
import { expectFinancialAccessibility } from './finance-accessibility'
import {
  familyChild,
  familyScreenshot,
  familyStudentId,
  fixtureFamilyRights,
  noFamilyOverflow,
  noFamilyRights,
  openFamilyRights,
} from './family-rights-ui-fixtures'

test.afterEach(async ({ page }) => page.unrouteAll({ behavior: 'wait' }))

for (const width of [320, 390]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`family rights editor is accessible at ${width}px in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 })
      await page.emulateMedia({ colorScheme: theme })
      await page.addInitScript((value) => localStorage.setItem('fk.theme', value), theme)
      const audit = await fixtureFamilyRights(page)
      const dialog = await openFamilyRights(page)
      await expect(dialog.getByRole('checkbox')).toHaveCount(4)
      await noFamilyOverflow(page)
      await expectFinancialAccessibility(page)
      await familyScreenshot(page, `family-rights-editor-${width}-${theme}.png`)
      expect(audit.writes).toEqual([])
    })

    test(`pickup-only portal is accessible at ${width}px in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 })
      await page.emulateMedia({ colorScheme: theme })
      await page.addInitScript((value) => localStorage.setItem('fk.theme', value), theme)
      const limited = {
        ...familyChild,
        dob: undefined,
        gender: undefined,
        enrollmentDate: undefined,
        pickups: [],
        capabilities: { ...noFamilyRights, pickup: true },
      }
      const audit = await fixtureFamilyRights(page, {
        actor: 'parent',
        children: (route) => route.fulfill({ json: { items: [limited] } }),
        child: (route) => route.fulfill({ json: limited }),
      })
      await page.goto(`/portal/children/${familyStudentId}`)
      await expect(page.getByRole('heading', { name: familyChild.name, exact: true })).toBeVisible()
      await expect(page.getByRole('tab')).toHaveCount(0)
      await noFamilyOverflow(page)
      await expectFinancialAccessibility(page)
      await familyScreenshot(page, `family-rights-portal-${width}-${theme}.png`)
      expect(audit.writes).toEqual([])
    })
  }
}
