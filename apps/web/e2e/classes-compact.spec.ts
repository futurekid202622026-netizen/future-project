import { expect, test, type Page } from './fixtures'
import { expectFinancialAccessibility } from './finance-accessibility'
import { branchId, fixtureEducation, noEducationOverflow } from './education-redesign-fixtures'
import { stageClasses, stageId, stageRows } from './education-stage-fixtures'

const secondBranchId = '00000000-0000-4000-8000-00000000ec01'
const secondBranchClass = {
  ...stageClasses[0]!,
  id: '00000000-0000-4000-8000-00000000ec02',
  branchId: secondBranchId,
  name: 'فصل الفرع الثاني',
}
const rows = [...stageClasses, secondBranchClass]

async function fixtureCompactClasses(page: Page, actor: 'read-only' | 'manager' = 'read-only') {
  const audit = await fixtureEducation(page, {
    actor,
    stagesRead: (route) => route.fulfill({ json: { items: stageRows } }),
    classesRead: (route, url) =>
      route.fulfill({
        json: {
          items: rows.filter(
            (row) =>
              !url.searchParams.get('branchId') ||
              row.branchId === url.searchParams.get('branchId'),
          ),
        },
      }),
  })
  // Presentation fixtures expose exactly these branches; no branch API/write is widened.
  await page.route(/\/api\/branches(?:\?|$)/, (route) =>
    route.fulfill({
      json: {
        items: [
          { id: branchId, name: 'فرع اختبار الواجهة', status: 'active' },
          { id: secondBranchId, name: 'فرع الاختبار الثاني', status: 'active' },
        ],
      },
    }),
  )
  return audit
}

test.use({ viewport: { width: 1440, height: 1000 }, colorScheme: 'light' })
test.afterEach(async ({ page }) => page.unrouteAll({ behavior: 'wait' }))

test('the class branch filter and top bar stay synchronized while combined filters survive reload', async ({
  page,
}) => {
  const audit = await fixtureCompactClasses(page)
  await page.goto(`/app/classes?stageId=${stageId}&availability=available&age=3.5&status=active`)
  const branch = page.getByLabel('فرع الفصول', { exact: true })
  const topBranch = page.getByRole('banner').getByRole('combobox')
  await expect(branch.getByRole('option')).toHaveCount(3)
  await expect(page.getByRole('article')).toHaveCount(2)
  await branch.selectOption(secondBranchId)
  await expect(topBranch).toHaveValue(secondBranchId)
  await expect(page.getByRole('article')).toHaveCount(1)
  await expect(
    page.getByRole('article', { name: secondBranchClass.name, exact: true }),
  ).toBeVisible()
  await expect
    .poll(() =>
      audit.reads.some(
        (url) =>
          url.pathname === '/api/classes' && url.searchParams.get('branchId') === secondBranchId,
      ),
    )
    .toBe(true)
  await page.reload()
  await expect(branch).toHaveValue(secondBranchId)
  await expect(page.getByLabel('المرحلة التعليمية', { exact: true })).toHaveValue(stageId)
  await expect(page.getByLabel('الأماكن المتاحة', { exact: true })).toHaveValue('available')
  await expect(page.getByLabel('عمر الطفل بالسنوات', { exact: true })).toHaveValue('3.5')
  await topBranch.selectOption(branchId)
  await expect(branch).toHaveValue(branchId)
  await expect(
    page.getByRole('article', { name: stageClasses[0]!.name, exact: true }),
  ).toBeVisible()
  await expect(
    page.getByRole('article', { name: secondBranchClass.name, exact: true }),
  ).toHaveCount(0)
  await page.getByRole('button', { name: 'مسح الفلاتر', exact: true }).click()
  await expect(branch).toHaveValue('')
  await expect(topBranch).toHaveValue('')
  await expect(page.getByRole('article')).toHaveCount(rows.length)
  await expect(page).toHaveURL((url) =>
    ['q', 'status', 'stageId', 'availability', 'age'].every((key) => !url.searchParams.get(key)),
  )
  expect(audit.writes).toEqual([])
  expect(audit.privateReads).toEqual([])
  expect(audit.financialReads).toEqual([])
})

test('desktop classes use a compact filter row and three smaller cards without removing details or actions', async ({
  page,
}, testInfo) => {
  const audit = await fixtureCompactClasses(page, 'manager')
  await page.goto('/app/classes')
  await expect(page.getByRole('article')).toHaveCount(rows.length)
  const filters = await page
    .getByRole('region', { name: 'فلاتر الفصول', exact: true })
    .boundingBox()
  expect(filters!.height).toBeLessThan(210)
  const cards = page.getByRole('article')
  const boxes = await Promise.all([0, 1, 2, 3].map((i) => cards.nth(i).boundingBox()))
  expect(Math.abs(boxes[0]!.y - boxes[2]!.y)).toBeLessThanOrEqual(1)
  expect(boxes[3]!.y).toBeGreaterThan(boxes[0]!.y)
  expect(boxes[0]!.height).toBeLessThan(360)
  const card = cards.first()
  await expect(card).toContainText('فرع اختبار الواجهة')
  await expect(card).toContainText(stageRows[0]!.name)
  await expect(card).toContainText('3–4 سنوات')
  await expect(card).toContainText(stageClasses[0]!.teachers[0]!.name)
  await expect(card.getByRole('link', { name: 'الطلاب', exact: true })).toBeVisible()
  await expect(card.getByRole('button', { name: 'تعديل', exact: true })).toBeVisible()
  await expect(card.getByRole('button', { name: 'حذف', exact: true })).toBeVisible()
  await page.screenshot({
    path: testInfo.outputPath('classes-compact-desktop.png'),
    fullPage: true,
  })
  await noEducationOverflow(page)
  await expectFinancialAccessibility(page)
  expect(audit.writes).toEqual([])
})

test('320px class filters and cards retain readable details and touch controls without horizontal overflow', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 320, height: 740 })
  const audit = await fixtureCompactClasses(page, 'manager')
  await page.goto('/app/classes')
  const filters = page.getByRole('region', { name: 'فلاتر الفصول', exact: true })
  await expect(filters).toBeVisible()
  await expect(page.getByRole('article')).toHaveCount(rows.length)
  for (const control of await filters.getByRole('combobox').all()) {
    const box = await control.boundingBox()
    expect(box!.height).toBeGreaterThanOrEqual(44)
  }
  const card = page.getByRole('article').first()
  await expect(card).toContainText(stageRows[0]!.name)
  await expect(card).toContainText(stageClasses[0]!.teachers[0]!.name)
  await noEducationOverflow(page)
  await page.screenshot({ path: testInfo.outputPath('classes-compact-320.png'), fullPage: true })
  await expectFinancialAccessibility(page)
  expect(audit.writes).toEqual([])
})
