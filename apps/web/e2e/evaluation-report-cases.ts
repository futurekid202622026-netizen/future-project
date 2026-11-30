import { expect, type Page, type TestInfo } from '@playwright/test'
export async function evaluationReportCases(
  page: Page,
  parent: Page,
  headers: Record<string, string>,
  parentHeaders: Record<string, string>,
  child: { id: string; classId: string },
  distribute: () => Promise<unknown>,
  info: TestInfo,
) {
  const childId = child.id
  const roster = await page.request.get(`/api/attendance/roster?classId=${child.classId}`, {
    headers,
  })
  expect(roster.ok()).toBe(true)
  const day = (await roster.json()).date as string
  const source = {
    criteria: [{ name: 'التواصل اللغوي', score: 4, note: 'تقدم ملحوظ بعد المراجعة' }],
    overallNote: 'تقرير التقييم الشهري التجريبي',
  }
  const saved = await page.request.put(
    `/api/evaluations/students/${childId}/months/${day.slice(0, 7)}-01`,
    { headers, data: source },
  )
  expect(saved.ok(), await saved.text()).toBe(true)
  const draft = await saved.json()
  await distribute()
  let family = await parent.request.get(`/api/portal/children/${childId}/evaluations`, {
    headers: parentHeaders,
  })
  expect(
    (await family.json()).items.some(
      (x: { overallNote: string }) => x.overallNote === source.overallNote,
    ),
  ).toBe(false)
  await page.goto(`/app/students/${childId}`)
  await page.getByRole('tab', { name: 'التقييمات', exact: true }).click()
  await page.getByRole('button', { name: 'مراجعة ونشر التقرير', exact: true }).click()
  let dialog = page.getByRole('dialog', { name: 'مراجعة تقرير التقييم', exact: true })
  await expect(dialog).toContainText('تقدم ملحوظ بعد المراجعة')
  await page.screenshot({
    path: info.outputPath('evaluation-publish-review-320.png'),
    fullPage: true,
  })
  await dialog.getByRole('button', { name: 'نشر التقرير وإرسال التنبيه', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  await distribute()
  await distribute()
  await parent.goto('/portal/notifications')
  await parent.getByLabel('النوع', { exact: true }).selectOption('evaluations')
  const item = parent
    .locator('li')
    .filter({ has: parent.getByText('تقرير تقييم جديد', { exact: true }) })
  await expect(item).toHaveCount(1)
  await item.getByRole('button', { name: 'عرض تقرير التقييم', exact: true }).click()
  const report = parent.locator('[data-evaluation-report]')
  await expect(report).toContainText(source.overallNote)
  await expect(report).toContainText('متوسط التقييم: 4 / 5')
  await expect(parent.getByRole('button', { name: 'طباعة أو حفظ PDF' })).toBeVisible()
  await parent.screenshot({
    path: info.outputPath('evaluation-family-report-320.png'),
    fullPage: true,
  })
  const edited = await page.request.put(
    `/api/evaluations/students/${childId}/months/${day.slice(0, 7)}-01`,
    {
      headers,
      data: {
        ...source,
        overallNote: 'مسودة لم تنشر للأسرة',
        criteria: [{ name: 'التواصل اللغوي', score: 5, note: 'ملاحظة مسودة جديدة' }],
      },
    },
  )
  expect(edited.ok()).toBe(true)
  await parent.reload()
  await expect(report).toContainText(source.overallNote)
  await expect(report).not.toContainText('مسودة لم تنشر للأسرة')
  await page.reload()
  await page.getByRole('tab', { name: 'التقييمات', exact: true }).click()
  await expect(page.getByText('تعديلات لم تُنشر؛ الأسرة ترى النسخة السابقة')).toBeVisible()
  await page.getByRole('button', { name: 'مراجعة ونشر التقرير', exact: true }).click()
  dialog = page.getByRole('dialog', { name: 'مراجعة تقرير التقييم', exact: true })
  await expect(dialog).toContainText('مسودة لم تنشر للأسرة')
  await dialog.getByRole('button', { name: 'نشر التقرير وإرسال التنبيه', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  await distribute()
  const oldReportRejected = parent.waitForResponse(
    (response) =>
      new URL(response.url()).pathname.endsWith('/evaluation') && response.status() === 404,
  )
  await parent.reload()
  await oldReportRejected
  await expect(
    parent.getByRole('heading', { name: 'تقرير التقييم الشهري', exact: true }),
  ).toBeVisible()
  await expect(report).not.toBeVisible()
  await parent.goto('/portal/notifications')
  await parent.getByLabel('النوع', { exact: true }).selectOption('evaluations')
  await parent
    .locator('li')
    .filter({ has: parent.getByText('تحديث تقرير التقييم', { exact: true }) })
    .getByRole('button', { name: 'عرض تقرير التقييم', exact: true })
    .click()
  await expect(report).toContainText('مسودة لم تنشر للأسرة')
  await expect(report).toContainText('متوسط التقييم: 5 / 5')
  await page.reload()
  await page.getByRole('tab', { name: 'التقييمات', exact: true }).click()
  await page.getByRole('button', { name: 'مراجعة ونشر التقرير', exact: true }).click()
  dialog = page.getByRole('dialog', { name: 'مراجعة تقرير التقييم', exact: true })
  await dialog.getByRole('button', { name: 'سحب نشر التقرير', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  await parent.bringToFront()
  await expect(report).not.toBeVisible({ timeout: 12000 })
  family = await parent.request.get(`/api/portal/children/${childId}/evaluations`, {
    headers: parentHeaders,
  })
  expect((await family.json()).items).toEqual([])
  expect(draft.id).toBeTruthy()
}
