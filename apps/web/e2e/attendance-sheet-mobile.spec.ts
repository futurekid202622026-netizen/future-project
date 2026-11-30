import { expect, test } from './fixtures'
import { expectFinancialAccessibility } from './finance-accessibility'
import {
  fixtureMonthlySheet,
  monthlyScreenshot,
  noMonthlyPageOverflow,
  sheetUrl,
} from './attendance-sheet-fixtures'

test.use({ viewport: { width: 390, height: 844 }, colorScheme: 'light' })
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' })
})

test('the monthly grid scrolls independently at 390px and 320px with readable controls in both themes', async ({
  page,
}) => {
  const audit = await fixtureMonthlySheet(page)
  await page.goto(sheetUrl)
  const scroll = page.getByRole('region', {
    name: 'كشف الحضور الشهري، قابل للتمرير أفقيًا',
    exact: true,
  })
  await expect(scroll).toBeVisible()
  expect(await scroll.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await noMonthlyPageOverflow(page)
    const name = page.getByRole('rowheader', { name: 'طالب كشف الاختبار', exact: true })
    await expect(name).toBeVisible()
    // At 320px, the wrapped heading and toolbar place the table below the
    // first screen. Bring the grid into view before exercising its RTL scroll.
    await scroll.scrollIntoViewIfNeeded()
    await scroll.evaluate((node) => {
      node.scrollLeft = -node.scrollWidth
    })
    const lastDay = scroll.getByRole('columnheader', { name: '31', exact: true })
    const stickyName = scroll.getByRole('columnheader', { name: 'الطالب', exact: true })
    const [regionBox, dayBox, nameBox] = await Promise.all([
      scroll.boundingBox(),
      lastDay.boundingBox(),
      stickyName.boundingBox(),
    ])
    // The totals follow day31; at the horizontal end, the sticky name may cover
    // that day on a narrow screen. A wheel gesture brings it into the day pane.
    const uncoveredCenter = (regionBox!.x + nameBox!.x) / 2
    await scroll.hover({ position: { x: 12, y: 12 } })
    await page.mouse.wheel(dayBox!.x + dayBox!.width / 2 - uncoveredCenter, 0)
    await expect(lastDay).toBeInViewport()
    await expect
      .poll(() =>
        lastDay.evaluate((node) => {
          const box = node.getBoundingClientRect()
          return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === node
        }),
      )
      .toBe(true)
    await expectFinancialAccessibility(page)
    for (const action of ['طباعة الكشف', 'فتح PDF', 'تنزيل PDF', 'تنزيل Excel'])
      expect(
        (await page.getByRole('button', { name: action, exact: true }).boundingBox())!.height,
      ).toBeGreaterThanOrEqual(44)
    await monthlyScreenshot(page, `monthly-mobile-${width}.png`)
  }
  await page.getByRole('button', { name: 'تفعيل الوضع الداكن', exact: true }).click()
  await expectFinancialAccessibility(page)
  await noMonthlyPageOverflow(page)
  await monthlyScreenshot(page, 'monthly-mobile-dark.png')
  expect(audit.writes).toEqual([])
  expect(audit.privateReads).toEqual([])
})
