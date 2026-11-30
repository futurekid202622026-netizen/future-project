import { expect, test } from './fixtures'
import {
  configuredStaffAssignments,
  fillStaffAssignment,
  fixtureStaffAssignments,
  legacyStaffAssignments,
  openStaffAssignments,
  staffUiBranch,
  staffUiClassId,
  staffUiOtherBranch,
  staffUiUserId,
} from './staff-assignments-ui-fixtures'

test.use({ viewport: { width: 1440, height: 1000 }, colorScheme: 'light' })
test.afterEach(async ({ page }) => page.unrouteAll({ behavior: 'wait' }))
for (const actor of ['manager', 'teacher', 'custom'] as const) {
  test(`${actor} cannot read or manage staff dated assignments`, async ({ page }) => {
    const audit = await fixtureStaffAssignments(page, { actor })
    await page.goto(`/app/users/${staffUiUserId}`)
    if (actor === 'custom') {
      await expect(
        page.getByText('ليست لديك صلاحية عرض ملفات الموظفين.', { exact: true }),
      ).toBeVisible()
      expect(audit.reads.filter((url) => url.pathname === `/api/users/${staffUiUserId}`)).toEqual(
        [],
      )
    } else {
      await expect(
        page.getByRole('heading', { name: 'معلمة اختبار الموظفين', exact: true }),
      ).toBeVisible()
    }
    await expect(page.getByRole('button', { name: 'إدارة أماكن العمل', exact: true })).toHaveCount(
      0,
    )
    expect(audit.reads.filter((url) => url.pathname.endsWith('/assignments'))).toEqual([])
    expect(audit.writes).toEqual([])
  })
}

test('legacy setup shows every old place with no inferred dates and requires acknowledgement', async ({
  page,
}) => {
  const audit = await fixtureStaffAssignments(page, {
    assignments: (route) => route.fulfill({ json: legacyStaffAssignments }),
  })
  const manager = await openStaffAssignments(page)
  await expect(manager.getByRole('article')).toHaveCount(2)
  await expect(manager.getByLabel(/^يبدأ المكان/)).toHaveCount(0)
  await manager.getByRole('button', { name: 'تحديد فترات أماكن العمل', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'تحديد فترات أماكن العمل', exact: true })
  await expect(dialog.getByLabel(/^يبدأ المكان/)).toHaveCount(2)
  await expect(dialog.getByLabel(/^يبدأ المكان 1 من/)).toHaveValue('')
  await expect(dialog.getByLabel(/^يبدأ المكان 2 من/)).toHaveValue('')
  await expect(dialog.getByLabel('الفصل أو الفرع 2', { exact: true })).toHaveValue(staffUiClassId)
  await expect(
    dialog.getByRole('button', { name: 'اعتماد أماكن العمل', exact: true }),
  ).toBeDisabled()
  await dialog.getByRole('checkbox').check()
  await dialog.getByRole('button', { name: 'اعتماد أماكن العمل', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('حدد تاريخ البداية')
  expect(audit.writes).toEqual([])
})

test('one-place submission preserves bigint revision and prevents duplicate submits', async ({
  page,
}) => {
  let release: (() => void) | undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const other = {
    branchId: staffUiOtherBranch,
    classId: null,
    validFrom: '2026-10-01',
    validUntil: null,
  }
  const current = configuredStaffAssignments([other], '9007199254740993')
  const audit = await fixtureStaffAssignments(page, {
    assignments: (route) => route.fulfill({ json: current }),
    write: async (route) => {
      await gate
      await route.fulfill({ json: current })
    },
  })
  await openStaffAssignments(page)
  const dialog = await fillStaffAssignment(page)
  await dialog.getByRole('button', { name: 'حفظ مكان العمل', exact: true }).evaluate((button) => {
    ;(button as HTMLButtonElement).click()
    ;(button as HTMLButtonElement).click()
  })
  await expect.poll(() => audit.writes.length).toBe(1)
  expect(audit.writes[0]?.postDataJSON()).toEqual({
    expectedRevision: '9007199254740993',
    reason: 'تكليف مصطنع لفصل محدد',
    entries: [
      other,
      {
        branchId: staffUiBranch,
        classId: staffUiClassId,
        validFrom: '2026-10-20',
        validUntil: '2026-12-31',
      },
    ],
  })
  release?.()
  await expect(dialog).toHaveCount(0)
})

test('assignment dates and reason validate before a mutation', async ({ page }) => {
  const audit = await fixtureStaffAssignments(page)
  await openStaffAssignments(page)
  const dialog = await fillStaffAssignment(page)
  await dialog.getByLabel('ينتهي في', { exact: true }).fill('2026-10-19')
  await dialog.getByRole('button', { name: 'حفظ مكان العمل', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('راجع تاريخ النهاية')
  expect(audit.writes).toEqual([])
  await dialog.getByLabel('ينتهي في', { exact: true }).fill('2026-12-31')
  await dialog.getByLabel(/^سبب التغيير/).fill('')
  await dialog.getByRole('button', { name: 'حفظ مكان العمل', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('سبب التغيير')
  expect(audit.writes).toEqual([])
})

test('conflict refresh preserves every draft field and rebases onto unrelated places', async ({
  page,
}) => {
  let current = configuredStaffAssignments()
  const audit = await fixtureStaffAssignments(page, {
    assignments: (route) => route.fulfill({ json: current }),
    write: (route) =>
      audit.writes.length === 1
        ? route.fulfill({
            status: 409,
            json: { error: { code: 'CONFLICT', message: 'Concurrent modification' } },
          })
        : route.fulfill({ json: current }),
  })
  await openStaffAssignments(page)
  const dialog = await fillStaffAssignment(page)
  await dialog.getByRole('button', { name: 'حفظ مكان العمل', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'حفظ مكان العمل', exact: true })).toBeDisabled()
  const remote = {
    branchId: staffUiOtherBranch,
    classId: null,
    validFrom: '2026-10-01',
    validUntil: null,
  }
  current = configuredStaffAssignments([remote], '9007199254740994')
  await dialog
    .getByRole('button', { name: 'تحديث البيانات مع الاحتفاظ بالمسودة', exact: true })
    .click()
  await expect(dialog.getByRole('button', { name: 'حفظ مكان العمل', exact: true })).toBeEnabled()
  await expect(dialog.getByLabel(/^الفرع/)).toHaveValue(staffUiBranch)
  await expect(dialog.getByLabel(/^الفصل أو الفرع/)).toHaveValue(staffUiClassId)
  await expect(dialog.getByLabel(/^يبدأ من/)).toHaveValue('2026-10-20')
  await expect(dialog.getByLabel('ينتهي في', { exact: true })).toHaveValue('2026-12-31')
  await expect(dialog.getByLabel(/^سبب التغيير/)).toHaveValue('تكليف مصطنع لفصل محدد')
  await dialog.getByRole('button', { name: 'حفظ مكان العمل', exact: true }).click()
  await expect.poll(() => audit.writes.length).toBe(2)
  expect(audit.writes[1]?.postDataJSON().expectedRevision).toBe('9007199254740994')
  expect(audit.writes[1]?.postDataJSON().entries).toContainEqual(remote)
})

test('403 hides cached draft and blocks all further assignment writes', async ({ page }) => {
  const audit = await fixtureStaffAssignments(page, {
    write: (route) =>
      route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN', message: 'Forbidden' } } }),
  })
  await openStaffAssignments(page)
  const dialog = await fillStaffAssignment(page)
  await dialog.getByRole('button', { name: 'حفظ مكان العمل', exact: true }).click()
  await expect(
    dialog.getByText('لم تعد لديك صلاحية إدارة أماكن العمل.', { exact: true }),
  ).toBeVisible()
  await expect(dialog.getByLabel(/^سبب التغيير/)).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'حفظ مكان العمل', exact: true })).toHaveCount(0)
  expect(audit.writes).toHaveLength(1)
})

test('failed schedule GET never opens an editor or substitutes a legacy baseline', async ({
  page,
}) => {
  const audit = await fixtureStaffAssignments(page, {
    assignments: (route) =>
      route.fulfill({ status: 500, json: { error: { code: 'INTERNAL', message: 'Unavailable' } } }),
  })
  await page.goto(`/app/users/${staffUiUserId}`)
  await expect(
    page.getByRole('region', { name: 'أماكن عمل الموظف', exact: true }).getByRole('alert'),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: 'إدارة أماكن العمل', exact: true })).toHaveCount(0)
  expect(audit.writes).toEqual([])
})

test('an unavailable class catalog blocks the work-place editor and all writes', async ({
  page,
}) => {
  const audit = await fixtureStaffAssignments(page, {
    catalog: (route, url) =>
      url.pathname === '/api/branches'
        ? route.fulfill({
            json: { items: [{ id: staffUiBranch, name: 'فرع التكليفات', status: 'active' }] },
          })
        : route.fulfill({
            status: 500,
            json: { error: { code: 'INTERNAL', message: 'Unavailable page' } },
          }),
  })
  const dialog = await openStaffAssignments(page)
  await expect(dialog.getByText(/تعذر تحميل الفروع والفصول/)).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'إضافة مكان عمل', exact: true })).toHaveCount(0)
  expect(audit.writes).toEqual([])
})

test('future place is labeled inactive today and canceling the last place explicitly revokes all scopes', async ({
  page,
}) => {
  const future = {
    branchId: staffUiBranch,
    classId: staffUiClassId,
    validFrom: '2026-10-20',
    validUntil: '2026-12-31',
  }
  const current = configuredStaffAssignments([future])
  const audit = await fixtureStaffAssignments(page, {
    assignments: (route) => route.fulfill({ json: current }),
    write: (route) => route.fulfill({ json: configuredStaffAssignments([], '2') }),
  })
  const manager = await openStaffAssignments(page)
  await manager.getByRole('button', { name: /^تبدأ لاحقًا/ }).click()
  await manager.getByRole('button', { name: 'تعديل المكان', exact: true }).click()
  const editing = page.getByRole('dialog', { name: 'تعديل مكان العمل', exact: true })
  await expect(
    editing.getByText('هذا المكان مستقبلي ولا يمنح وصولًا حاليًا.', { exact: true }),
  ).toBeVisible()
  await editing.getByRole('button', { name: 'إلغاء', exact: true }).click()
  await manager.getByRole('button', { name: 'إلغاء المكان القادم', exact: true }).click()
  const cancel = page.getByRole('dialog', { name: 'إلغاء مكان العمل القادم', exact: true })
  await cancel.getByRole('button', { name: 'تأكيد الإلغاء', exact: true }).click()
  await expect.poll(() => audit.writes.length).toBe(1)
  expect(audit.writes[0]?.postDataJSON().entries).toEqual([])
})
for (const role of ['accountant', 'branch_manager'] as const) {
  test(`${role} only offers branch scope without class selection`, async ({ page }) => {
    const audit = await fixtureStaffAssignments(page, {
      user: { role },
      assignments: (route) =>
        route.fulfill({ json: { ...configuredStaffAssignments(), role, scopeMode: 'branches' } }),
    })
    const manager = await openStaffAssignments(page)
    await manager.getByRole('button', { name: 'إضافة مكان عمل', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'إضافة مكان عمل', exact: true })
    await expect(dialog.getByRole('combobox')).toHaveCount(1)
    await expect(dialog.getByLabel(/^الفصل/)).toHaveCount(0)
    expect(audit.writes).toEqual([])
  })
}

test('configured old branch form is read only and directs the administrator to dated work places', async ({
  page,
}) => {
  const audit = await fixtureStaffAssignments(page, { user: { assignmentConfigured: true } })
  await page.goto(`/app/users/${staffUiUserId}`)
  const region = page.getByRole('region', { name: 'الفروع ونطاق العمل', exact: true })
  for (const checkbox of await region.getByRole('checkbox').all())
    await expect(checkbox).toBeDisabled()
  await expect(region.getByRole('button', { name: 'حفظ الفروع', exact: true })).toHaveCount(0)
  await expect(region.getByRole('link', { name: 'فتح أماكن العمل', exact: true })).toBeVisible()
  expect(audit.writes).toEqual([])
})

for (const scopeMode of ['branches', 'classes'] as const) {
  test(`custom staff respects its ${scopeMode} scope mode`, async ({ page }) => {
    const audit = await fixtureStaffAssignments(page, {
      user: { role: 'custom_staff', scopeMode },
      assignments: (route) =>
        route.fulfill({
          json: {
            ...configuredStaffAssignments(),
            role: 'custom_staff',
            scopeMode,
            customRoleId: staffUiUserId,
          },
        }),
    })
    const manager = await openStaffAssignments(page)
    await manager.getByRole('button', { name: 'إضافة مكان عمل', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'إضافة مكان عمل', exact: true })
    if (scopeMode === 'branches') await expect(dialog.getByLabel(/^الفصل/)).toHaveCount(0)
    else {
      await dialog.getByLabel(/^الفرع/).selectOption(staffUiBranch)
      const picker = dialog.getByLabel(/^الفصل/)
      await expect(picker.locator('option', { hasText: 'العمل في الفرع' })).toHaveCount(0)
      await expect(picker.locator('option', { hasText: 'فصل التكليفات' })).toHaveCount(1)
    }
    expect(audit.writes).toEqual([])
  })
}

test('a role change after conflict retains the draft and locks saving until the current role is reviewed', async ({
  page,
}) => {
  let current = configuredStaffAssignments()
  const audit = await fixtureStaffAssignments(page, {
    assignments: (route) => route.fulfill({ json: current }),
    write: (route) =>
      route.fulfill({
        status: 409,
        json: { error: { code: 'CONFLICT', message: 'Role changed' } },
      }),
  })
  await openStaffAssignments(page)
  const dialog = await fillStaffAssignment(page)
  await dialog.getByRole('button', { name: 'حفظ مكان العمل', exact: true }).click()
  current = {
    ...current,
    role: 'accountant',
    scopeMode: 'branches',
    configurationMatchesRole: false,
  }
  await dialog
    .getByRole('button', { name: 'تحديث البيانات مع الاحتفاظ بالمسودة', exact: true })
    .click()
  await expect(dialog.getByRole('button', { name: 'حفظ مكان العمل', exact: true })).toBeDisabled()
  await expect(dialog.getByLabel(/^يبدأ من/)).toHaveValue('2026-10-20')
  await expect(dialog.getByLabel(/^الفصل أو الفرع/)).toHaveValue(staffUiClassId)
  await expect(dialog).toContainText('تغير دور الموظف')
  expect(audit.writes).toHaveLength(1)
})

test('class editing preserves unseen future teacher bindings and freezes configured teachers', async ({
  page,
}) => {
  const futureTeacherId = '00000000-0000-4000-8000-00000000fb05'
  const audit = await fixtureStaffAssignments(page, {
    user: { assignmentConfigured: true },
    catalog: (route, url) =>
      url.pathname === '/api/branches'
        ? route.fulfill({
            json: { items: [{ id: staffUiBranch, name: 'فرع التكليفات', status: 'active' }] },
          })
        : route.fulfill({
            json: {
              items: [
                {
                  id: staffUiClassId,
                  branchId: staffUiBranch,
                  name: 'فصل التكليفات',
                  status: 'active',
                  capacity: 20,
                  ageMin: 2,
                  ageMax: 5,
                  studentCount: 1,
                  stageId: null,
                  stageName: null,
                  stageStatus: null,
                  stageAgeMin: null,
                  stageAgeMax: null,
                  teachers: [
                    {
                      id: staffUiUserId,
                      name: 'معلمة اختبار الموظفين',
                      assignmentConfigured: true,
                    },
                  ],
                  teacherBindingIds: [staffUiUserId, futureTeacherId],
                },
              ],
              nextCursor: null,
            },
          }),
    write: (route) => route.fulfill({ json: {} }),
  })
  await page.goto('/app/classes')
  await page.getByRole('button', { name: 'تعديل', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(
    dialog.getByRole('checkbox', { name: 'معلمة اختبار الموظفين', exact: true }),
  ).toBeDisabled()
  await expect(dialog.getByRole('link', { name: 'إدارة أماكن العمل', exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: 'حفظ', exact: true }).click()
  await expect.poll(() => audit.writes.length).toBe(1)
  expect(audit.writes[0]?.postDataJSON().teacherIds).toEqual([staffUiUserId, futureTeacherId])
})

test('configured staff can change to a class-scoped role without editing legacy class bindings', async ({
  page,
}) => {
  const customRoleId = '00000000-0000-4000-8000-00000000fb06'
  const audit = await fixtureStaffAssignments(page, {
    user: { assignmentConfigured: true, classIds: [] },
    roles: (route) =>
      route.fulfill({
        json: {
          items: [
            {
              id: customRoleId,
              name: 'دور الفصول للاختبار',
              description: null,
              permissions: ['classes', 'classes.read'],
              scopeMode: 'classes',
              requireMfa: false,
              status: 'active',
              revision: '1',
              memberCount: 0,
            },
          ],
          nextCursor: null,
        },
      }),
    write: (route) => route.fulfill({ json: {} }),
  })
  await page.goto(`/app/users/${staffUiUserId}`)
  await page.getByRole('button', { name: 'تعديل الموظف', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('الدور', { exact: true }).selectOption('custom_staff')
  await dialog.getByLabel('الدور المخصص', { exact: true }).selectOption(customRoleId)
  await expect(dialog.getByRole('link', { name: 'فتح أماكن العمل', exact: true })).toBeVisible()
  for (const checkbox of await dialog.getByRole('checkbox').all())
    await expect(checkbox).toBeDisabled()
  await dialog.getByRole('button', { name: 'حفظ', exact: true }).click()
  await expect.poll(() => audit.writes.length).toBe(1)
  expect(audit.writes[0]?.postDataJSON()).toEqual({ role: 'custom_staff', customRoleId })
})
