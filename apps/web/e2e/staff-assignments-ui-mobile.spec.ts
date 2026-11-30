import { expect, test } from './fixtures'
import { expectFinancialAccessibility } from './finance-accessibility'
import {
  assignmentScreenshot,
  fillStaffAssignment,
  fixtureStaffAssignments,
  noAssignmentOverflow,
  openStaffAssignments,
} from './staff-assignments-ui-fixtures'
test.afterEach(async ({ page }) => page.unrouteAll({ behavior: 'wait' }))
for (const width of [320, 390])
  for (const theme of ['light', 'dark'] as const) {
    test(`staff assignment editor is accessible at ${width}px in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 })
      await page.emulateMedia({ colorScheme: theme })
      await page.addInitScript((value) => localStorage.setItem('fk.theme', value), theme)
      const audit = await fixtureStaffAssignments(page)
      await openStaffAssignments(page)
      const dialog = await fillStaffAssignment(page)
      await expect(
        dialog.getByText('هذا المكان مستقبلي ولا يمنح وصولًا حاليًا.', { exact: true }),
      ).toBeVisible()
      await noAssignmentOverflow(page)
      await expectFinancialAccessibility(page)
      await assignmentScreenshot(page, `staff-assignments-${width}-${theme}.png`)
      expect(audit.writes).toEqual([])
    })
  }
