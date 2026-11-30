import { CSRF_HEADER, CSRF_VALUE, type LearnerRegistryRecord } from '@fk/shared'
import { expect, test, type Page } from './fixtures'
import { accounts, enterPassword, signIn, totp } from './helpers'

type Session = { accessToken: string }

async function enrollMfa(page: Page): Promise<Session> {
  await expect(page.getByRole('heading', { name: 'تفعيل التحقق بخطوتين' })).toBeVisible()
  const secret = (await page.locator('details code').textContent())!.trim()
  await page.getByLabel('الرمز من التطبيق').fill(totp(secret))
  const response = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/auth/mfa/setup/confirm' && r.ok(),
  )
  await page.getByRole('button', { name: 'تفعيل', exact: true }).click()
  const session = (await (await response).json()) as Session
  await page.getByLabel('حفظت الرموز في مكان آمن').check()
  await page.getByRole('button', { name: 'متابعة', exact: true }).click()
  return session
}

const headersFor = (session: Session) => ({
  Authorization: `Bearer ${session.accessToken}`,
  [CSRF_HEADER]: CSRF_VALUE,
})

async function noOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
}

test('explicit learner grants allow scoped creation and editing while teacher payloads and cross-branch identities stay protected', async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(300000)
  page.on('dialog', (dialog) => void dialog.accept())
  await enterPassword(page, accounts.admin)
  const admin = headersFor(await enrollMfa(page))
  await expect(page).toHaveURL(/\/app$/)
  const branches = (await (await page.request.get('/api/branches', { headers: admin })).json())
    .items as { id: string; name: string }[]
  expect(branches.length).toBeGreaterThan(1)
  const ownBranch = branches[0]!
  const otherBranch = branches.find((branch) => branch.id !== ownBranch.id)!
  const suffix = Date.now().toString(36)
  const roleName = `استقبال متعلمين ${suffix}`

  // The real role editor now exposes the three independent grants.
  await page.goto('/app/roles')
  await page.getByRole('button', { name: 'دور جديد', exact: true }).click()
  const definition = page.getByRole('dialog', { name: 'دور جديد', exact: true })
  await definition.getByRole('textbox', { name: /^اسم الدور/ }).fill(roleName)
  await definition.getByLabel('نطاق البيانات', { exact: true }).selectOption('branches')
  await definition.getByRole('checkbox', { name: 'إضافة متعلم', exact: true }).check()
  await definition
    .getByRole('checkbox', { name: 'تعديل هوية المتعلم ضمن نطاق العمل', exact: true })
    .check()
  await expect(
    definition.getByRole('checkbox', { name: 'عرض المتعلمين ضمن نطاق العمل', exact: true }),
  ).toBeChecked()
  for (const name of [
    'تعديل بيانات الطالب الأساسية',
    'تعديل بيانات التسجيل',
    'تعديل بيانات أولياء الأمور',
  ]) {
    await definition.getByRole('checkbox', { name, exact: true }).check()
  }
  await expect(
    definition.getByRole('checkbox', { name: 'تحديد وتعديل رسوم التسجيل', exact: true }),
  ).not.toBeChecked()
  const savedRole = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/roles' && r.request().method() === 'POST' && r.ok(),
  )
  await definition.getByRole('button', { name: 'إنشاء الدور', exact: true }).click()
  const role = (await (await savedRole).json()) as { id: string }
  await expect(definition).toHaveCount(0)
  const email = `learner-registry-${suffix}@example.test`
  const temporary = 'river stone blue lantern 71'
  const chosen = 'copper garden sunset forest 82'
  const staffResponse = await page.request.post('/api/users', {
    headers: admin,
    data: {
      name: `موظف تسجيل متعلمين ${suffix}`,
      email,
      role: 'custom_staff',
      customRoleId: role.id,
      branchIds: [ownBranch.id],
      temporaryPassword: temporary,
    },
  })
  expect(staffResponse.status()).toBe(201)

  const staffContext = await browser.newContext({
    baseURL: 'http://localhost:3300',
    viewport: { width: 320, height: 740 },
  })
  const teacherContext = await browser.newContext({
    baseURL: 'http://localhost:3300',
    viewport: { width: 320, height: 740 },
  })
  try {
    const staff = await staffContext.newPage()
    await staff.goto('/login')
    await staff.getByLabel('البريد الإلكتروني أو رقم الهاتف').fill(email)
    await staff.locator('input[autocomplete="current-password"]').fill(temporary)
    await staff.getByRole('button', { name: 'دخول', exact: true }).click()
    await enrollMfa(staff)
    await expect(staff).toHaveURL(/\/change-password$/)
    await staff.getByLabel(/^كلمة المرور الحالية/).fill(temporary)
    await staff.getByLabel(/^كلمة المرور الجديدة/).fill(chosen)
    await staff.getByLabel(/^تأكيد كلمة المرور الجديدة/).fill(chosen)
    const passwordChanged = staff.waitForResponse(
      (r) => new URL(r.url()).pathname === '/api/auth/change-password' && r.ok(),
    )
    await staff.getByRole('button', { name: 'تغيير كلمة المرور', exact: true }).click()
    const staffHeaders = headersFor((await (await passwordChanged).json()) as Session)
    await expect(staff).toHaveURL(/\/app$/)
    await staff.goto('/app/learners')
    await expect(staff.getByRole('heading', { name: 'المتعلمون', exact: true })).toBeVisible()
    await staff.getByRole('link', { name: 'إنشاء متعلم خارجي', exact: true }).click()
    const branchChoices = staff.getByRole('combobox', { name: 'فرع إنشاء الملف', exact: true })
    await expect(branchChoices.getByRole('option')).toHaveCount(2)
    await expect(branchChoices).toHaveValue(ownBranch.id)
    const learnerName = `متعلم استقبال مستقل ${suffix}`
    await staff.getByRole('textbox', { name: /^اسم المتعلم/ }).fill(learnerName)
    await staff.getByLabel(/^تاريخ الميلاد/).fill('2019-04-15')
    await staff.getByLabel('العنوان', { exact: true }).fill('عنوان خاص داخل الفرع المسموح')
    await noOverflow(staff)
    await staff.screenshot({
      path: testInfo.outputPath('learner-scoped-create-320.png'),
      fullPage: true,
    })
    const created = staff.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === '/api/learners/scoped' &&
        r.request().method() === 'POST' &&
        r.ok(),
    )
    await staff.getByRole('button', { name: 'إنشاء الهوية', exact: true }).click()
    const learner = (await (await created).json()) as LearnerRegistryRecord
    expect(learner.accessLevel).toBe('identity')
    expect(learner.canEdit).toBe(true)
    await expect(staff).toHaveURL(new RegExp(`/app/learners/${learner.id}$`))
    await staff.getByRole('button', { name: 'تعديل الهوية', exact: true }).click()
    const editedName = `${learnerName} معدل`
    await staff.getByRole('textbox', { name: /^اسم المتعلم/ }).fill(editedName)
    const changed = staff.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/learners/scoped/${learner.id}` &&
        r.request().method() === 'PATCH' &&
        r.ok(),
    )
    await staff.getByRole('button', { name: 'حفظ الهوية', exact: true }).click()
    const edited = (await (await changed).json()) as LearnerRegistryRecord
    await expect(staff.getByRole('heading', { name: editedName, exact: true })).toBeVisible()
    await expect(staff.getByRole('link', { name: 'إدارة روابط الأسرة', exact: true })).toHaveCount(
      0,
    )
    await expect(staff.getByRole('link', { name: 'إدارة طلبات الخدمات', exact: true })).toHaveCount(
      0,
    )

    await staff.goto('/app/students/new')
    const form = staff.locator('main form')
    await form.getByLabel('اسم الطفل').fill(`طفل استقبال ${suffix}`)
    await form.getByLabel('تاريخ الميلاد').fill('2022-03-15')
    await form.getByLabel('الفرع').selectOption(ownBranch.id, { timeout: 10_000 })
    await expect(form.getByLabel('نوع الرسوم')).toHaveCount(0)
    await expect(form.getByLabel('طريقة دفع رسوم الالتحاق')).toHaveCount(0)
    const guardian = form.getByRole('group', { name: 'ولي أمر 1', exact: true })
    await guardian.getByRole('textbox', { name: 'الاسم', exact: true }).fill('ولي أمر الاستقبال')
    await guardian.getByRole('textbox', { name: 'رقم الهاتف' }).fill('01011004219')
    await form
      .getByRole('group', { name: 'ولي أمر 2', exact: true })
      .getByRole('button', { name: 'حذف' })
      .click()
    await form.getByLabel('ولي الأمر اطلع على التعليمات ووافق عليها').check()
    const registration = staff.waitForResponse(
      (r) => new URL(r.url()).pathname === '/api/students' && r.request().method() === 'POST',
      { timeout: 20_000 },
    )
    await form.getByRole('button', { name: 'حفظ التسجيل' }).click()
    const registered = await registration
    expect(registered.status()).toBe(201)
    const child = (await registered.json()) as { id: string }
    const priced = await page.request.put(`/api/students/${child.id}/enrollment`, {
      headers: admin,
      data: { consent: true, feeCycle: 'monthly', monthlyFeeMinor: 125000 },
    })
    expect(priced.status()).toBe(200)
    await staff.goto(`/app/students/${child.id}`)
    await staff.getByRole('tab', { name: 'الرسوم', exact: true }).click()
    await staff.getByRole('tabpanel').getByRole('button', { name: 'تعديل', exact: true }).click()
    const enrollment = staff.getByRole('dialog', { name: 'تعديل بيانات التسجيل' })
    await expect(enrollment.getByLabel('نوع الرسوم')).toHaveCount(0)
    await enrollment.getByLabel('استلم الكتب').check()
    const savedEnrollment = staff.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/students/${child.id}/enrollment` &&
        r.request().method() === 'PUT',
      { timeout: 20_000 },
    )
    await enrollment.getByRole('button', { name: 'حفظ', exact: true }).click()
    const savedRegistration = await savedEnrollment
    expect(savedRegistration.status()).toBe(200)
    expect((await savedRegistration.json()).enrollment).toMatchObject({
      feeCycle: 'monthly',
      monthlyFeeMinor: 125000,
      receivedBooks: true,
    })

    const foreign = await page.request.post('/api/learners', {
      headers: { ...admin, 'Idempotency-Key': crypto.randomUUID() },
      data: {
        name: `متعلم فرع آخر ${suffix}`,
        dob: '2019-05-14',
        registrationBranchId: otherBranch.id,
      },
    })
    expect(foreign.status()).toBe(201)
    const foreignLearner = (await foreign.json()) as { id: string }
    const foreignRead = await staff.request.get(`/api/learners/scoped/${foreignLearner.id}`, {
      headers: staffHeaders,
    })
    expect(foreignRead.status()).toBe(404)

    // A second branch's stored service request makes the global identity shared.
    const serviceResponse = await page.request.post('/api/services', {
      headers: admin,
      data: { name: `خدمة فرع ثان ${suffix}` },
    })
    expect(serviceResponse.status()).toBe(201)
    const service = (await serviceResponse.json()) as { id: string }
    const sharedRequest = await page.request.post(`/api/learners/${learner.id}/service-requests`, {
      headers: admin,
      data: {
        requestKey: crypto.randomUUID(),
        serviceId: service.id,
        branchId: otherBranch.id,
        reason: 'طلب فرع آخر لا يمنح الاستقبال صلاحيات إضافية',
      },
    })
    expect(sharedRequest.status()).toBe(201)
    await staff.goto(`/app/learners/${learner.id}`)
    await expect(
      staff.getByText('هذه الهوية مشتركة بين فروع مختلفة. تعديل بياناتها متاح لمدير النظام فقط.', {
        exact: true,
      }),
    ).toBeVisible()
    await expect(staff.getByRole('button', { name: 'تعديل الهوية', exact: true })).toHaveCount(0)
    await noOverflow(staff)
    await staff.screenshot({
      path: testInfo.outputPath('learner-shared-identity-320.png'),
      fullPage: true,
    })
    const refusedEdit = await staff.request.patch(`/api/learners/scoped/${learner.id}`, {
      headers: staffHeaders,
      data: {
        expectedRevision: 'revision' in edited ? edited.revision : '1',
        name: 'تغيير ممنوع لهوية مشتركة',
      },
    })
    expect(refusedEdit.status()).toBe(403)
    const unchanged = await page.request.get(`/api/learners/${learner.id}`, { headers: admin })
    expect((await unchanged.json()).name).toBe(editedName)

    const users = (await (await page.request.get('/api/users', { headers: admin })).json())
      .items as {
      id: string
      email: string
    }[]
    const teacherUser = users.find((user) => user.email === accounts.teacher)!
    expect(teacherUser).toBeTruthy()
    const grant = await page.request.put(`/api/users/${teacherUser.id}/permissions`, {
      headers: admin,
      data: { permissions: { learners: true, 'learners.read': true } },
    })
    expect(grant.status()).toBe(200)
    const teacher = await teacherContext.newPage()
    const loggedIn = teacher.waitForResponse(
      (r) => new URL(r.url()).pathname === '/api/auth/login' && r.ok(),
    )
    await signIn(teacher, accounts.teacher, /\/app$/)
    const teacherHeaders = headersFor((await (await loggedIn).json()) as Session)
    const listed = teacher.waitForResponse(
      (r) => new URL(r.url()).pathname === '/api/learners/scoped' && r.ok(),
    )
    await teacher.goto('/app/learners')
    const taught = (await (await listed).json()) as { items: LearnerRegistryRecord[] }
    expect(taught.items.length).toBeGreaterThan(0)
    expect(taught.items.every((record) => record.accessLevel === 'basic')).toBe(true)
    await expect(teacher.getByLabel('نوع الملف', { exact: true })).toHaveCount(0)
    await expect(teacher.getByRole('link', { name: 'إنشاء متعلم خارجي', exact: true })).toHaveCount(
      0,
    )
    const taughtLearner = taught.items[0]!
    const privateRequests: string[] = []
    teacher.on('request', (request) => {
      const path = new URL(request.url()).pathname
      if (
        path.startsWith('/api/family') ||
        path.startsWith('/api/finance') ||
        path === `/api/learners/${taughtLearner.id}` ||
        /^\/api\/learners\/[^/]+\/(?:family|service-requests)/.test(path)
      )
        privateRequests.push(path)
    })
    const opened = teacher.waitForResponse(
      (r) => new URL(r.url()).pathname === `/api/learners/scoped/${taughtLearner.id}` && r.ok(),
    )
    await teacher.goto(`/app/learners/${taughtLearner.id}`)
    const basic = (await (await opened).json()) as LearnerRegistryRecord
    expect(Object.keys(basic).sort()).toEqual(
      [
        'accessLevel',
        'id',
        'name',
        'ageYears',
        'gender',
        'canEdit',
        'editRestriction',
        'nurseryEnrollment',
      ].sort(),
    )
    await expect(teacher.getByText('بيانات تعليمية أساسية', { exact: true })).toBeVisible()
    await expect(teacher.getByText('العنوان', { exact: true })).toHaveCount(0)
    await expect(teacher.getByText('تاريخ الميلاد', { exact: true })).toHaveCount(0)
    await expect(teacher.getByRole('button', { name: 'تعديل الهوية', exact: true })).toHaveCount(0)
    await noOverflow(teacher)
    await teacher.screenshot({
      path: testInfo.outputPath('learner-teacher-basic-320.png'),
      fullPage: true,
    })
    await teacher.goto(`/app/learners/${taughtLearner.id}/family`)
    await expect(teacher.getByText(/إدارة روابط الأسرة متاحة لمدير النظام فقط/)).toBeVisible()
    await teacher.goto(`/app/learners/${taughtLearner.id}/service-requests`)
    await expect(
      teacher.getByText('طلبات تسجيل الخدمات متاحة لمدير النظام فقط.', { exact: true }),
    ).toBeVisible()
    await teacher.goto(`/app/learners/${taughtLearner.id}/nursery/new`)
    await expect(
      teacher.getByText('ليست لديك صلاحية تسجيل المتعلم في الحضانة.', { exact: true }),
    ).toBeVisible()
    expect(privateRequests).toEqual([])
    await teacher.goto(`/app/learners/${taughtLearner.id}`)
    await expect(
      teacher.getByRole('heading', { name: taughtLearner.name, exact: true }),
    ).toBeVisible()
    const revoke = await page.request.put(`/api/users/${teacherUser.id}/permissions`, {
      headers: admin,
      data: { permissions: { learners: false, 'learners.read': false } },
    })
    expect(revoke.status()).toBe(200)
    expect(
      (
        await teacher.request.get(`/api/learners/scoped/${taughtLearner.id}`, {
          headers: teacherHeaders,
        })
      ).status(),
    ).toBe(403)
    await teacher.clock.install()
    await teacher.clock.fastForward(31000)
    await teacher.evaluate(() => window.dispatchEvent(new Event('offline')))
    await teacher.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(
      teacher.getByRole('heading', { name: taughtLearner.name, exact: true }),
    ).toHaveCount(0)
    await expect(teacher.getByRole('alert').first()).toBeVisible()
  } finally {
    await staffContext.close()
    await teacherContext.close()
  }
})
