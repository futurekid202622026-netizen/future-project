import { expect, type Page, type TestInfo } from '@playwright/test'
export async function attendanceNotificationCases(
  page: Page,
  parent: Page,
  headers: Record<string, string>,
  parentHeaders: Record<string, string>,
  child: { id: string; classId: string },
  distribute: () => Promise<unknown>,
  info: TestInfo,
) {
  const first = await page.request.get(`/api/attendance/roster?classId=${child.classId}`, {
    headers,
  })
  expect(first.ok()).toBe(true)
  const data = (await first.json()) as {
      date: string
      roster: { studentId: string; studentName: string }[]
    },
    day = data.date,
    name = data.roster.find((r) => r.studentId === child.id)!.studentName
  const removed = await page.request.delete(`/api/attendance/students/${child.id}/days/${day}`, {
    headers,
  })
  expect([204, 404]).toContain(removed.status())
  const prefs = await parent.request.get('/api/notifications/preferences', {
      headers: parentHeaders,
    }),
    originalPrefs = await prefs.json()
  await parent.request.put('/api/notifications/preferences', {
    headers: parentHeaders,
    data: { ...originalPrefs, attendance: true },
  })
  const openStaff = async () => {
    await page.goto('/app/attendance')
    await page.getByLabel('الفصل', { exact: true }).selectOption(child.classId)
    await page.getByLabel('اليوم', { exact: true }).fill(day)
    await expect(page.getByRole('list', { name: 'كشف حضور الأطفال', exact: true })).toBeVisible()
  }
  const row = () =>
    page
      .getByRole('list', { name: 'كشف حضور الأطفال', exact: true })
      .locator('li')
      .filter({ has: page.getByText(name, { exact: true }) })
  const save = async () => {
    await page.getByRole('button', { name: 'حفظ الحضور', exact: true }).click()
    await expect(page.getByRole('button', { name: 'حفظ الحضور', exact: true })).toBeDisabled()
  }
  const notice = async (label: string) => {
    await parent.goto('/portal/notifications')
    await parent.getByLabel('النوع', { exact: true }).selectOption('attendance')
    const item = parent
      .locator('li')
      .filter({ has: parent.getByText(name, { exact: true }) })
      .filter({ has: parent.getByText(label, { exact: true }) })
    await expect(item).toHaveCount(1)
    await item.getByRole('button', { name: 'تفاصيل الحضور', exact: true }).click()
  }
  await openStaff()
  await row().getByRole('button', { name: 'حاضر', exact: true }).click()
  await save()
  await distribute()
  await distribute()
  await notice('تسجيل وصول')
  const detail = parent.locator('[data-notification-attendance]')
  await expect(detail).toContainText('وقت الوصول المسجل:')
  await expect(detail).not.toContainText('وقت الانصراف المسجل:')
  await parent.screenshot({
    path: info.outputPath('attendance-arrival-parent-320.png'),
    fullPage: true,
  })
  // Legacy attendance correction remains separate from immutable verified physical custody.
  const savedRoster=await page.request.get(`/api/attendance/roster?classId=${child.classId}&date=${day}`,{headers})
  const baseline=(await savedRoster.json()).roster.find((r:{studentId:string})=>r.studentId===child.id).attendance
  const departure=await page.request.post(`/api/attendance/students/${child.id}/days/${day}/checkout`,{headers,data:{expectedAttendance:baseline}})
  expect(departure.ok()).toBe(true)
  await openStaff()
  await expect(row().getByText(/الانصراف:/)).toBeVisible()
  await distribute()
  await distribute()
  await notice('تسجيل انصراف')
  await expect(detail).toContainText('وقت الانصراف المسجل:')
  await row().getByRole('button', { name: 'غائب', exact: true }).click()
  const remaining = page.getByRole('button', { name: 'الباقون حاضرون', exact: true })
  if (await remaining.isEnabled()) await remaining.click()
  await expect(
    page.getByRole('button', { name: 'مراجعة واعتماد الغياب', exact: true }),
  ).toBeDisabled()
  await save()
  await distribute()
  await parent.goto('/portal/notifications')
  await parent.getByLabel('النوع', { exact: true }).selectOption('attendance')
  await expect(
    parent
      .locator('li')
      .filter({ has: parent.getByText(name, { exact: true }) })
      .filter({ has: parent.getByText('غياب معتمد', { exact: true }) }),
  ).toHaveCount(0)
  await page.getByRole('button', { name: 'مراجعة واعتماد الغياب', exact: true }).click()
  const review = page.getByRole('dialog', { name: 'مراجعة الغياب', exact: true })
  await expect(review).toContainText(name)
  await expect(
    review.getByRole('button', { name: 'تأكيد الغياب وإرسال التنبيهات', exact: true }),
  ).toBeEnabled()
  await page.screenshot({
    path: info.outputPath('attendance-absence-review-320.png'),
    fullPage: true,
  })
  await review.getByRole('button', { name: 'تأكيد الغياب وإرسال التنبيهات', exact: true }).click()
  await expect(review).not.toBeVisible()
  await distribute()
  await distribute()
  await notice('غياب معتمد')
  await expect(detail).toContainText('تمت مراجعة الغياب واعتماده.')
  await expect(detail).not.toContainText('وقت الوصول المسجل:')
  await parent.screenshot({
    path: info.outputPath('attendance-absence-parent-320.png'),
    fullPage: true,
  })
  await parent.request.put('/api/notifications/preferences', {
    headers: parentHeaders,
    data: { ...originalPrefs, attendance: false },
  })
  await parent.bringToFront()
  await expect(detail).toHaveCount(0, { timeout: 12000 })
  await parent.request.put('/api/notifications/preferences', {
    headers: parentHeaders,
    data: originalPrefs,
  })
}
