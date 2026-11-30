import { test, expect } from './fixtures'
import { accounts, enterPassword, totp } from './helpers'
import { customRoleJourney } from './custom-role-cases'
import {
  CSRF_HEADER,
  CSRF_VALUE,
  ROLE_DEFAULT_PERMISSIONS,
  ROLE_LABELS,
  type StaffNurseryAssignmentEntry,
  type StaffNurseryAssignmentsDetail,
} from '@fk/shared'

test('role details are read only and one work place changes without losing other branches or history', async ({
  page,
}, testInfo) => {
  test.setTimeout(300000)
  page.on('dialog', (dialog) => void dialog.accept())
  await enterPassword(page, accounts.admin)
  await expect(page.getByRole('heading', { name: 'تفعيل التحقق بخطوتين' })).toBeVisible()
  const secret = (await page.locator('details code').textContent())!.trim()
  await page.getByLabel('الرمز من التطبيق').fill(totp(secret))
  const logged = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/auth/mfa/setup/confirm' && r.ok(),
  )
  await page.getByRole('button', { name: 'تفعيل', exact: true }).click()
  const session = (await (await logged).json()) as { accessToken: string }
  await page.getByLabel('حفظت الرموز في مكان آمن').check()
  await page.getByRole('button', { name: 'متابعة', exact: true }).click()
  await expect(page).toHaveURL(/\/app$/)
  const headers = { Authorization: `Bearer ${session.accessToken}`, [CSRF_HEADER]: CSRF_VALUE }
  // The visible page filter uses the real, authorized branch catalog and the shared top-bar scope.
  const classesBefore = (await (await page.request.get('/api/classes', { headers })).json())
    .items as { name: string; branchId: string }[]
  const allowedBranches = (await (await page.request.get('/api/branches', { headers })).json())
    .items as { id: string; name: string; status: string }[]
  const classBranch = classesBefore[0]!.branchId
  await page.goto('/app/classes')
  const classBranchFilter = page.getByLabel('فرع الفصول', { exact: true })
  await expect(classBranchFilter.getByRole('option')).toHaveCount(
    allowedBranches.filter((branch) => branch.status === 'active').length + 1,
  )
  const scopedClasses = page.waitForResponse((response) => {
    const url = new URL(response.url())
    return (
      url.pathname === '/api/classes' &&
      url.searchParams.get('branchId') === classBranch &&
      response.ok()
    )
  })
  await classBranchFilter.selectOption(classBranch)
  await scopedClasses
  await expect(page.getByRole('banner').getByRole('combobox')).toHaveValue(classBranch)
  await expect
    .poll(async () =>
      page
        .getByRole('article')
        .getByRole('heading', { level: 2 })
        .evaluateAll((headings) => headings.map((heading) => heading.textContent!.trim()).sort()),
    )
    .toEqual(
      classesBefore
        .filter((row) => row.branchId === classBranch)
        .map((row) => row.name)
        .sort(),
    )
  await classBranchFilter.selectOption('')
  await expect(page.getByRole('banner').getByRole('combobox')).toHaveValue('')
  const viewedWrites: string[] = []
  const auditView = (request: { method(): string; url(): string }) => {
    if (request.method() !== 'GET' && new URL(request.url()).pathname.startsWith('/api/roles'))
      viewedWrites.push(request.url())
  }
  page.on('request', auditView)
  await page.goto('/app/roles')
  for (const role of [
    'super_admin',
    'branch_manager',
    'teacher',
    'accountant',
    'parent',
  ] as const) {
    await page
      .getByRole('button', { name: `عرض صلاحيات ${ROLE_LABELS[role].ar}`, exact: true })
      .click()
    const details = page.getByRole('dialog', {
      name: `صلاحيات دور: ${ROLE_LABELS[role].ar}`,
      exact: true,
    })
    await expect(details).toBeVisible()
    const shown = await details
      .locator('[data-permission]')
      .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-permission')).sort())
    expect(shown).toEqual([...ROLE_DEFAULT_PERMISSIONS[role]].sort())
    await expect(details.getByRole('checkbox')).toHaveCount(0)
    if (role === 'parent') await expect(details).toContainText('بوابة الأسرة')
    if (role === 'accountant') {
      await page.setViewportSize({ width: 320, height: 740 })
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(1)
      await details.screenshot({ path: testInfo.outputPath('role-permissions-320.png') })
    }
    await details.getByRole('button', { name: 'إغلاق العرض', exact: true }).click()
  }
  expect(viewedWrites).toEqual([])
  page.off('request', auditView)
  await page.setViewportSize({ width: 1280, height: 900 })
  // Existing creation, cloning, assignment and reviewed edit still use the real API.
  await customRoleJourney(page)
  const roleList = (await (await page.request.get('/api/roles?limit=100', { headers })).json()) as {
    items: {
      id: string
      name: string
      description: string | null
      permissions: string[]
      scopeMode: string
      requireMfa: boolean
      status: string
      revision: string
    }[]
  }
  const custom = roleList.items.find(
    (r) => r.description === 'التحصيل وإيصالاته، دون الوصول لملف الطفل',
  )!
  expect(custom).toBeTruthy()
  await page.goto('/app/roles')
  const changed = await page.request.patch(`/api/roles/${custom.id}`, {
    headers,
    data: {
      name: custom.name,
      description: custom.description,
      permissions: custom.permissions.filter((p) => p !== 'finance.receipts'),
      scopeMode: custom.scopeMode,
      requireMfa: custom.requireMfa,
      status: custom.status,
      expectedRevision: custom.revision,
    },
  })
  expect(changed.status()).toBe(200)
  const fresh = (await changed.json()) as { permissions: string[] }
  const freshRead = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === `/api/roles/${custom.id}` &&
      r.request().method() === 'GET' &&
      r.ok(),
  )
  await page.getByRole('button', { name: `عرض صلاحيات ${custom.name}`, exact: true }).click()
  await freshRead
  const customDetails = page.getByRole('dialog', {
    name: `صلاحيات دور: ${custom.name}`,
    exact: true,
  })
  await expect(customDetails.locator('[data-permission]')).toHaveCount(fresh.permissions.length)
  expect(
    await customDetails
      .locator('[data-permission]')
      .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-permission')).sort()),
  ).toEqual([...fresh.permissions].sort())
  await customDetails.getByLabel('الصلاحيات المعروضة', { exact: true }).selectOption('missing')
  await expect(customDetails.locator('[data-permission="finance.receipts"]')).toContainText(
    'غير مضافة',
  )
  await customDetails.getByRole('button', { name: 'إغلاق العرض', exact: true }).click()

  const classrooms = (await (await page.request.get('/api/classes', { headers })).json()).items as {
    id: string
    name: string
    branchId: string
  }[]
  const firstClass = classrooms[0]!
  const otherClass = classrooms.find((c) => c.branchId !== firstClass.branchId)!
  expect(otherClass).toBeTruthy()
  const staffHttp = await page.request.post('/api/users', {
    headers,
    data: {
      name: `أماكن عمل معلم ${Date.now()}`,
      email: `work-places-${Date.now()}@example.test`,
      role: 'teacher',
      branchIds: [firstClass.branchId, otherClass.branchId],
      classIds: [],
      temporaryPassword: 'river stone blue garden 71',
    },
  })
  expect(staffHttp.status()).toBe(201)
  const staff = (await staffHttp.json()) as { id: string }
  const endpoint = `/api/users/${staff.id}/assignments`
  const read = async (): Promise<StaffNurseryAssignmentsDetail> => {
    const r = await page.request.get(endpoint, { headers })
    expect(r.status()).toBe(200)
    return r.json()
  }
  const write = async (
    before: StaffNurseryAssignmentsDetail,
    entries: StaffNurseryAssignmentEntry[],
    reason: string,
  ) => {
    const r = await page.request.put(endpoint, {
      headers,
      data: { expectedRevision: before.revision, reason, entries },
    })
    expect(r.status()).toBe(200)
    return (await r.json()) as StaffNurseryAssignmentsDetail
  }
  const legacy = await read()
  expect(legacy.mode).toBe('legacy')
  expect(legacy.legacyEntries).toHaveLength(2)
  await page.goto(`/app/users/${staff.id}`)
  await page.getByRole('button', { name: 'إدارة أماكن العمل', exact: true }).click()
  const places = page.getByRole('dialog', {
    name: 'الفروع والفصول المسموح للموظف بالعمل عليها',
    exact: true,
  })
  await places.getByRole('button', { name: 'تحديد فترات أماكن العمل', exact: true }).click()
  const setup = page.getByRole('dialog', { name: 'تحديد فترات أماكن العمل', exact: true })
  const startFields = setup.getByLabel(/^يبدأ المكان \d+ من/)
  await expect(startFields).toHaveCount(2)
  for (const input of await startFields.all()) {
    await expect(input).toHaveValue('')
    await input.fill(legacy.today)
  }
  await setup
    .getByRole('checkbox', {
      name: 'راجعت أماكن العمل والتواريخ وأوافق على اعتماد هذه القائمة بدل التعيينات السابقة',
      exact: true,
    })
    .check()
  await setup.getByRole('button', { name: 'اعتماد أماكن العمل', exact: true }).click()
  await expect(setup).toHaveCount(0)
  const configured = await read()
  expect(configured.current!.entries).toHaveLength(2)
  expect(configured.effectiveBindings.branchIds).toHaveLength(2)
  expect(configured.effectiveBindings.classIds).toEqual([])
  await places.getByRole('button', { name: 'إضافة مكان عمل', exact: true }).click()
  const adding = page.getByRole('dialog', { name: 'إضافة مكان عمل', exact: true })
  await adding.getByLabel(/^الفرع/).selectOption(firstClass.branchId)
  await adding.getByLabel(/^الفصل أو الفرع/).selectOption(firstClass.id)
  await expect(adding.getByLabel(/^يبدأ من/)).toHaveValue(configured.today)
  await adding.getByRole('button', { name: 'حفظ مكان العمل', exact: true }).click()
  await expect(adding).toHaveCount(0)
  const withClass = await read()
  expect(withClass.current!.entries).toHaveLength(3)
  expect(withClass.effectiveBindings.classIds).toEqual([firstClass.id])
  const original = withClass.current!.entries.find((e) => e.classId === firstClass.id)!
  const day = (offset: number) =>
    new Date(Date.parse(`${withClass.today}T12:00:00Z`) + offset * 86400000)
      .toISOString()
      .slice(0, 10)
  const firstBranchName = allowedBranches.find((branch) => branch.id === firstClass.branchId)!.name
  const classCard = () =>
    places.getByRole('article', {
      name: `مكان العمل ${firstBranchName} / ${firstClass.name}`,
      exact: true,
    })
  await page.setViewportSize({ width: 320, height: 740 })
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
  await places.screenshot({ path: testInfo.outputPath('employee-work-places-320.png') })
  await classCard().getByRole('button', { name: 'تعديل المكان', exact: true }).click()
  const editing = page.getByRole('dialog', { name: 'تعديل مكان العمل', exact: true })
  await editing.getByText('تاريخ نهاية اختياري', { exact: true }).click()
  await editing.getByLabel('ينتهي في', { exact: true }).fill(day(2))
  const remoteEntry = {
    branchId: otherClass.branchId,
    classId: otherClass.id,
    validFrom: withClass.today,
    validUntil: null,
  }
  const remote = await write(
    withClass,
    [...withClass.current!.entries, remoteEntry],
    'إضافة فصل آخر بالتزامن',
  )
  await editing.getByRole('button', { name: 'حفظ مكان العمل', exact: true }).click()
  await editing
    .getByRole('button', { name: 'تحديث البيانات مع الاحتفاظ بالمسودة', exact: true })
    .click()
  await expect(editing.getByLabel('ينتهي في', { exact: true })).toHaveValue(day(2))
  await editing.screenshot({ path: testInfo.outputPath('employee-work-place-form-320.png') })
  await editing.getByRole('button', { name: 'حفظ مكان العمل', exact: true }).click()
  await expect(editing).toHaveCount(0)
  const after = await read()
  expect(BigInt(after.revision)).toBe(BigInt(remote.revision) + 1n)
  expect(after.current!.entries).toHaveLength(4)
  expect(after.current!.entries).toContainEqual(remoteEntry)
  expect(after.history.find((v) => v.revision === configured.revision)).toEqual(configured.current)
  await classCard().getByRole('button', { name: 'تعديل المكان', exact: true }).click()
  const stale = page.getByRole('dialog', { name: 'تعديل مكان العمل', exact: true })
  await stale.getByText('تاريخ نهاية اختياري', { exact: true }).click()
  await stale.getByLabel('ينتهي في', { exact: true }).fill(day(3))
  const changedTarget = await write(
    after,
    after.current!.entries.map((e) =>
      e.classId === original.classId ? { ...e, validUntil: day(4) } : e,
    ),
    'تغيير نفس المكان من جلسة أخرى',
  )
  await stale.getByRole('button', { name: 'حفظ مكان العمل', exact: true }).click()
  await stale
    .getByRole('button', { name: 'تحديث البيانات مع الاحتفاظ بالمسودة', exact: true })
    .click()
  await expect(stale.getByRole('button', { name: 'حفظ مكان العمل', exact: true })).toBeDisabled()
  expect((await read()).revision).toBe(changedTarget.revision)
  await page.reload()
  await page.getByRole('button', { name: 'إدارة أماكن العمل', exact: true }).click()
  await classCard().getByRole('button', { name: 'إيقاف المكان', exact: true }).click()
  const stopping = page.getByRole('dialog', { name: 'إيقاف مكان العمل', exact: true })
  await stopping.getByRole('button', { name: 'تأكيد الإيقاف', exact: true }).click()
  await expect(stopping).toHaveCount(0)
  const stopped = await read()
  expect(stopped.current!.entries).toHaveLength(3)
  expect(stopped.current!.entries).toContainEqual(remoteEntry)
  expect(stopped.current!.entries.some((e) => e.classId === firstClass.id)).toBe(false)
  await places.getByText('التغييرات السابقة لأماكن العمل', { exact: true }).click()
  for (const version of await places.locator('details details > summary').all())
    await version.click()
  await expect(places).toContainText('إضافة فصل آخر بالتزامن')
})
