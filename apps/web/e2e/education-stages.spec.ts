import { expect, test } from './fixtures'
import { expectFinancialAccessibility } from './finance-accessibility'
import { fixtureEducation, noEducationOverflow } from './education-redesign-fixtures'
import {
  fixtureStageFilters,
  stageClasses,
  stageId,
  stageRows,
  stageScreenshot,
} from './education-stage-fixtures'

test.use({ viewport: { width: 1440, height: 1000 }, colorScheme: 'light' })

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' })
})

test('stage, age, availability and search filters preserve their combined URL and use current stage ages', async ({
  page,
}) => {
  const audit = await fixtureStageFilters(page)
  await page.goto('/app/classes')
  await page.getByLabel('المرحلة التعليمية', { exact: true }).selectOption(stageId)
  await page.getByLabel('الأماكن المتاحة', { exact: true }).selectOption('available')
  await page.getByLabel('عمر الطفل بالسنوات', { exact: true }).fill('3.5')
  await page.getByLabel('حالة الفصل', { exact: true }).selectOption('active')
  await page.getByLabel('بحث الفصول', { exact: true }).fill('اسره')
  const card = page.getByRole('article', { name: stageClasses[0]!.name, exact: true })
  await expect(card).toBeVisible()
  await expect(page.getByRole('article')).toHaveCount(1)
  await expect(card.locator('dd').filter({ hasText: '3–4 سنوات' })).toBeVisible()
  await expect(card.getByText('حسب المرحلة التعليمية', { exact: true })).toBeVisible()
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get('stageId') === stageId &&
      url.searchParams.get('availability') === 'available' &&
      url.searchParams.get('age') === '3.5' &&
      url.searchParams.get('status') === 'active' &&
      url.searchParams.get('q') === 'اسره',
  )
  await page.reload()
  await expect(page.getByLabel('المرحلة التعليمية', { exact: true })).toHaveValue(stageId)
  await expect(page.getByLabel('الأماكن المتاحة', { exact: true })).toHaveValue('available')
  await expect(page.getByLabel('عمر الطفل بالسنوات', { exact: true })).toHaveValue('3.5')
  await expect(card).toBeVisible()
  await stageScreenshot(page, 'desktop-combined-stage-filters.png')
  await expectFinancialAccessibility(page)
  await noEducationOverflow(page)
  // The class's own 2–6 range must not admit 4.5 when its current stage is 3–4.
  await page.getByLabel('عمر الطفل بالسنوات', { exact: true }).fill('4.5')
  await expect(page.getByRole('article')).toHaveCount(0)
  await page.getByRole('button', { name: 'مسح الفلاتر', exact: true }).first().click()
  await expect(page.getByRole('article')).toHaveCount(stageClasses.length)
  await expect(page).toHaveURL((url) =>
    ['q', 'status', 'stageId', 'availability', 'age'].every((key) => !url.searchParams.get(key)),
  )
  expect(audit.writes).toEqual([])
  expect(audit.privateReads).toEqual([])
  expect(audit.financialReads).toEqual([])
})

test('unassigned classes use their own ages and availability excludes inactive classes', async ({
  page,
}) => {
  const audit = await fixtureStageFilters(page)
  await page.goto('/app/classes?stageId=none&age=2.5')
  await expect(page.getByRole('article')).toHaveCount(1)
  await expect(
    page.getByRole('article', { name: stageClasses[3]!.name, exact: true }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'مسح الفلاتر', exact: true }).first().click()
  await page.getByLabel('الأماكن المتاحة', { exact: true }).selectOption('available')
  await expect(page.getByRole('article')).toHaveCount(2)
  await expect(page.getByRole('article', { name: stageClasses[1]!.name, exact: true })).toHaveCount(
    0,
  )
  await page.getByLabel('الأماكن المتاحة', { exact: true }).selectOption('full')
  await expect(page.getByRole('article')).toHaveCount(1)
  await expect(
    page.getByRole('article', { name: stageClasses[2]!.name, exact: true }),
  ).toBeVisible()
  await page.getByLabel('الأماكن المتاحة', { exact: true }).selectOption('')
  await page.getByLabel('المرحلة التعليمية', { exact: true }).selectOption(stageRows[1]!.id)
  await expect(page.getByRole('article')).toHaveCount(1)
  await expect(page.getByText('مؤرشفة', { exact: true })).toBeVisible()
  await stageScreenshot(page, 'desktop-archived-stage-filter.png')
  expect(audit.writes).toEqual([])
})

test('classes-only readers cannot infer occupancy from an availability URL or empty count data', async ({
  page,
}) => {
  const audit = await fixtureStageFilters(page, 'classes-only')
  await page.goto('/app/classes?availability=available')
  await expect(page.getByLabel('الأماكن المتاحة', { exact: true })).toBeDisabled()
  await expect(
    page.getByText('تصفية الأماكن غير متاحة لهذا الدور. امسح فلتر الأماكن لعرض الفصول.', {
      exact: true,
    }),
  ).toBeVisible()
  await expect(page.getByRole('article')).toHaveCount(0)
  expect(new URL(page.url()).searchParams.get('availability')).toBe('available')
  await page.getByRole('button', { name: 'مسح الفلاتر', exact: true }).first().click()
  await expect(page.getByRole('article')).toHaveCount(stageClasses.length)
  await expect(page.getByText('عدد الطلاب غير متاح لهذا الدور', { exact: true })).toHaveCount(
    stageClasses.length,
  )
  await expect(page.getByText('الأماكن المتاحة الآن', { exact: true })).toHaveCount(0)
  await expect(page.getByText('طلاب الفصول المعروضة', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'الطلاب', exact: true })).toHaveCount(0)
  await stageScreenshot(page, 'desktop-classes-only-stage-filters.png')
  await expectFinancialAccessibility(page)
  expect(audit.writes).toEqual([])
  expect(audit.privateReads).toEqual([])
  expect(audit.financialReads).toEqual([])
})

test('a catalog failure retains the selected stage and blocks editing until a fresh catalog succeeds', async ({
  page,
}) => {
  let unavailable = false
  const audit = await fixtureEducation(page, {
    actor: 'manager',
    classesRead: (route) => route.fulfill({ json: { items: stageClasses } }),
    stagesRead: (route) =>
      unavailable
        ? route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE' } } })
        : route.fulfill({ json: { items: stageRows } }),
  })
  await page.route(/\/api\/teachers(?:\?|$)/, (route) =>
    route.fulfill({ json: { items: [], nextCursor: null } }),
  )
  await page.goto(`/app/classes?stageId=${stageId}&age=3.5`)
  const selected = page.getByLabel('المرحلة التعليمية', { exact: true })
  await expect(selected).toHaveValue(stageId)
  unavailable = true
  await page.reload()
  await expect(page.getByText(/فلتر المرحلة المحددة ما زال محفوظًا/)).toBeVisible()
  await expect(selected).toHaveValue(stageId)
  await expect(selected).toBeDisabled()
  expect(new URL(page.url()).searchParams.get('stageId')).toBe(stageId)
  const card = page.getByRole('article', { name: stageClasses[0]!.name, exact: true })
  await expect(card).toBeVisible()
  await expect(page.getByRole('article')).toHaveCount(1)
  await card.getByRole('button', { name: 'تعديل', exact: true }).click()
  const edit = page.getByRole('dialog', { name: `تعديل ${stageClasses[0]!.name}`, exact: true })
  const draftStage = edit.getByLabel('المرحلة التعليمية', { exact: true })
  await expect(draftStage).toHaveValue(stageId)
  await expect(edit.getByRole('button', { name: 'حفظ', exact: true })).toBeDisabled()
  await expect(
    edit.getByText(/الاختيار الحالي محفوظ، ولن يتم حفظ الفصل حتى تُحمّل القائمة/),
  ).toBeVisible()
  await stageScreenshot(page, 'desktop-stage-catalog-failure-draft.png')
  unavailable = false
  await edit.getByRole('button', { name: 'إعادة تحميل المراحل', exact: true }).click()
  await expect(draftStage).toBeEnabled()
  await expect(draftStage).toHaveValue(stageId)
  await expect(edit.getByRole('button', { name: 'حفظ', exact: true })).toBeEnabled()
  await expect(edit.getByLabel('من عمر', { exact: true })).toHaveValue('3')
  await expect(edit.getByLabel('إلى عمر', { exact: true })).toHaveValue('4')
  await page.keyboard.press('Escape')
  await expect(selected).toHaveValue(stageId)
  expect(audit.writes).toEqual([])
})

test('invalid stage and age URLs warn without displaying a broader class list', async ({
  page,
}) => {
  const audit = await fixtureStageFilters(page)
  await page.goto('/app/classes?stageId=unknown-stage')
  await expect(
    page.getByText('رابط المرحلة غير صالح. امسح فلتر المرحلة واخترها من القائمة.', { exact: true }),
  ).toBeVisible()
  await expect(page.getByRole('article')).toHaveCount(0)
  await page.goto('/app/classes?age=18.5')
  await expect(
    page.getByText('اكتب عمرًا من 0 إلى 18 سنة، ويمكن استخدام نصف السنة مثل 3.5.', { exact: true }),
  ).toBeVisible()
  await expect(page.getByRole('article')).toHaveCount(0)
  await page.getByRole('button', { name: 'مسح الفلاتر', exact: true }).first().click()
  await expect(page.getByRole('article')).toHaveCount(stageClasses.length)
  expect(audit.writes).toEqual([])
})

for (const actor of ['teacher', 'read-only', 'manager'] as const) {
  test(`${actor} cannot open organization-wide stage management from the classes screen`, async ({
    page,
  }) => {
    const audit = await fixtureEducation(page, {
      actor,
      classesRead: (route) => route.fulfill({ json: { items: stageClasses } }),
      stagesRead: (route) => route.fulfill({ json: { items: stageRows } }),
    })
    await page.goto('/app/classes')
    await expect(page.getByRole('article')).toHaveCount(stageClasses.length)
    await expect(page.getByRole('button', { name: 'إدارة المراحل', exact: true })).toHaveCount(0)
    await expect(
      page.getByRole('dialog', { name: 'إدارة المراحل التعليمية', exact: true }),
    ).toHaveCount(0)
    expect(audit.writes).toEqual([])
  })
}
