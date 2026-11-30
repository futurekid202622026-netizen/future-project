import { expect, type Page, type TestInfo, type BrowserContext } from '@playwright/test'
export async function timetableDelegationCases(
  admin: Page,
  headers: Record<string, string>,
  child: { branchId: string; classId: string },
  date: string,
  teacher: string,
  info: TestInfo,
) {
  const contexts: BrowserContext[] = []
  const make = async (operation: string) => {
    const tag = crypto.randomUUID(),
      email = `schedule-${tag}@example.test`,
      temporary = 'river silver cloud garden 87',
      chosen = 'yellow stone autumn valley 92'
    const role = await admin.request.post('/api/roles', {
      headers,
      data: {
        name: `Schedule ${tag}`,
        permissions: ['dashboard', 'timetable', 'timetable.read', operation],
        scopeMode: 'classes',
        requireMfa: false,
        status: 'active',
      },
    })
    expect(role.status()).toBe(201)
    const staff = await admin.request.post('/api/users', {
      headers,
      data: {
        name: 'موظف جدول تجريبي',
        email,
        role: 'custom_staff',
        customRoleId: (await role.json()).id,
        branchIds: [child.branchId],
        classIds: [child.classId],
        temporaryPassword: temporary,
      },
    })
    expect(staff.status()).toBe(201)
    const context = await admin
      .context()
      .browser()!
      .newContext({
        baseURL: 'http://localhost:3300',
        viewport: { width: 390, height: 844 },
        locale: 'ar-EG',
        timezoneId: 'Africa/Cairo',
      })
    contexts.push(context)
    const page = await context.newPage()
    await page.goto('/login')
    await page.getByLabel('البريد الإلكتروني أو رقم الهاتف').fill(email)
    await page.locator('input[autocomplete="current-password"]').fill(temporary)
    await page.getByRole('button', { name: 'دخول', exact: true }).click()
    await expect(page).toHaveURL(/\/change-password$/)
    await page.getByLabel(/^كلمة المرور الحالية/).fill(temporary)
    await page.getByLabel(/^كلمة المرور الجديدة/).fill(chosen)
    await page.getByLabel(/^تأكيد كلمة المرور الجديدة/).fill(chosen)
    await page.getByRole('button', { name: 'تغيير كلمة المرور', exact: true }).click()
    await expect(page).toHaveURL(/\/app$/)
    return page
  }
  try {
    await admin.goto('/app/roles')
    await admin.getByRole('button', { name: 'دور جديد', exact: true }).click()
    const roleEditor = admin.getByRole('dialog', { name: 'دور جديد', exact: true })
    await roleEditor.getByRole('checkbox', { name: 'اعتماد الجداول ونشرها', exact: true }).check()
    await expect(
      roleEditor.getByRole('checkbox', { name: 'عرض الجداول ضمن نطاق العمل', exact: true }),
    ).toBeChecked()
    await expect(
      roleEditor.getByRole('checkbox', { name: 'إعداد الجداول وتعديل المسودات', exact: true }),
    ).not.toBeChecked()
    await roleEditor
      .getByRole('checkbox', { name: 'إلغاء الحصص', exact: true })
      .scrollIntoViewIfNeeded()
    await admin.screenshot({
      path: info.outputPath('timetable-role-capabilities-320.png'),
      fullPage: true,
    })
    await roleEditor.getByRole('button', { name: 'إغلاق', exact: true }).click()
    const writer = await make('timetable.write'),
      approver = await make('timetable.publish')
    await writer.goto('/app/timetable/plans')
    await writer.getByRole('button', { name: 'جدول أسبوعي جديد', exact: true }).click()
    const draft = writer.getByRole('dialog', { name: 'جدول أسبوعي جديد', exact: true })
    await draft
      .getByRole('textbox', { name: 'اسم الجدول', exact: true })
      .fill('مسودة موظف لاعتماد المشرف')
    await draft.getByRole('combobox', { name: 'الفرع', exact: true }).selectOption(child.branchId)
    await draft.getByRole('combobox', { name: 'الفصل', exact: true }).selectOption(child.classId)
    await draft.getByLabel(/^بداية التكرار/).fill(date)
    await draft.getByLabel(/^نهاية التكرار/).fill(date)
    await draft.getByRole('button', { name: 'إضافة حصة الإثنين', exact: true }).click()
    await draft.getByRole('textbox', { name: 'اسم الحصة', exact: true }).fill('حصة بصلاحيات مفصولة')
    await draft
      .getByRole('combobox', { name: 'مدرس الحصة الأسبوعية', exact: true })
      .selectOption(teacher)
    await expect(
      draft.getByRole('button', { name: 'معاينة الحصص قبل الاعتماد', exact: true }),
    ).toHaveCount(0)
    const created = writer.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === '/api/timetable/plans' && r.request().method() === 'POST',
    )
    await draft.getByRole('button', { name: 'حفظ المسودة للمراجعة', exact: true }).click()
    const plan = (await (await created).json()) as { id: string }
    await expect(draft).not.toBeVisible()
    await expect(
      writer
        .locator(`[data-weekly-plan="${plan.id}"]`)
        .getByRole('button', { name: 'تعديل المسودة', exact: true }),
    ).toBeVisible()
    await approver.goto('/app/timetable/plans')
    await expect(
      approver.getByRole('button', { name: 'جدول أسبوعي جديد', exact: true }),
    ).toHaveCount(0)
    await approver
      .locator(`[data-weekly-plan="${plan.id}"]`)
      .getByRole('button', { name: 'مراجعة المسودة واعتمادها', exact: true })
      .click()
    const readOnly = approver.getByRole('dialog', { name: 'مراجعة مسودة الجدول', exact: true })
    await expect(readOnly.getByRole('textbox', { name: 'اسم الجدول', exact: true })).toBeDisabled()
    await readOnly.getByRole('button', { name: 'معاينة الحصص قبل الاعتماد', exact: true }).click()
    const preview = approver.getByRole('dialog', { name: 'مراجعة الجدول الأسبوعي', exact: true })
    await expect(preview.getByText('حصص جديدة: 1', { exact: true })).toBeVisible()
    await approver.screenshot({
      path: info.outputPath('timetable-delegated-approval-390.png'),
      fullPage: true,
    })
    await preview.getByRole('button', { name: 'تأكيد اعتماد الجدول', exact: true }).click()
    await expect(preview).not.toBeVisible()
    await writer.reload()
    await expect(
      writer.locator(`[data-weekly-plan="${plan.id}"]`).getByText('معتمد', { exact: true }),
    ).toBeVisible()
    await expect(
      writer
        .locator(`[data-weekly-plan="${plan.id}"]`)
        .getByRole('button', { name: 'تعديل الجدول للمواعيد القادمة', exact: true }),
    ).toHaveCount(0)
  } finally {
    for (const c of contexts) await c.close()
  }
}
