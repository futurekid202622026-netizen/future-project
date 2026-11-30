import { test, expect } from './fixtures'
import { accounts, enterPassword, totp, signIn } from './helpers'
import { CSRF_HEADER, CSRF_VALUE, type ServiceRequestDetail } from '@fk/shared'
import { exerciseCommercialOffer } from './service-offer-cases'
import { exerciseFinanceLedgerAccount } from './finance-ledger-account-cases'

test('an administrator prepares an external service request and immutable agreement proposals with conflict recovery', async ({
  page,
}, testInfo) => {
  test.setTimeout(180000)
  await enterPassword(page, accounts.admin)
  await expect(page.getByRole('heading', { name: 'تفعيل التحقق بخطوتين' })).toBeVisible()
  const secret = (await page.locator('details code').textContent())!.trim()
  await page.getByLabel('الرمز من التطبيق').fill(totp(secret))
  const authResponse = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/auth/mfa/setup/confirm' && r.ok(),
  )
  await page.getByRole('button', { name: 'تفعيل', exact: true }).click()
  const session = (await (await authResponse).json()) as {
    accessToken: string
    user: { id: string }
  }
  await page.getByLabel('حفظت الرموز في مكان آمن').check()
  await page.getByRole('button', { name: 'متابعة', exact: true }).click()
  await expect(page).toHaveURL(/\/app$/)
  const headers = { Authorization: `Bearer ${session.accessToken}`, [CSRF_HEADER]: CSRF_VALUE }
  const branchRows = (await (await page.request.get('/api/branches', { headers })).json())
    .items as { id: string; name: string }[]
  const branch = branchRows.find((b) => b.name.includes('المعادي'))!
  expect(branch).toBeTruthy()
  const learnerResponse = await page.request.post('/api/learners', {
    headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() },
    data: { name: `متعلم طلب ${Date.now()}`, dob: '2019-01-01', registrationBranchId: branch.id },
  })
  expect(learnerResponse.status()).toBe(201)
  const learner = (await learnerResponse.json()) as { id: string }
  const serviceResponse = await page.request.post('/api/services', {
    headers,
    data: { name: `خدمة طلب ${Date.now()}` },
  })
  expect(serviceResponse.status()).toBe(201)
  const service = (await serviceResponse.json()) as { id: string }
  const groupResponse = await page.request.post(`/api/services/${service.id}/groups`, {
    headers,
    data: { name: 'مجموعة تجريبية', branchId: branch.id, deliveryMode: 'in_person' },
  })
  expect(groupResponse.status()).toBe(201)
  const group = (await groupResponse.json()) as { id: string }
  const policyResponse = await page.request.post(`/api/services/${service.id}/policies`, {
    headers,
    data: {
      name: 'سياسة مرجعية',
      category: 'registration',
      branchId: null,
      reason: 'إعداد للاختبار',
    },
  })
  const policy = (await policyResponse.json()) as {
    policy: { id: string }
    version: { id: string; revision: string }
  }
  const policyPath = `/api/services/${service.id}/policies/${policy.policy.id}`
  const today = (await (await page.request.get(policyPath, { headers })).json()).today as string
  const tomorrow = new Date(Date.parse(`${today}T12:00:00Z`) + 86400000).toISOString().slice(0, 10)
  const savedPolicy = (await (
    await page.request.put(`${policyPath}/versions/${policy.version.id}`, {
      headers,
      data: {
        expectedRevision: policy.version.revision,
        content: 'قواعد تجريبية ثابتة',
        ownerUserId: session.user.id,
        effectiveFrom: today,
        reason: 'تجهيز',
        registrationRules: {
          schemaVersion: 1,
          groupSelection: 'family_choice',
          seatConfirmation: 'after_payment',
          learnerAccess: 'family_only',
        },
      },
    })
  ).json()) as { revision: string }
  const submitted = (await (
    await page.request.post(`${policyPath}/versions/${policy.version.id}/actions`, {
      headers,
      data: { action: 'submit', reason: 'إرسال', expectedRevision: savedPolicy.revision },
    })
  ).json()) as { revision: string }
  expect(
    (
      await page.request.post(`${policyPath}/versions/${policy.version.id}/actions`, {
        headers,
        data: { action: 'approve', reason: 'اعتماد', expectedRevision: submitted.revision },
      })
    ).status(),
  ).toBe(200)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/app/learners/${learner.id}/service-requests`)
  await page.getByRole('button', { name: 'طلب تسجيل خدمة', exact: true }).click()
  const create = page.getByRole('dialog', { name: 'طلب تسجيل خدمة', exact: true })
  await create.getByLabel(/^الخدمة/).selectOption(service.id)
  await create.getByLabel(/^فرع الخدمة/).selectOption(branch.id)
  await create.getByLabel(/^سبب التغيير/).fill('طلب خارجي تجريبي')
  const createdResponse = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === `/api/learners/${learner.id}/service-requests` &&
      r.request().method() === 'POST',
  )
  await create.getByRole('button', { name: 'إنشاء الطلب', exact: true }).click()
  const created = (await (await createdResponse).json()) as ServiceRequestDetail
  expect(created.states).toEqual({
    registration: 'draft',
    seat: 'unreserved',
    payment: 'not_issued',
  })
  const path = `/api/learners/${learner.id}/service-requests/${created.request.id}`
  const detail = page.getByRole('region', { name: 'تفاصيل طلب الخدمة', exact: true })
  await expect(detail.getByText('لم يصدر استحقاق لهذا الطلب', { exact: true })).toBeVisible()
  await detail.getByRole('button', { name: 'استكمال طلب الخدمة', exact: true }).click()
  let editor = page.getByRole('dialog', { name: 'استكمال طلب الخدمة', exact: true })
  await expect(editor.getByLabel('عملة الاتفاق', { exact: true })).toHaveValue('')
  await expect(editor.getByLabel('المبلغ المقترح', { exact: true })).toHaveValue('')
  await editor.getByLabel('المستوى المقترح', { exact: true }).fill('المستوى الأول')
  await editor.getByLabel('المجموعة مصدر خطة السعر', { exact: true }).selectOption(group.id)
  await editor.getByLabel('سياسة التسجيل المرجعية', { exact: true }).selectOption(policy.policy.id)
  await editor.getByLabel('إصدار السياسة المرجعي', { exact: true }).selectOption(policy.version.id)
  await editor.getByLabel('بداية الخدمة المقترحة', { exact: true }).fill(today)
  await editor.getByLabel('نمط الرسوم', { exact: true }).selectOption('fixed_total')
  await editor.getByLabel('عملة الاتفاق', { exact: true }).fill('EGP')
  await editor.getByLabel('المبلغ المقترح', { exact: true }).fill('100.00')
  await editor.getByLabel('طريقة سداد الاتفاق', { exact: true }).selectOption('installments')
  await editor.getByRole('button', { name: 'إضافة دفعة', exact: true }).click()
  await editor.getByRole('button', { name: 'إضافة دفعة', exact: true }).click()
  await editor.getByLabel('قيمة الدفعة 1', { exact: true }).fill('30.00')
  await editor.getByLabel('قيمة الدفعة 2', { exact: true }).fill('70.00')
  await editor.getByLabel('موعد الدفعة 1', { exact: true }).fill(today)
  await editor.getByLabel('موعد الدفعة 2', { exact: true }).fill(tomorrow)
  await editor.getByLabel('شروط الاتفاق المقترحة', { exact: true }).fill('مسودة غير ملزمة للاختبار')
  await editor.getByLabel(/^سبب التغيير/).fill('تجهيز مسودة السعر')
  await editor.getByRole('button', { name: 'حفظ الطلب والاتفاق المقترح', exact: true }).click()
  await expect(editor).toHaveCount(0)
  const original = (await (
    await page.request.get(path, { headers })
  ).json()) as ServiceRequestDetail
  expect(original.policyCurrent).toBe(true)
  expect(original.current.agreement.amountMinor).toBe(10000)
  await expect(detail.getByText(/^الفترة المقترحة:/).first()).toContainText('نهاية غير محددة')
  await detail.getByRole('button', { name: 'استكمال طلب الخدمة', exact: true }).click()
  editor = page.getByRole('dialog', { name: 'استكمال طلب الخدمة', exact: true })
  await editor.getByLabel('المبلغ المقترح', { exact: true }).fill('120.00')
  await editor.getByLabel('قيمة الدفعة 2', { exact: true }).fill('90.00')
  await editor.getByLabel(/^سبب التغيير/).fill('مسودة محلية أثناء التعارض')
  const v = original.current
  const remote = await page.request.put(path, {
    headers,
    data: {
      expectedRevision: original.revision,
      groupId: v.groupId,
      policyId: v.policyId,
      policyVersionId: v.policyVersionId,
      levelName: 'تعديل محرر آخر',
      startsOn: v.startsOn,
      endsOn: v.endsOn,
      agreement: v.agreement,
      reason: 'تعديل متزامن',
    },
  })
  expect(remote.status()).toBe(200)
  await editor.getByRole('button', { name: 'حفظ الطلب والاتفاق المقترح', exact: true }).click()
  await editor
    .getByRole('button', { name: 'تحميل أحدث مراجعة مع حفظ المسودة', exact: true })
    .click()
  await expect(editor.getByRole('alert').filter({ hasText: 'حُمّلت أحدث مراجعة' })).toBeVisible()
  await expect(editor.getByLabel('المبلغ المقترح', { exact: true })).toHaveValue('120.00')
  await expect(
    editor.getByRole('button', { name: 'حفظ الطلب والاتفاق المقترح', exact: true }),
  ).toBeEnabled()
  await editor.getByRole('button', { name: 'حفظ الطلب والاتفاق المقترح', exact: true }).click()
  await expect(editor).toHaveCount(0)
  const after = (await (await page.request.get(path, { headers })).json()) as ServiceRequestDetail
  expect(after.revision).toBe('4')
  expect(after.history.find((h) => h.revision === '2')).toEqual(original.current)
  await detail.getByRole('button', { name: 'استكمال طلب الخدمة', exact: true }).click()
  editor = page.getByRole('dialog', { name: 'استكمال طلب الخدمة', exact: true })
  await editor.getByLabel('نمط الرسوم', { exact: true }).selectOption('monthly')
  await expect(editor.getByLabel('قيمة الدفعة 1', { exact: true })).toHaveCount(0)
  await editor.getByLabel('طريقة سداد الاتفاق', { exact: true }).selectOption('full')
  await editor.getByLabel('تعريف الشهر', { exact: true }).selectOption('calendar')
  await editor.getByLabel('المبلغ المقترح', { exact: true }).fill('30.00')
  await editor.getByLabel(/^سبب التغيير/).fill('اقتراح شهري منفصل')
  await editor.getByRole('button', { name: 'حفظ الطلب والاتفاق المقترح', exact: true }).click()
  await expect(editor).toHaveCount(0)
  const final = (await (await page.request.get(path, { headers })).json()) as ServiceRequestDetail
  expect(final.current.agreement.installments).toEqual([])
  expect(final.states).toEqual(created.states)
  expect(
    (await (await page.request.get(`/api/learners/${learner.id}`, { headers })).json())
      .nurseryEnrollment,
  ).toBeNull()
  await page.setViewportSize({ width: 320, height: 740 })
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
  await page.screenshot({ path: testInfo.outputPath('service-request-320.png'), fullPage: true })
  await exerciseCommercialOffer(page, testInfo, {
    serviceId: service.id,
    groupId: group.id,
    policyId: policy.policy.id,
    policyVersionId: policy.version.id,
    learnerId: learner.id,
    requestPath: path,
    today,
    tomorrow,
    headers,
  })
  await exerciseFinanceLedgerAccount(page, testInfo, {
    requestPath: path,
    learnerId: learner.id,
    branchId: branch.id,
    headers,
    dueOn: tomorrow,
  })
})

test('an ungranted teacher cannot load private service requests or identity data', async ({
  page,
}) => {
  await signIn(page, accounts.teacher, /\/app$/)
  const calls: string[] = []
  page.on('request', (r) => {
    if (new URL(r.url()).pathname.startsWith('/api/learners/')) calls.push(r.url())
  })
  await page.goto('/app/learners/00000000-0000-4000-8000-000000000001/service-requests')
  await expect(
    page.getByRole('alert').filter({ hasText: 'طلبات تسجيل الخدمات متاحة لمدير النظام فقط' }),
  ).toBeVisible()
  expect(calls).toEqual([])
  const offerCalls: string[] = []
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname
    if (path.startsWith('/api/services/') && path.endsWith('/offer')) offerCalls.push(r.url())
  })
  await page.goto(
    '/app/services/00000000-0000-4000-8000-000000000001/groups/00000000-0000-4000-8000-000000000002/offer',
  )
  await expect(
    page.getByRole('alert').filter({ hasText: 'خطط المجموعات متاحة لمدير النظام فقط' }),
  ).toBeVisible()
  expect(offerCalls).toEqual([])
  const financialCalls: string[] = []
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname
    if (path.startsWith('/api/finance/ledger-accounts')) financialCalls.push(path)
  })
  await page.goto('/app/finance/ledger-accounts/00000000-0000-4000-8000-000000000001')
  await expect(page.getByText(/ليست لديك صلاحية|ليس ضمن صلاحياتك/).first()).toBeVisible()
  expect(financialCalls).toEqual([])
})
