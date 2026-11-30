import { expect, type Page, type Request } from '@playwright/test'
import { expectToast } from './helpers'

type Role = {
  id: string
  name: string
  description: string | null
  permissions: string[]
  scopeMode: 'branches' | 'classes'
  requireMfa: boolean
  status: 'active' | 'inactive'
  revision: string
  memberCount: number
}

/** Real, disposable-database writes, within the administrator's one MFA session. */
export async function customRoleJourney(page: Page) {
  const suffix = Date.now()
  const roleName = `تحصيل تجريبي ${suffix}`
  const copyName = `نسخة تحصيل تجريبية ${suffix}`
  const staffName = `موظف تحصيل تجريبي ${suffix}`
  await page.goto('/app/roles')
  await expect(page.getByRole('heading', { name: 'الأدوار والصلاحيات', exact: true })).toBeVisible()
  await expect(page.getByText('دور نظامي', { exact: true })).toHaveCount(5)
  await page.getByRole('button', { name: 'دور جديد', exact: true }).click()
  const create = page.getByRole('dialog', { name: 'دور جديد', exact: true })
  await create.getByRole('textbox', { name: /^اسم الدور/ }).fill(roleName)
  await create.getByRole('checkbox', { name: 'تحصيل دفعات', exact: true }).check()
  await expect(
    create.getByRole('checkbox', { name: 'عرض الفواتير والحسابات', exact: true }),
  ).toBeChecked()
  await expect(
    create.getByRole('checkbox', { name: 'عرض الملف الصحي', exact: true }),
  ).not.toBeChecked()
  const created = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/roles' && response.request().method() === 'POST',
  )
  await create.getByRole('button', { name: 'إنشاء الدور', exact: true }).click()
  const response = await created
  expect(response.status()).toBe(201)
  const role = (await response.json()) as Role
  expect(role.permissions).toEqual(
    expect.arrayContaining(['finance', 'finance.read', 'finance.collect']),
  )
  expect(role.permissions).not.toContain('students')
  await expectToast(page, 'تم إنشاء الدور')

  await page.getByRole('button', { name: `نسخ ${roleName}`, exact: true }).click()
  const copy = page.getByRole('dialog', { name: 'نسخ الدور', exact: true })
  await copy.getByRole('textbox', { name: /^اسم الدور الجديد/ }).fill(copyName)
  const copied = page.waitForResponse(
    (result) => new URL(result.url()).pathname === `/api/roles/${role.id}/clone`,
  )
  await copy.getByRole('button', { name: 'نسخ الدور', exact: true }).click()
  const cloneResponse = await copied
  expect(cloneResponse.status()).toBe(201)
  const clone = (await cloneResponse.json()) as Role
  expect(clone.permissions).toEqual(role.permissions)
  expect(clone.memberCount).toBe(0)
  expect(clone.id).not.toBe(role.id)
  await expectToast(page, 'تم نسخ الدور')

  await page.goto('/app/users')
  await page.getByRole('button', { name: 'موظف جديد', exact: true }).click()
  const employee = page.getByRole('dialog', { name: 'موظف جديد', exact: true })
  await employee
    .getByRole('combobox', { name: 'طريقة إعداد الدخول', exact: true })
    .selectOption('activation_link')
  await employee.getByRole('textbox', { name: /^الاسم/ }).fill(staffName)
  await employee
    .getByRole('textbox', { name: /^البريد الإلكتروني/ })
    .fill(`custom-role-${suffix}@example.test`)
  await employee.getByRole('combobox', { name: 'الدور', exact: true }).selectOption('custom_staff')
  await employee.getByRole('combobox', { name: 'الدور المخصص', exact: true }).selectOption(role.id)
  await employee
    .getByRole('group', { name: /^الفروع/ })
    .getByRole('checkbox')
    .first()
    .check()
  const assigned = page.waitForResponse(
    (result) =>
      new URL(result.url()).pathname === '/api/users' && result.request().method() === 'POST',
  )
  await employee.getByRole('button', { name: 'إضافة', exact: true }).click()
  const assignmentResponse = await assigned
  expect(assignmentResponse.status()).toBe(201)
  const employeeBody = assignmentResponse.request().postDataJSON() as {
    role: string
    customRoleId: string
    branchIds: string[]
  }
  expect(employeeBody.role).toBe('custom_staff')
  expect(employeeBody.customRoleId).toBe(role.id)
  expect(employeeBody.branchIds.length).toBeGreaterThan(0)
  await expect(page).toHaveURL(/\/app\/users\/[0-9a-f-]{36}$/)
  await expect(page.getByRole('heading', { name: new RegExp(staffName) })).toBeVisible()
  await expect(page.locator('main').getByText(roleName, { exact: true }).first()).toBeVisible()

  await page.goto('/app/roles')
  await page.getByRole('button', { name: `تعديل ${roleName}`, exact: true }).click()
  const edit = page.getByRole('dialog', { name: `تعديل الدور: ${roleName}`, exact: true })
  await edit
    .getByRole('textbox', { name: 'الوصف', exact: true })
    .fill('التحصيل وإيصالاته، دون الوصول لملف الطفل')
  await edit.getByRole('checkbox', { name: 'عرض وطباعة الإيصالات', exact: true }).check()
  await expect(edit.getByRole('button', { name: 'تطبيق التغييرات', exact: true })).toHaveCount(0)
  await edit.getByRole('button', { name: 'مراجعة التأثير', exact: true }).click()
  await expect(edit.getByText('سيتأثر 1 مستخدم بهذا التعديل.', { exact: true })).toBeVisible()
  await expect(edit.getByText(`${staffName} · نشط`, { exact: true })).toBeVisible()
  await expect(edit.getByText('عرض وطباعة الإيصالات', { exact: true })).toBeVisible()
  const applied = page.waitForResponse(
    (result) =>
      new URL(result.url()).pathname === `/api/roles/${role.id}` &&
      result.request().method() === 'PATCH',
  )
  await edit.getByRole('button', { name: 'تطبيق التغييرات', exact: true }).click()
  const updateResponse = await applied
  expect(updateResponse.status()).toBe(200)
  const updated = (await updateResponse.json()) as Role
  expect(updated.revision).not.toBe(role.revision)
  expect(updated.memberCount).toBe(1)
  expect(updated.permissions).toContain('finance.receipts')
  await expectToast(page, 'تم تحديث الدور والصلاحيات')
}

const fixtureRole = (): Role => ({
  id: '00000000-0000-4000-8000-00000000e141',
  name: 'دور اختبار المسودة',
  description: 'الوصف المحفوظ',
  permissions: ['dashboard', 'classes', 'classes.read'],
  scopeMode: 'classes',
  requireMfa: false,
  status: 'active',
  revision: '1',
  memberCount: 0,
})

const roleRoutes = (url: URL) =>
  url.pathname === '/api/roles' || url.pathname.startsWith('/api/roles/')

/** All definition reads and commands are intercepted; no fixture writes reach the API. */
export async function customRoleReadGuards(page: Page) {
  const role = fixtureRole()
  let reads = 0
  let failRead = false
  let release = () => {}
  const freshReadGate = new Promise<void>((resolve) => {
    release = resolve
  })
  const writes: Request[] = []
  await page.route(roleRoutes, async (route) => {
    const request = route.request()
    if (request.method() !== 'GET') {
      writes.push(request)
      return route.fulfill({
        status: 405,
        json: { error: { code: 'FIXTURE_UNEXPECTED', message: 'Writes must stay blocked' } },
      })
    }
    if (new URL(request.url()).pathname === '/api/roles')
      return route.fulfill({ json: { items: [role], nextCursor: null } })
    reads++
    if (reads === 2) await freshReadGate
    if (failRead)
      return route.fulfill({
        status: 503,
        json: { error: { code: 'UNAVAILABLE', message: 'Synthetic role read failure' } },
      })
    return route.fulfill({ json: role })
  })
  const previousViewport = page.viewportSize()
  try {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/app/roles')
    await page.getByRole('button', { name: `تعديل ${role.name}`, exact: true }).click()
    const edit = page.getByRole('dialog', { name: `تعديل الدور: ${role.name}`, exact: true })
    await expect(edit).toBeVisible()
    const draft = edit.getByRole('textbox', { name: 'الوصف', exact: true })
    await draft.fill('مسودة محفوظة أثناء انقطاع الاتصال')
    const review = edit.getByRole('button', { name: 'مراجعة التأثير', exact: true })
    await expect.poll(() => reads).toBeGreaterThanOrEqual(2)
    await expect(review).toBeDisabled()
    await expect(edit.getByText(/تعذر التحقق من الدور الحالي أو الاتصال/)).toBeVisible()
    release()
    await expect(review).toBeEnabled()
    const dialogBox = await edit.boundingBox()
    expect(dialogBox).not.toBeNull()
    expect(dialogBox!.x).toBeGreaterThanOrEqual(0)
    expect(dialogBox!.x + dialogBox!.width).toBeLessThanOrEqual(391)

    await page.context().setOffline(true)
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false)
    await expect(review).toBeDisabled()
    await expect(draft).toHaveValue('مسودة محفوظة أثناء انقطاع الاتصال')
    const beforeReconnect = reads
    failRead = true
    await page.context().setOffline(false)
    // Both the reconnect read and its one automatic retry fail before explicit recovery.
    await expect.poll(() => reads).toBeGreaterThanOrEqual(beforeReconnect + 2)
    await expect(edit.getByText(/تعذر التحقق من الدور الحالي أو الاتصال/)).toBeVisible()
    await expect(review).toBeDisabled()
    await expect(draft).toHaveValue('مسودة محفوظة أثناء انقطاع الاتصال')
    failRead = false
    await edit.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click()
    await expect(review).toBeEnabled()
    await expect(draft).toHaveValue('مسودة محفوظة أثناء انقطاع الاتصال')
    expect(writes).toHaveLength(0)
    await page.keyboard.press('Escape')
    await expect(edit).toHaveCount(0)
  } finally {
    release()
    await page.context().setOffline(false)
    await page.unroute(roleRoutes)
    if (previousViewport) await page.setViewportSize(previousViewport)
  }
}

/** A conflicting apply cannot silently overwrite a newer definition or discard the draft. */
export async function customRoleConflict(page: Page) {
  let role = fixtureRole()
  const previews: { expectedRevision: string; description: string | null }[] = []
  const writes: { expectedRevision: string; description: string | null }[] = []
  await page.route(roleRoutes, async (route) => {
    const request = route.request()
    const pathname = new URL(request.url()).pathname
    if (request.method() === 'GET')
      return route.fulfill({
        json: pathname === '/api/roles' ? { items: [role], nextCursor: null } : role,
      })
    const body = request.postDataJSON() as Role & { expectedRevision: string }
    if (pathname.endsWith('/preview')) {
      previews.push(body)
      return route.fulfill({
        json: {
          revision: role.revision,
          memberCount: 0,
          affectedUsers: [],
          addedPermissions: [],
          removedPermissions: [],
          scopeChanged: false,
          mfaChanged: false,
        },
      })
    }
    if (request.method() === 'PATCH') {
      writes.push(body)
      if (writes.length === 1) {
        role = { ...role, revision: '2', description: 'تعديل جلسة أخرى' }
        return route.fulfill({
          status: 409,
          json: { error: { code: 'CONFLICT', message: 'Synthetic role revision conflict' } },
        })
      }
      expect(body.expectedRevision).toBe(role.revision)
      role = { ...role, ...body, revision: '3' }
      return route.fulfill({ json: role })
    }
    return route.fulfill({
      status: 405,
      json: { error: { code: 'FIXTURE_UNEXPECTED', message: pathname } },
    })
  })
  try {
    await page.goto('/app/roles')
    await page.getByRole('button', { name: `تعديل ${role.name}`, exact: true }).click()
    const edit = page.getByRole('dialog', { name: `تعديل الدور: ${role.name}`, exact: true })
    await edit
      .getByRole('textbox', { name: 'الوصف', exact: true })
      .fill('مسودة المستخدم بعد التعارض')
    await edit.getByRole('button', { name: 'مراجعة التأثير', exact: true }).click()
    await edit.getByRole('button', { name: 'تطبيق التغييرات', exact: true }).click()
    await expect(edit.getByText(/تغير الدور في جلسة أخرى/)).toBeVisible()
    await expect(edit.getByRole('button', { name: 'تطبيق التغييرات', exact: true })).toBeDisabled()
    const adopt = edit.getByRole('button', {
      name: 'اعتماد النسخة الحالية مع الاحتفاظ بالمسودة',
      exact: true,
    })
    await expect(adopt).toBeEnabled()
    await adopt.click()
    await expect(edit.getByRole('textbox', { name: 'الوصف', exact: true })).toHaveValue(
      'مسودة المستخدم بعد التعارض',
    )
    await edit.getByRole('button', { name: 'مراجعة التأثير', exact: true }).click()
    await edit.getByRole('button', { name: 'تطبيق التغييرات', exact: true }).click()
    await expect(edit).toHaveCount(0)
    expect(previews.map((preview) => preview.expectedRevision)).toEqual(['1', '2'])
    expect(writes.map((write) => write.expectedRevision)).toEqual(['1', '2'])
    expect(writes.every((write) => write.description === 'مسودة المستخدم بعد التعارض')).toBe(true)
  } finally {
    await page.unroute(roleRoutes)
  }
}

/** UI-only capability fixtures: readable data stays visible while every write control stays closed. */
export async function customRoleReadonlyViews(page: Page) {
  const branchId = '00000000-0000-4000-8000-00000000e142'
  const classId = '00000000-0000-4000-8000-00000000e143'
  const subjectId = '00000000-0000-4000-8000-00000000e144'
  const recordId = '00000000-0000-4000-8000-00000000e145'
  let hasSubject = false
  let finalized = false
  const writes: Request[] = []
  const meRead = '**/api/auth/me'
  const domainRoutes = (url: URL) =>
    ['/api/branches', '/api/classes', '/api/payroll'].includes(url.pathname) ||
    url.pathname.startsWith('/api/lms/') ||
    url.pathname.startsWith('/api/payroll/')
  await page.route(meRead, async (route) => {
    const response = await route.fetch()
    const actual = (await response.json()) as Record<string, unknown>
    await route.fulfill({
      json: {
        ...actual,
        role: 'custom_staff',
        customRoleId: fixtureRole().id,
        customRoleName: 'قراءة المنهج والمرتبات',
        branchIds: [branchId],
        classIds: [],
        scopeMode: 'branches',
        permissions: [
          'dashboard',
          'classes',
          'classes.read',
          'lms',
          'lms.read',
          'payroll',
          'payroll.read',
        ],
      },
    })
  })
  await page.route(domainRoutes, (route) => {
    const request = route.request()
    const pathname = new URL(request.url()).pathname
    if (request.method() !== 'GET') {
      writes.push(request)
      return route.fulfill({
        status: 405,
        json: { error: { code: 'FIXTURE_UNEXPECTED', message: 'Readonly role must not write' } },
      })
    }
    if (pathname === '/api/branches')
      return route.fulfill({
        json: {
          items: [{ id: branchId, name: 'فرع قراءة الصلاحيات', status: 'active' }],
          nextCursor: null,
        },
      })
    if (pathname === '/api/classes')
      return route.fulfill({
        json: {
          items: [{ id: classId, branchId, name: 'فصل قراءة الصلاحيات', status: 'active' }],
          nextCursor: null,
        },
      })
    if (pathname === `/api/lms/classes/${classId}/subjects`)
      return route.fulfill({
        json: {
          items: hasSubject
            ? [
                {
                  id: subjectId,
                  branchId,
                  classId,
                  name: 'مادة قراءة الصلاحيات',
                  sortOrder: 0,
                  lessonCount: 0,
                  publishedCount: 0,
                },
              ]
            : [],
        },
      })
    if (pathname === `/api/lms/subjects/${subjectId}/lessons`)
      return route.fulfill({ json: { items: [] } })
    const record = {
      id: recordId,
      branchId,
      userId: '00000000-0000-4000-8000-00000000e146',
      userName: 'موظف قراءة المرتبات',
      month: '2026-09-01',
      status: finalized ? 'finalized' : 'draft',
      baseSalaryMinor: 100_000,
      absenceDays: 0,
      absenceDeductionMinor: 0,
      netMinor: 100_000,
      paidMinor: finalized ? 25_000 : 0,
      notes: '',
    }
    if (pathname === '/api/payroll')
      return route.fulfill({ json: { items: [record], nextCursor: null } })
    if (pathname === `/api/payroll/${recordId}`)
      return route.fulfill({
        json: {
          ...record,
          adjustments: [
            {
              id: '00000000-0000-4000-8000-00000000e147',
              type: 'bonus',
              amountMinor: 1_000,
              note: 'مكافأة محفوظة',
            },
          ],
          payouts: finalized
            ? [
                {
                  id: '00000000-0000-4000-8000-00000000e148',
                  amountMinor: 25_000,
                  paidAt: '2026-09-30',
                  method: 'cash',
                  note: '',
                  reversesPayoutId: null,
                  reversedMinor: 0,
                },
              ]
            : [],
        },
      })
    return route.fulfill({
      status: 405,
      json: { error: { code: 'FIXTURE_UNEXPECTED', message: pathname } },
    })
  })
  try {
    await page.goto('/app/lms')
    await expect(page.getByRole('heading', { name: 'المنهج والدروس', exact: true })).toBeVisible()
    await expect(page.getByText('لا توجد مواد بعد.', { exact: true })).toBeVisible()
    await expect(page.getByText('لا توجد مواد في هذا الفصل بعد', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'مادة', exact: true })).toBeDisabled()
    hasSubject = true
    await page.reload()
    await expect(page.getByText('لا توجد دروس في هذه المادة بعد', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'تعديل المادة', exact: true })).toBeDisabled()
    await expect(page.getByRole('button', { name: 'درس جديد', exact: true })).toBeDisabled()

    await page.goto('/app/payroll')
    await expect(
      page.getByRole('button', { name: 'إعداد / تحديث المسودات', exact: true }),
    ).toHaveCount(0)
    await page.getByRole('row').filter({ hasText: 'موظف قراءة المرتبات' }).click()
    const details = page.getByRole('dialog', { name: /موظف قراءة المرتبات/ })
    await expect(details.getByText(/مكافأة محفوظة/)).toBeVisible()
    await expect(details.getByRole('button', { name: 'اعتماد الشهر', exact: true })).toHaveCount(0)
    await expect(details.getByRole('button', { name: 'حذف', exact: true })).toHaveCount(0)
    await expect(details.getByRole('heading', { name: 'الصرف', exact: true })).toHaveCount(0)
    await expect(details.getByRole('textbox')).toHaveCount(0)
    await page.keyboard.press('Escape')
    finalized = true
    await page.reload()
    await page.getByRole('row').filter({ hasText: 'موظف قراءة المرتبات' }).click()
    await expect(details.getByRole('heading', { name: 'الصرف', exact: true })).toBeVisible()
    await expect(details.getByRole('button', { name: 'إلغاء الصرف', exact: true })).toHaveCount(0)
    await expect(details.getByRole('textbox')).toHaveCount(0)
    expect(writes).toHaveLength(0)
    await page.keyboard.press('Escape')
  } finally {
    await page.unroute(meRead)
    await page.unroute(domainRoutes)
    // Restore actual server-backed /auth/me before the shared administrator journey continues.
    await page.goto('/app/roles')
    await expect(
      page.getByRole('heading', { name: 'الأدوار والصلاحيات', exact: true }),
    ).toBeVisible()
  }
}
