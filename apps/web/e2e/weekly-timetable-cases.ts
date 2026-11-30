import { expect, type Page, type TestInfo } from '@playwright/test'
import { timetableDelegationCases } from './timetable-delegation-cases'

/** Runs inside the existing MFA/parent journey against the disposable E2E database. */
export async function weeklyTimetableCases(
  page: Page,
  parent: Page,
  headers: Record<string, string>,
  parentHeaders: Record<string, string>,
  child: { branchId: string; classId: string },
  distribute: () => Promise<unknown>,
  info: TestInfo,
) {
  const noOverflow = async (p: Page) =>
    expect(
      await p.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1)
  const details = (await (
    await page.request.get(`/api/classes/${child.classId}`, { headers })
  ).json()) as { teacherBindingIds: string[] }
  const directory = (await (
    await page.request.get(`/api/teachers?branchId=${child.branchId}`, { headers })
  ).json()) as { items: { id: string }[] }
  const original = details.teacherBindingIds[0]!,
    substitute = directory.items.find((t) => !details.teacherBindingIds.includes(t.id))!.id
  expect(substitute).toBeTruthy()
  const bind = await page.request.put(`/api/classes/${child.classId}/teachers`, {
    headers,
    data: { teacherIds: [...details.teacherBindingIds, substitute] },
  })
  expect(bind.ok()).toBe(true)
  const meta = (await (
    await page.request.get('/api/timetable/plans/meta', { headers })
  ).json()) as { today: string }
  const offset = (date: string, n: number) =>
    new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10)
  const day = new Date(meta.today + 'T00:00:00Z').getUTCDay(),
    first = offset(meta.today, 14 - ((day + 6) % 7)),
    last = offset(first, 21)
  await page.goto('/app/timetable')
  await page.getByRole('link', { name: 'الجداول الأسبوعية', exact: true }).click()
  await page.getByRole('button', { name: 'جدول أسبوعي جديد', exact: true }).click()
  let editor = page.getByRole('dialog', { name: 'جدول أسبوعي جديد', exact: true })
  await expect(editor.getByText('أدخل اسم الجدول (حتى 200 حرف).', { exact: true })).toBeVisible()
  await expect(
    editor.getByRole('button', { name: 'معاينة الحصص قبل الاعتماد', exact: true }),
  ).toBeDisabled()
  await editor.getByRole('textbox', { name: 'اسم الجدول', exact: true }).fill('جدول أسبوعي للتجربة')
  await editor.getByRole('combobox', { name: 'الفرع', exact: true }).selectOption(child.branchId)
  await editor.getByRole('combobox', { name: 'الفصل', exact: true }).selectOption(child.classId)
  await editor.getByLabel(/^بداية التكرار/).fill(first)
  await editor.getByLabel(/^نهاية التكرار/).fill(last)
  await editor.getByRole('button', { name: 'إضافة حصة الإثنين', exact: true }).click()
  await expect(editor.getByText(/الإثنين، الحصة 1: اختر مدرس الحصة/)).toBeVisible()
  await editor.getByRole('textbox', { name: 'اسم الحصة', exact: true }).fill('حصة الجدول الأسبوعي')
  await editor
    .getByRole('combobox', { name: 'مدرس الحصة الأسبوعية', exact: true })
    .selectOption(original)
  await editor.getByRole('button', { name: 'إضافة حصة أخرى في الإثنين', exact: true }).click()
  const extraSlot = editor.locator('[data-weekly-slot]').nth(1)
  await extraSlot
    .getByRole('textbox', { name: 'اسم الحصة', exact: true })
    .fill('الحصة الثانية في اليوم')
  await extraSlot
    .getByRole('combobox', { name: 'مدرس الحصة الأسبوعية', exact: true })
    .selectOption(original)
  await expect(extraSlot.getByLabel(/^من الساعة/)).toHaveValue('10:00')
  await expect(extraSlot.getByLabel(/^إلى الساعة/)).toHaveValue('11:00')
  await expect(editor.getByText('عدد الحصص: 2', { exact: true })).toBeVisible()
  // A weekly day off is an empty repeat day, never a fabricated lesson titled "holiday".
  const fridayOff = editor.getByRole('checkbox', {
    name: 'إجازة الجمعة في هذا الجدول (بلا حصص)',
    exact: true,
  })
  await expect(fridayOff).toBeChecked()
  await fridayOff.uncheck()
  const friday = editor.getByRole('region', { name: 'حصص الجمعة', exact: true })
  await friday.getByRole('textbox', { name: 'اسم الحصة', exact: true }).fill('حصة الجمعة للتجربة')
  await expect(editor.getByText(/الجمعة، الحصة 1: اختر مدرس الحصة/)).toBeVisible()
  await expect(
    editor.getByRole('button', { name: 'معاينة الحصص قبل الاعتماد', exact: true }),
  ).toBeDisabled()
  await fridayOff.click()
  let offConfirm = page.getByRole('dialog', { name: 'تحويل الجمعة ليوم إجازة؟', exact: true })
  await offConfirm.getByRole('button', { name: 'إلغاء', exact: true }).click()
  await expect(friday.getByRole('textbox', { name: 'اسم الحصة', exact: true })).toHaveValue(
    'حصة الجمعة للتجربة',
  )
  await expect(fridayOff).not.toBeChecked()
  await fridayOff.click()
  offConfirm = page.getByRole('dialog', { name: 'تحويل الجمعة ليوم إجازة؟', exact: true })
  await offConfirm.getByRole('button', { name: 'إزالة حصص اليوم من التكرار', exact: true }).click()
  await expect(fridayOff).toBeChecked()
  await expect(friday.locator('[data-weekly-slot]')).toHaveCount(0)
  await expect(editor.locator('[data-weekly-slot]')).toHaveCount(2)
  await expect(editor.getByText(/الجمعة، الحصة 1:/)).toHaveCount(0)
  await expect(
    editor.getByRole('button', { name: 'معاينة الحصص قبل الاعتماد', exact: true }),
  ).toBeEnabled()
  await noOverflow(page)
  await page.screenshot({
    path: info.outputPath('weekly-day-off-validation-320.png'),
    fullPage: true,
  })
  const created = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/timetable/plans' && r.request().method() === 'POST',
  )
  await editor.getByRole('button', { name: 'معاينة الحصص قبل الاعتماد', exact: true }).click()
  const plan = (await (await created).json()) as { id: string }
  let review = page.getByRole('dialog', { name: 'مراجعة الجدول الأسبوعي', exact: true })
  await expect(review.getByText('حصص جديدة: 8', { exact: true })).toBeVisible()
  await noOverflow(page)
  await page.screenshot({ path: info.outputPath('weekly-review-320.png'), fullPage: true })
  await distribute()
  const before = await (
    await parent.request.get('/api/notifications?kind=timetable', { headers: parentHeaders })
  ).json()
  expect(before.items.filter((n: { entityId: string }) => n.entityId === plan.id)).toEqual([])
  await review.getByRole('button', { name: 'تأكيد اعتماد الجدول', exact: true }).click()
  await expect(review).not.toBeVisible()
  await distribute()
  await parent.goto('/portal/notifications')
  await parent.getByLabel('النوع', { exact: true }).selectOption('timetable')
  await parent
    .locator('li')
    .filter({ has: parent.getByText('جدول أسبوعي للتجربة', { exact: true }) })
    .getByRole('button', { name: 'عرض الجدول الأسبوعي', exact: true })
    .click()
  const summary = parent.locator('[data-notification-weekly-plan]')
  await expect(summary).toContainText('حصص متاحة: 8')
  const firstNotice = new URL(parent.url()).pathname.split('/').at(-1)!
  await noOverflow(parent)
  await parent.screenshot({ path: info.outputPath('weekly-parent-320.png'), fullPage: true })
  await summary.getByRole('link', { name: 'فتح حصص هذا الجدول', exact: true }).click()
  await expect(parent.getByText('حصص الجدول المحدد فقط', { exact: true })).toBeVisible()
  await expect(parent.getByText('حصة الجدول الأسبوعي', { exact: true })).toHaveCount(1)
  const parentWeek = offset(first, -2) // Own plan links use the nominal Saturday week.
  const grid = parent.getByRole('table', { name: `جدول حصص الأسبوع الذي يبدأ ${parentWeek}` })
  await expect(grid.getByRole('columnheader')).toHaveCount(8)
  await expect(grid.getByRole('columnheader').nth(3)).toContainText(/ال[اإ]ثنين/)
  await expect(grid.getByText('الحصة الثانية في اليوم', { exact: true })).toBeVisible()
  await expect(grid.locator('[data-timetable-session]')).toHaveCount(2)
  await grid.getByText('الحصة الثانية في اليوم', { exact: true }).scrollIntoViewIfNeeded()
  await grid
    .getByRole('button', { name: 'تفاصيل الحصة: الحصة الثانية في اليوم', exact: true })
    .click({ trial: true })
  expect(
    (await grid.locator('[data-timetable-session]').first().boundingBox())!.height,
  ).toBeLessThanOrEqual(80)
  await expect(grid.getByRole('button', { name: 'تعديل الحصة', exact: true })).toHaveCount(0)
  await noOverflow(parent)
  await parent.screenshot({
    path: info.outputPath('timetable-grid-parent-320.png'),
    fullPage: true,
  })
  await grid
    .getByRole('button', { name: 'تفاصيل الحصة: الحصة الثانية في اليوم', exact: true })
    .click()
  const parentDetail = parent.getByRole('dialog', { name: 'تفاصيل الحصة', exact: true })
  await expect(parentDetail).toContainText('الحصة الثانية في اليوم')
  await expect(parentDetail).toContainText('البداية:')
  await expect(parentDetail.getByRole('button', { name: 'تعديل الحصة', exact: true })).toHaveCount(
    0,
  )
  await parentDetail.getByRole('button', { name: 'إغلاق', exact: true }).click()
  await parent.getByLabel('الأسبوع الذي يبدأ يوم السبت', { exact: true }).fill(offset(first, 2))
  await expect(parent.getByLabel('الأسبوع الذي يبدأ يوم السبت', { exact: true })).toHaveValue(
    parentWeek,
  )
  await parent.getByRole('button', { name: 'الأسبوع التالي', exact: true }).click()
  await expect(parent.getByRole('table')).toHaveAccessibleName(
    `جدول حصص الأسبوع الذي يبدأ ${offset(parentWeek, 7)}`,
  )
  await expect(parent.getByRole('table').locator('[data-timetable-session]')).toHaveCount(2)
  const getWeek = async (date: string) =>
    (
      await (
        await page.request.get(`/api/timetable/plans/${plan.id}/week?date=${date}`, { headers })
      ).json()
    ).items as { id: string; teacherId: string; title: string; startsAt: string }[]
  const firstRow = (await getWeek(first))[0]!
  await page.goto(`/app/timetable?planId=${plan.id}&weekOf=${first}`)
  await page.setViewportSize({ width: 1600, height: 1000 })
  await expect(page.getByRole('table').locator('[data-timetable-session]')).toHaveCount(2)
  await noOverflow(page)
  await page.screenshot({
    path: info.outputPath('timetable-grid-admin-desktop.png'),
    fullPage: true,
  })
  await page.setViewportSize({ width: 320, height: 900 })
  await page.locator(`[data-timetable-session="${firstRow.id}"]`).click()
  await page
    .getByRole('dialog', { name: 'تفاصيل الحصة', exact: true })
    .getByRole('button', { name: 'تعديل الحصة', exact: true })
    .click()
  editor = page.getByRole('dialog', { name: 'تعديل الحصة', exact: true })
  await expect(editor).toContainText('التعديل على هذه الحصة فقط')
  await editor.getByRole('combobox', { name: 'مدرس الحصة', exact: true }).selectOption(substitute)
  await editor.getByRole('button', { name: 'مراجعة التعديل', exact: true }).click()
  await page
    .getByRole('dialog', { name: 'مراجعة التعديل قبل تأكيده', exact: true })
    .getByRole('button', { name: 'تأكيد تعديل الحصة وإشعار المعنيين', exact: true })
    .click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  await page.goto('/app/timetable/plans')
  let card = page.locator(`[data-weekly-plan="${plan.id}"]`)
  await card.getByRole('button', { name: 'تعديل أسبوع محدد', exact: true }).click()
  editor = page.getByRole('dialog', { name: 'تعديل أسبوع محدد', exact: true })
  const second = offset(first, 7)
  const weekLoaded = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === `/api/timetable/plans/${plan.id}/week` &&
      new URL(r.url()).searchParams.get('date') === second &&
      r.ok(),
  )
  await editor.getByLabel('يوم داخل الأسبوع المطلوب', { exact: true }).fill(second)
  await weekLoaded
  const weekFirst = (await getWeek(second))[0]!
  await editor
    .locator(`[data-weekly-occurrence="${weekFirst.id}"]`)
    .getByLabel('عنوان الحصة', { exact: true })
    .fill('أسبوع مراجعة خاص')
  await noOverflow(page)
  await page.screenshot({ path: info.outputPath('weekly-week-editor-320.png'), fullPage: true })
  await editor.getByRole('button', { name: 'معاينة تعديلات هذا الأسبوع', exact: true }).click()
  review = page.getByRole('dialog', { name: 'مراجعة تعديلات الأسبوع', exact: true })
  await expect(review.getByText('حصص تعدّل في هذا الأسبوع: 1', { exact: true })).toBeVisible()
  await review.getByRole('button', { name: 'تأكيد اعتماد الجدول', exact: true }).click()
  await expect(review).not.toBeVisible()
  card = page.locator(`[data-weekly-plan="${plan.id}"]`)
  await card.getByRole('button', { name: 'تعديل الجدول للمواعيد القادمة', exact: true }).click()
  editor = page.getByRole('dialog', { name: 'تعديل الجدول للمواعيد القادمة', exact: true })
  await editor
    .locator('[data-weekly-slot]')
    .first()
    .getByLabel(/^من الساعة/)
    .fill('11:00')
  await editor
    .locator('[data-weekly-slot]')
    .first()
    .getByLabel(/^إلى الساعة/)
    .fill('12:00')
  await editor.getByRole('button', { name: 'معاينة الحصص قبل الاعتماد', exact: true }).click()
  review = page.getByRole('dialog', { name: 'مراجعة الجدول الأسبوعي', exact: true })
  await expect(review.getByText('حصص يستبدل موعدها أو تحذف: 2', { exact: true })).toBeVisible()
  await expect(review.getByText('حصص خاصة محفوظة: 2', { exact: true })).toBeVisible()
  await expect(review.getByText('أسابيع خاصة محفوظة: 1', { exact: true })).toBeVisible()
  await review.getByRole('button', { name: 'تأكيد اعتماد الجدول', exact: true }).click()
  await expect(review).not.toBeVisible()
  expect((await getWeek(first))[0]).toMatchObject({ id: firstRow.id, teacherId: substitute })
  expect((await getWeek(second))[0]!.title).toBe('أسبوع مراجعة خاص')
  const thirdWeek = await getWeek(offset(first, 14))
  const third = thirdWeek.find((s) => s.title === 'حصة الجدول الأسبوعي')!
  expect(thirdWeek).toHaveLength(2)
  expect(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit' }).format(
      new Date(thirdWeek.find((s) => s.title === 'الحصة الثانية في اليوم')!.startsAt),
    ),
  ).toBe('10')
  expect(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit' }).format(
      new Date(third.startsAt),
    ),
  ).toBe('11')
  await distribute()
  expect(
    (
      await parent.request.get(`/api/notifications/${firstNotice}/weekly-plan`, {
        headers: parentHeaders,
      })
    ).status(),
  ).toBe(404)
  await timetableDelegationCases(page, headers, child, offset(first, 42), original, info)
}
