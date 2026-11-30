import axe from 'axe-core'
import type { Page } from '@playwright/test'
import { expect } from './fixtures'

/** Existing axe-core runtime through the test protocol, preserving the application CSP. */
export async function expectFinancialAccessibility(page: Page) {
  await page.evaluate(axe.source)
  const violations = await page.evaluate(async () => {
    const engine = (window as unknown as { axe: typeof axe }).axe
    const result = await engine.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
    })
    return result.violations
      .filter((item) => item.impact === 'serious' || item.impact === 'critical')
      .map((item) => ({ id: item.id, targets: item.nodes.map((node) => node.target) }))
  })
  expect(violations).toEqual([])
}
