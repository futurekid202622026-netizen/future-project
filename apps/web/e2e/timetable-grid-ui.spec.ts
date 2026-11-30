import { expect, test } from './fixtures'
import { accounts, signIn } from './helpers'

test('HTTP timetable projection keeps simultaneous, overnight and cancelled entries visible at320px and hides them after access loss', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 900 })
  await page.addInitScript(() => localStorage.setItem('fk.theme', 'dark'))
  let denied = false
  const item = {
    id: '11111111-1111-4111-8111-111111111111',
    title: 'حصة ' + 'A'.repeat(120),
    status: 'scheduled',
    branchName: 'فرع المعادي',
    targetKind: 'class',
    targetName: 'KG1',
    teacherName: 'المعلمة الأولى',
    startsAt: '2030-01-07T07:00:00Z',
    endsAt: '2030-01-07T08:00:00Z',
    previousStartsAt: null,
    previousEndsAt: null,
  }
  const items = [
    item,
    {
      ...item,
      id: '22222222-2222-4222-8222-222222222222',
      title: 'حصة أخرى في نفس الموعد',
      targetName: 'KG2',
      teacherName: 'المعلمة الثانية',
    },
    {
      ...item,
      id: '33333333-3333-4333-8333-333333333333',
      title: 'حصة ملغاة',
      status: 'cancelled',
      startsAt: '2030-01-07T09:00:00Z',
      endsAt: '2030-01-07T10:00:00Z',
    },
    {
      ...item,
      id: '44444444-4444-4444-8444-444444444444',
      title: 'حصة بدأت قبل بداية الأسبوع',
      startsAt: '2030-01-04T21:30:00Z',
      endsAt: '2030-01-04T22:30:00Z',
    },
    {
      ...item,
      id: '55555555-5555-4555-8555-555555555555',
      title: 'حصة تنتهي في اليوم التالي',
      startsAt: '2030-01-07T21:30:00Z',
      endsAt: '2030-01-07T22:30:00Z',
    },
  ]
  await page.route('**/api/timetable?**', async (route) => {
    const weekOf = new URL(route.request().url()).searchParams.get('weekOf')!
    await route.fulfill(
      denied
        ? { status: 403, json: { error: { code: 'FORBIDDEN', message: 'Access withdrawn' } } }
        : { json: { weekOf, items: weekOf === '2030-01-05' ? items : [] } },
    )
  })
  await signIn(page, accounts.parent, /\/portal$/)
  await page.goto('/portal/timetable?weekOf=2030-01-05')
  // The parent portal has no theme switch: use its existing CSS theme for visual QA.
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark'
  })
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  const table = page.getByRole('table')
  await expect(table.locator('[data-timetable-session]')).toHaveCount(5)
  const filter = page.getByRole('combobox', { name: 'الفصل أو المجموعة', exact: true })
  await filter.selectOption({ label: 'فرع المعادي · فصل KG2' })
  await expect(table.locator('[data-timetable-session]')).toHaveCount(1)
  await expect(table.getByText('حصة أخرى في نفس الموعد', { exact: true })).toBeVisible()
  await table
    .getByRole('button', { name: 'تفاصيل الحصة: حصة أخرى في نفس الموعد', exact: true })
    .click()
  await page
    .getByRole('dialog', { name: 'تفاصيل الحصة', exact: true })
    .getByRole('button', { name: 'إغلاق', exact: true })
    .click()
  await page.getByRole('button', { name: 'الأسبوع التالي', exact: true }).click()
  await expect(filter).toContainText('الاختيار السابق — لا حصص متاحة في هذا الأسبوع')
  await expect(page.locator('[data-timetable-session]')).toHaveCount(0)
  await page.getByRole('button', { name: 'الأسبوع السابق', exact: true }).click()
  await expect(page.locator('[data-timetable-session]')).toHaveCount(1)
  await filter.selectOption('')
  await expect(table.locator('[data-timetable-session]')).toHaveCount(5)
  await page.getByRole('button', { name: 'الأسبوع الحالي', exact: true }).click()
  const currentSaturday = await page.evaluate(() => {
    const now = new Date()
    now.setDate(now.getDate() - ((now.getDay() + 1) % 7))
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  })
  await expect(page.getByLabel('الأسبوع الذي يبدأ يوم السبت', { exact: true })).toHaveValue(
    currentSaturday,
  )
  await page.getByLabel('الأسبوع الذي يبدأ يوم السبت', { exact: true }).fill('2030-01-05')
  await expect(table.locator('[data-timetable-session]')).toHaveCount(5)
  await expect(table.getByText('حصص ممتدة عبر حدود الفترة المعروضة', { exact: true })).toBeVisible()
  await expect(table.getByText('حصة بدأت قبل بداية الأسبوع', { exact: true })).toBeVisible()
  await expect(table.getByText('حصة أخرى في نفس الموعد', { exact: true })).toBeVisible()
  await expect(
    table.locator('[data-timetable-session="33333333-3333-4333-8333-333333333333"]'),
  ).toContainText('ملغاة')
  await table.locator('[data-timetable-session="33333333-3333-4333-8333-333333333333"]').click()
  const detail = page.getByRole('dialog', { name: 'تفاصيل الحصة', exact: true })
  await expect(detail).toContainText('الحصة ملغاة. لا تعتمد هذا الموعد للحضور.')
  await detail.getByRole('button', { name: 'إغلاق', exact: true }).click()
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
  const scroller = page.getByRole('region', {
    name: 'جدول الحصص الأسبوعي القابل للتمرير',
    exact: true,
  })
  await scroller.focus()
  await expect(scroller).toBeFocused()
  await table.getByText('حصة أخرى في نفس الموعد', { exact: true }).scrollIntoViewIfNeeded()
  await page.evaluate(() => window.scrollTo({ top: 0 }))
  await page.screenshot({ path: info.outputPath('timetable-grid-dark-320.png'), fullPage: true })
  await filter.selectOption({ label: 'فرع المعادي · فصل KG1' })
  await expect(table.locator('[data-timetable-session]')).toHaveCount(4)
  await table.locator(`[data-timetable-session="${item.id}"]`).click()
  await expect(detail).toContainText(item.title)
  denied = true
  await expect(table).toHaveCount(0, { timeout: 12000 })
  await expect(detail).toHaveCount(0)
  await expect(filter).toBeDisabled()
  await expect(filter.getByRole('option', { name: /فرع المعادي/ })).toHaveCount(0)
  await expect(page.getByText(/غير مسموح|صلاحية|Access withdrawn/).first()).toBeVisible()
})
