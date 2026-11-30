import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { test, expect } from './fixtures'
import { expectFinancialAccessibility } from './finance-accessibility'
import {
  serviceUi,
  openServiceAssignments,
  fillServiceAssignment,
} from './service-scopes-ui-fixtures'
test.afterEach(async ({ page }) => page.unrouteAll({ behavior: 'wait' }))
for (const width of [320, 390])
  for (const theme of ['light', 'dark'] as const)
    test(`service assignment editor at ${width}px in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 })
      await page.emulateMedia({ colorScheme: theme })
      await page.addInitScript((v) => localStorage.setItem('fk.theme', v), theme)
      const audit = await serviceUi(page)
      await page.goto('/app/services')
      await expect(
        page.getByRole('heading', { name: 'الخدمات والمجموعات', exact: true, level: 1 }),
      ).toBeVisible()
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(1)
      await expectFinancialAccessibility(page)
      await openServiceAssignments(page)
      const dialog = await fillServiceAssignment(page)
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(1)
      await expectFinancialAccessibility(page)
      const directory = path.resolve(
        import.meta.dirname,
        '../../../.data/qa/service-scopes-20261018',
      )
      mkdirSync(directory, { recursive: true })
      await dialog.screenshot({
        path: path.join(directory, `service-assignment-${width}-${theme}.png`),
      })
      expect(audit.writes).toEqual([])
    })
