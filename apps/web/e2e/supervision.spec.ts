import { test, expect } from './fixtures'
import { accounts, enterPassword, totp, signIn } from './helpers'
import {
  CSRF_HEADER,
  CSRF_VALUE,
  supervisionEntryInput,
  type SupervisionDetail,
  type SupervisionEntry,
} from '@fk/shared'

test('supervision responsibilities stay simple while dates, other branches, conflicts and employee privacy remain protected', async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(240000)
  page.on('dialog', (dialog) => void dialog.accept())
  await enterPassword(page, accounts.admin)
  await expect(page.getByRole('heading', { name: 'تفعيل التحقق بخطوتين' })).toBeVisible()
  const secret = (await page.locator('details code').textContent())!.trim()
  await page.getByLabel('الرمز من التطبيق').fill(totp(secret))
  const logged = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/auth/mfa/setup/confirm' && r.ok(),
  )
  await page.getByRole('button', { name: 'تفعيل', exact: true }).click()
  const session = (await (await logged).json()) as { accessToken: string; user: { id: string } }
  await page.getByLabel('حفظت الرموز في مكان آمن').check()
  await page.getByRole('button', { name: 'متابعة', exact: true }).click()
  await expect(page).toHaveURL(/\/app$/)
  const headers = { Authorization: `Bearer ${session.accessToken}`, [CSRF_HEADER]: CSRF_VALUE }
  const suffix = Date.now().toString(36),
    email = `supervision-${suffix}@example.test`,
    temporary = 'river stone cloud lantern 71',
    chosen = 'sunset garden copper forest 82'
  const roleData = {
    name: `مشرف محدود ${suffix}`,
    permissions: [
      'dashboard',
      'supervision',
      'supervision.read',
      'students',
      'students.read',
      'students.evaluations.save',
    ],
    scopeMode: 'branches',
    requireMfa: false,
    status: 'active',
  }
  const roleResponse = await page.request.post('/api/roles', { headers, data: roleData })
  expect(roleResponse.status()).toBe(201)
  const role = (await roleResponse.json()) as { id: string; revision: string }
  const classes = (await (await page.request.get('/api/classes', { headers })).json()) as {
    items: { id: string; name: string; branchId: string }[]
  }
  const classroom = classes.items[0]!,
    otherBranchClass = classes.items.find((c) => c.branchId !== classroom.branchId)!,
    futureClass =
      classes.items.find((c) => c.branchId === classroom.branchId && c.id !== classroom.id) ??
      classroom
  expect(otherBranchClass).toBeTruthy()
  const users = (await (await page.request.get('/api/users', { headers })).json()) as {
    items: { id: string; name: string; role: string }[]
  }
  const teacher = users.items.find((u) => u.role === 'teacher')!
  const created = await page.request.post('/api/users', {
    headers,
    data: {
      name: `مشرف ${suffix}`,
      email,
      role: 'custom_staff',
      customRoleId: role.id,
      branchIds: [classroom.branchId, otherBranchClass.branchId],
      temporaryPassword: temporary,
    },
  })
  expect(created.status()).toBe(201)
  const staff = (await created.json()) as { id: string }
  const base = `/api/users/${staff.id}/supervision`
  const read = async (): Promise<SupervisionDetail> => {
    const response = await page.request.get(base, { headers })
    expect(response.status()).toBe(200)
    return response.json()
  }
  const write = async (detail: SupervisionDetail, entries: SupervisionEntry[], reason: string) => {
    const response = await page.request.put(base, {
      headers,
      data: {
        expectedRevision: detail.revision,
        expectedRole: {
          role: detail.user.role,
          customRoleId: detail.user.customRoleId,
          scopeMode: detail.user.scopeMode,
        },
        reason,
        entries,
      },
    })
    expect(response.status()).toBe(200)
    return (await response.json()) as SupervisionDetail
  }
  const initial = await read()
  const day = (offset: number) =>
    new Date(Date.parse(`${initial.today}T12:00:00Z`) + offset * 86400000)
      .toISOString()
      .slice(0, 10)
  const cards = () =>
    page.getByRole('region', { name: /^(حالية|تبدأ لاحقًا|منتهية)$/ }).getByRole('article')
  const currentCard = () => cards().filter({ hasText: classroom.name })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/app/supervision?userId=${staff.id}`)
  await expect(
    page.getByRole('heading', { name: 'المشرفون ومسؤولياتهم', exact: true }),
  ).toBeVisible()
  await page.getByRole('combobox', { name: 'الفرع', exact: true }).selectOption(classroom.branchId)
  await page.getByRole('button', { name: 'تحديد مسؤولية إشراف', exact: true }).click()
  const adding = page.getByRole('dialog', { name: 'تحديد مسؤولية إشراف', exact: true })
  await adding.getByLabel('هتتابع إيه؟', { exact: true }).selectOption('nursery')
  await adding.getByLabel(/^الفرع/).selectOption(classroom.branchId)
  await adding.getByLabel(/^الفصل/).selectOption(classroom.id)
  await expect(adding.getByLabel(/^تبدأ من/)).toHaveValue(initial.today)
  await adding.getByText('تفاصيل إضافية', { exact: true }).click()
  await adding.getByLabel('المعلم', { exact: true }).selectOption(teacher.id)
  await adding.getByLabel(/^سبب التغيير/).fill('تعيين مشرف محدد النطاق')
  await expect(adding).toContainText(classroom.name)
  await adding.getByRole('button', { name: 'حفظ المسؤولية', exact: true }).click()
  await expect(adding).toHaveCount(0)
  const original = await read()
  expect(original.scheduledEntries).toHaveLength(1)
  const firstEntry = supervisionEntryInput(original.current!.entries[0]!)
  const futureEntry: SupervisionEntry = {
    ...firstEntry,
    classId: futureClass.id,
    teacherId: null,
    validFrom: day(1),
    validUntil: null,
  }
  const endedEntry: SupervisionEntry = {
    ...firstEntry,
    teacherId: null,
    validFrom: day(-10),
    validUntil: day(-1),
  }
  const configured = await write(
    original,
    [firstEntry, futureEntry, endedEntry],
    'مسؤولية مستقبلية وأخرى انتهت',
  )
  await page.reload()
  await expect(currentCard()).toHaveCount(1)
  await page.setViewportSize({ width: 320, height: 740 })
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
  await page.screenshot({
    path: testInfo.outputPath('supervision-responsibilities-current-320.png'),
    fullPage: true,
  })
  await page.getByRole('button', { name: /^تبدأ لاحقًا/ }).click()
  await expect(cards()).toHaveCount(1)
  await expect(cards()).toContainText(futureClass.name)
  await expect(
    cards().getByRole('button', { name: 'إلغاء المسؤولية القادمة', exact: true }),
  ).toBeVisible()
  await page.getByRole('button', { name: /^منتهية/ }).click()
  await expect(cards()).toHaveCount(1)
  await expect(cards().getByRole('button', { name: 'إيقاف المسؤولية', exact: true })).toHaveCount(0)
  await page.getByText('التغييرات السابقة', { exact: true }).click()
  await expect(page.getByText('تعيين مشرف محدد النطاق', { exact: true })).toHaveCount(1)
  await page.screenshot({
    path: testInfo.outputPath('supervision-responsibilities-history-320.png'),
    fullPage: true,
  })

  // A permission warning is an explanation and direct settings link, not a grant.
  const permissionWrites: string[] = []
  const recordPermissionWrite = (request: { url(): string; method(): string }) => {
    const path = new URL(request.url()).pathname
    if (
      request.method() !== 'GET' &&
      (path.startsWith('/api/roles') || path.startsWith('/api/users/'))
    )
      permissionWrites.push(path)
  }
  page.on('request', recordPermissionWrite)
  await page.goto(`/app/supervision?userId=${teacher.id}`)
  await expect(page.locator(`a[href='/app/users/${teacher.id}#user-permissions']`)).toBeVisible()
  const teacherDetail = (await (
    await page.request.get(`/api/users/${teacher.id}/supervision`, { headers })
  ).json()) as SupervisionDetail
  expect(teacherDetail.hasReadPermission).toBe(false)
  expect(permissionWrites).toEqual([])
  page.off('request', recordPermissionWrite)
  await page.goto(`/app/supervision?userId=${staff.id}`)

  const context = await browser.newContext({
    baseURL: 'http://localhost:3300',
    viewport: { width: 390, height: 844 },
  })
  try {
    const employee = await context.newPage()
    await employee.goto('/login')
    await employee.getByLabel('البريد الإلكتروني أو رقم الهاتف').fill(email)
    await employee.locator('input[autocomplete="current-password"]').fill(temporary)
    await employee.getByRole('button', { name: 'دخول', exact: true }).click()
    await expect(employee).toHaveURL(/\/change-password$/)
    await employee.getByLabel(/^كلمة المرور الحالية/).fill(temporary)
    await employee.getByLabel(/^كلمة المرور الجديدة/).fill(chosen)
    await employee.getByLabel(/^تأكيد كلمة المرور الجديدة/).fill(chosen)
    await employee.getByRole('button', { name: 'تغيير كلمة المرور', exact: true }).click()
    await expect(employee).toHaveURL(/\/app$/)
    const privateCalls: string[] = []
    employee.on('request', (request) => {
      const path = new URL(request.url()).pathname
      if (
        path.startsWith('/api/users') ||
        path.startsWith('/api/teachers') ||
        path.startsWith('/api/students')
      )
        privateCalls.push(path)
    })
    const personal = employee.waitForResponse(
      (r) => new URL(r.url()).pathname === '/api/supervision/mine' && r.ok(),
    )
    await employee.goto(`/app/supervision?userId=${session.user.id}`)
    const ownResponse = await personal,
      own = (await ownResponse.json()) as SupervisionDetail
    expect(own.user.id).toBe(staff.id)
    expect(own.current!.entries).toHaveLength(3)
    await expect(
      employee.getByRole('button', { name: 'تحديد مسؤولية إشراف', exact: true }),
    ).toHaveCount(0)
    await expect(
      employee.getByRole('region', { name: /^(حالية|تبدأ لاحقًا|منتهية)$/ }).getByRole('article'),
    ).toHaveCount(1)
    expect(privateCalls).toEqual([])
    const ownHeaders = { Authorization: ownResponse.request().headers()['authorization']! }
    expect(
      (await employee.request.get(`/api/users/${teacher.id}`, { headers: ownHeaders })).status(),
    ).toBe(403)

    // Only the edited responsibility changes after a real concurrent save.
    await currentCard().getByRole('button', { name: 'تعديل المسؤولية', exact: true }).click()
    const editing = page.getByRole('dialog', { name: 'تعديل المسؤولية', exact: true })
    await editing.getByText('تفاصيل إضافية', { exact: true }).click()
    await editing.getByLabel('تنتهي في', { exact: true }).fill(day(1))
    await editing.getByLabel(/^سبب التغيير/).fill('تعديل فترة مسؤولية واحدة دون باقي الفروع')
    const remoteEntry: SupervisionEntry = {
      ...firstEntry,
      branchId: otherBranchClass.branchId,
      classId: otherBranchClass.id,
      teacherId: null,
    }
    const remote = await write(
      configured,
      [...configured.current!.entries.map(supervisionEntryInput), remoteEntry],
      'إضافة مسؤولية في فرع آخر من محرر ثانٍ',
    )
    await editing.getByRole('button', { name: 'حفظ المسؤولية', exact: true }).click()
    await editing
      .getByRole('button', { name: 'تحديث البيانات مع الاحتفاظ بالمسودة', exact: true })
      .click()
    await expect(editing.getByLabel('تنتهي في', { exact: true })).toHaveValue(day(1))
    await expect(editing.getByRole('button', { name: 'حفظ المسؤولية', exact: true })).toBeEnabled()
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1)
    await editing.screenshot({
      path: testInfo.outputPath('supervision-responsibility-form-320.png'),
    })
    await editing.getByRole('button', { name: 'حفظ المسؤولية', exact: true }).click()
    await expect(editing).toHaveCount(0)
    const after = await read()
    expect(BigInt(after.revision)).toBe(BigInt(remote.revision) + 1n)
    expect(after.current!.entries).toHaveLength(4)
    expect(
      after.current!.entries.find((e) => e.branchId === otherBranchClass.branchId),
    ).toMatchObject(remoteEntry)
    expect(
      after.current!.entries.find((e) => e.classId === classroom.id && e.teacherId === teacher.id)
        ?.validUntil,
    ).toBe(day(1))
    expect(after.history.find((v) => v.revision === original.revision)).toEqual(original.current)
    await expect(cards()).toHaveCount(1)

    // A changed target cannot be silently replaced by a stale local draft.
    await currentCard().getByRole('button', { name: 'تعديل المسؤولية', exact: true }).click()
    const changed = page.getByRole('dialog', { name: 'تعديل المسؤولية', exact: true })
    await changed.getByText('تفاصيل إضافية', { exact: true }).click()
    await changed.getByLabel('تنتهي في', { exact: true }).fill(day(2))
    const remotelyChanged = after
      .current!.entries.map(supervisionEntryInput)
      .map((entry) =>
        entry.classId === classroom.id && entry.teacherId === teacher.id
          ? { ...entry, validUntil: day(3) }
          : entry,
      )
    const changedSnapshot = await write(after, remotelyChanged, 'تغيير نفس المسؤولية في جلسة أخرى')
    await changed.getByRole('button', { name: 'حفظ المسؤولية', exact: true }).click()
    await changed
      .getByRole('button', { name: 'تحديث البيانات مع الاحتفاظ بالمسودة', exact: true })
      .click()
    await expect(changed.getByRole('button', { name: 'حفظ المسؤولية', exact: true })).toBeDisabled()
    await expect(changed.getByLabel('تنتهي في', { exact: true })).toHaveValue(day(2))
    expect((await read()).revision).toBe(changedSnapshot.revision)
    await page.reload()

    // The branch filter never turns saving one card into deleting hidden cards.
    await currentCard().getByRole('button', { name: 'إيقاف المسؤولية', exact: true }).click()
    const stopping = page.getByRole('dialog', { name: 'إيقاف المسؤولية', exact: true })
    await stopping.getByRole('button', { name: 'تأكيد الإيقاف', exact: true }).click()
    await expect(stopping).toHaveCount(0)
    const stopped = await read()
    expect(stopped.current!.entries).toHaveLength(3)
    expect(
      stopped.current!.entries.find((e) => e.branchId === otherBranchClass.branchId),
    ).toMatchObject(remoteEntry)
    expect(
      stopped.current!.entries.some(
        (e) => e.classId === classroom.id && e.teacherId === teacher.id,
      ),
    ).toBe(false)
    await page.getByRole('button', { name: /^تبدأ لاحقًا/ }).click()
    await cards().getByRole('button', { name: 'إلغاء المسؤولية القادمة', exact: true }).click()
    const cancelling = page.getByRole('dialog', { name: 'إلغاء المسؤولية القادمة', exact: true })
    await cancelling.getByRole('button', { name: 'تأكيد الإلغاء', exact: true }).click()
    await expect(cancelling).toHaveCount(0)
    const cancelled = await read()
    expect(cancelled.current!.entries).toHaveLength(2)
    expect(
      cancelled.current!.entries.find((e) => e.branchId === otherBranchClass.branchId),
    ).toMatchObject(remoteEntry)
    expect(cancelled.current!.entries.some((e) => e.validFrom === day(1))).toBe(false)
    expect(cancelled.history.find((v) => v.revision === original.revision)).toEqual(
      original.current,
    )
    await page.getByRole('button', { name: /^منتهية/ }).click()
    await cards().getByRole('button', { name: 'أرشفة المسؤولية', exact: true }).click()
    const archiving = page.getByRole('dialog', { name: 'أرشفة المسؤولية المنتهية', exact: true })
    await archiving.getByRole('button', { name: 'تأكيد الأرشفة', exact: true }).click()
    await expect(archiving).toHaveCount(0)
    const archived = await read()
    expect(archived.current!.entries).toHaveLength(1)
    expect(archived.current!.entries[0]).toMatchObject(remoteEntry)
    expect(archived.history.find((v) => v.revision === original.revision)).toEqual(original.current)

    const children = await page.request.get(
      `/api/students?branchId=${classroom.branchId}&status=active`,
      { headers },
    )
    expect(children.status()).toBe(200)
    const child = ((await children.json()) as { items: { id: string }[] }).items[0]!
    await employee.goto(`/app/students/${child.id}`)
    await expect(employee.getByRole('tab', { name: 'التقييمات', exact: true })).toBeVisible()
    await expect(employee.getByRole('tabpanel').getByRole('button', { name: 'تعديل' })).toHaveCount(
      0,
    )
    await employee.getByRole('tab', { name: 'التقييمات', exact: true }).click()
    await employee.getByRole('button', { name: 'تقييم هذا الشهر', exact: true }).click()
    const assessment = employee.getByRole('dialog', { name: /^تقييم / })
    await assessment.getByLabel('ملاحظة عامة').fill('مسودة تقييم من المشرف التعليمي')
    await assessment
      .getByRole('radiogroup')
      .first()
      .getByRole('radio', { name: 'الدرجة 4 من 5' })
      .click()
    const draftResponse = employee.waitForResponse(
      (r) =>
        new URL(r.url()).pathname.startsWith(`/api/evaluations/students/${child.id}/months/`) &&
        r.request().method() === 'PUT',
      { timeout: 20_000 },
    )
    await assessment.getByRole('button', { name: 'حفظ المسودة', exact: true }).click()
    const draft = await draftResponse
    expect(draft.status()).toBe(200)
    expect((await draft.json()).criteria).toEqual(
      expect.arrayContaining([expect.objectContaining({ score: 4 })]),
    )
    await expect(
      employee.getByText('مسودة تقييم من المشرف التعليمي', { exact: true }),
    ).toBeVisible()
    await expect(employee.getByRole('button', { name: 'مراجعة ونشر التقرير' })).toHaveCount(0)

    await page.goto(`/app/students/${child.id}`)
    await page.getByRole('tab', { name: 'التقييمات', exact: true }).click()
    await page.getByRole('button', { name: 'مراجعة ونشر التقرير', exact: true }).click()
    const publish = page.getByRole('dialog', { name: 'مراجعة تقرير التقييم' })
    await publish.getByRole('button', { name: 'نشر التقرير وإرسال التنبيه', exact: true }).click()
    await expect(publish).not.toBeVisible()
    for (const monthlyFeeMinor of [100000, 125000]) {
      const fees = await page.request.put(`/api/students/${child.id}/enrollment`, {
        headers,
        data: { consent: true, monthlyFeeMinor },
      })
      expect(fees.status()).toBe(200)
    }
    const route = await page.request.post('/api/transport/routes', {
      headers,
      data: { branchId: classroom.branchId, name: `خط تدقيق ${suffix}` },
    })
    expect(route.status()).toBe(201)
    const assignment = await page.request.patch(
      `/api/transport/routes/${(await route.json()).id}`,
      {
        headers,
        data: { pickupStaffUserId: staff.id },
      },
    )
    expect(assignment.status()).toBe(200)
    expect((await employee.request.get('/api/audit', { headers: ownHeaders })).status()).toBe(403)

    await page.goto('/app/audit')
    const auditFilter = page.getByLabel('النوع', { exact: true })
    await auditFilter.selectOption('evaluation')
    const drafted = page.getByRole('listitem').filter({ hasText: 'حفظ مسودة تقييم' }).first()
    await expect(drafted).toContainText(`مشرف ${suffix}`)
    await expect(drafted.locator('time')).toHaveAttribute('datetime', /T/)
    await expect(drafted).toContainText('عدد البنود المحفوظة')
    const published = page.getByRole('listitem').filter({ hasText: 'نشر تقرير تقييم' }).first()
    await expect(published).toContainText('منشور للأسرة')
    await auditFilter.selectOption('student')
    const feeEvent = page.getByRole('listitem').filter({ hasText: 'تعديل بيانات التسجيل' }).first()
    await expect(feeEvent).toContainText('1,000 ج.م ← 1,250 ج.م')
    await auditFilter.selectOption('route')
    await expect(
      page.getByRole('listitem').filter({ hasText: 'تعديل خط حافلة' }).first(),
    ).toContainText(`بدون تكليف ← مشرف ${suffix}`)

    await employee.goto('/app/supervision')
    await expect(
      employee.getByRole('region', { name: /^(حالية|تبدأ لاحقًا|منتهية)$/ }).getByRole('article'),
    ).toHaveCount(1)
    const removed = await page.request.patch(`/api/roles/${role.id}`, {
      headers,
      data: {
        ...roleData,
        description: null,
        permissions: ['dashboard'],
        expectedRevision: role.revision,
      },
    })
    expect(removed.status()).toBe(200)
    expect(
      (await employee.request.get('/api/supervision/mine', { headers: ownHeaders })).status(),
    ).toBe(403)
    await employee.reload()
    await expect(
      employee.getByRole('alert').filter({ hasText: 'ليست لديك صلاحية عرض تكليفات الإشراف' }),
    ).toBeVisible()
  } finally {
    await context.close()
  }
})

test('an ungranted teacher does not request supervision or the staff directory', async ({
  page,
}) => {
  await signIn(page, accounts.teacher, /\/app$/)
  const calls: string[] = []
  page.on('request', (r) => {
    if (['/api/supervision/mine', '/api/users'].includes(new URL(r.url()).pathname))
      calls.push(r.url())
  })
  await page.goto('/app/supervision')
  await expect(
    page.getByRole('alert').filter({ hasText: 'ليست لديك صلاحية عرض تكليفات الإشراف' }),
  ).toBeVisible()
  expect(calls).toEqual([])
})
