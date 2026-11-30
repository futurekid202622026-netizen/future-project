import { test, expect } from './fixtures'
import { accounts, enterPassword, signIn, totp } from './helpers'
import {
  blankServiceOffer,
  calculateServiceMonthlyPeriod,
  CSRF_HEADER,
  CSRF_VALUE,
  type ServiceOfferVersion,
  type ServiceMonthlyBilling,
  type ServiceRequestDetail,
} from '@fk/shared'

test('monthly agreement previews partial periods, issues once, collects and reserves an ongoing seat', async ({
  page,
}, testInfo) => {
  test.setTimeout(180000)
  await enterPassword(page, accounts.admin)
  await expect(page.getByRole('heading', { name: 'تفعيل التحقق بخطوتين' })).toBeVisible()
  const secret = (await page.locator('details code').textContent())!.trim()
  await page.getByLabel('الرمز من التطبيق').fill(totp(secret))
  const authenticated = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/auth/mfa/setup/confirm' && r.ok(),
  )
  await page.getByRole('button', { name: 'تفعيل', exact: true }).click()
  const session = (await (await authenticated).json()) as { accessToken: string }
  await page.getByLabel('حفظت الرموز في مكان آمن').check()
  await page.getByRole('button', { name: 'متابعة', exact: true }).click()
  await expect(page).toHaveURL(/\/app$/)
  const headers = { Authorization: `Bearer ${session.accessToken}`, [CSRF_HEADER]: CSRF_VALUE }
  const branches = (await (await page.request.get('/api/branches', { headers })).json()).items as {
    id: string
    name: string
  }[]
  const branch = branches.find((b) => b.name.includes('المعادي'))!
  expect(branch).toBeTruthy()
  const learnerName = `متعلم اشتراك شهري ${Date.now()}`
  const learnerHttp = await page.request.post('/api/learners', {
    headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() },
    data: { name: learnerName, dob: '2019-01-01', registrationBranchId: branch.id },
  })
  expect(learnerHttp.status()).toBe(201)
  const learner = (await learnerHttp.json()) as { id: string }
  const serviceName = `خدمة شهرية ${Date.now()}`
  const serviceHttp = await page.request.post('/api/services', {
    headers,
    data: { name: serviceName },
  })
  expect(serviceHttp.status()).toBe(201)
  const service = (await serviceHttp.json()) as { id: string }
  const groupHttp = await page.request.post(`/api/services/${service.id}/groups`, {
    headers,
    data: { name: 'مجموعة اشتراك مستمر', branchId: branch.id, deliveryMode: 'online' },
  })
  expect(groupHttp.status()).toBe(201)
  const group = (await groupHttp.json()) as { id: string }
  const policyHttp = await page.request.post(
    `/api/services/${service.id}/policies/quick-registration`,
    {
      headers,
      data: {
        policyId: crypto.randomUUID(),
        name: 'قواعد الشهرية',
        branchId: null,
        expectedVersionId: null,
        expectedRevision: null,
        content: 'قواعد شهرية خاصة لا تعرض للمحاسب',
        registrationRules: {
          schemaVersion: 1,
          groupSelection: 'staff_assignment',
          seatConfirmation: 'after_payment',
          learnerAccess: 'family_only',
        },
      },
    },
  )
  expect(policyHttp.status()).toBe(201)
  const policy = (await policyHttp.json()) as { policy: { id: string }; version: { id: string } }
  const today = (
    await (
      await page.request.get(`/api/services/${service.id}/policies/${policy.policy.id}`, {
        headers,
      })
    ).json()
  ).today as string
  const startsOn = today.endsWith('-01') ? `${today.slice(0, 8)}02` : today
  const offerBase = `/api/services/${service.id}/groups/${group.id}/offer`
  const offerCreated = await page.request.post(offerBase, {
    headers,
    data: { name: 'خطة شهرية', reason: 'تجهيز' },
  })
  expect(offerCreated.status()).toBe(201)
  const initial = (await offerCreated.json()).version as ServiceOfferVersion
  const definition = {
    ...blankServiceOffer(),
    levelName: 'مستوى مستمر',
    startsOn: `${today.slice(0, 7)}-01`,
    endsOn: null,
    ageOn: today,
    minAgeMonths: 0,
    ageMaxMode: 'unbounded',
    capacity: 12,
    paymentOptions: 'full_only',
    agreement: {
      ...blankServiceOffer().agreement,
      billingModel: 'monthly',
      currency: 'EGP',
      amountMinor: 31000,
      paymentMode: 'full',
      monthlyPeriod: 'calendar',
      terms: 'اتفاق شهري محفوظ',
    },
  }
  const draft = await page.request.put(`${offerBase}/versions/${initial.id}`, {
    headers,
    data: {
      expectedRevision: initial.revision,
      definition,
      policyId: policy.policy.id,
      policyVersionId: policy.version.id,
      effectiveFrom: today,
      reason: 'مسودة دون اختيار حساب جزئي',
    },
  })
  expect(draft.status()).toBe(200)
  await page.setViewportSize({ width: 320, height: 740 })
  await page.goto(`/app/services/${service.id}/groups/${group.id}/offer`)
  await page.getByRole('button', { name: 'تعديل مسودة الخطة', exact: true }).click()
  const editor = page.getByRole('dialog', { name: 'تعديل مسودة الخطة', exact: true })
  const partialRule = editor.getByRole('combobox', {
    name: 'حساب الشهر الجزئي في البداية أو النهاية',
    exact: true,
  })
  await expect(partialRule).toHaveValue('')
  await partialRule.selectOption('prorated')
  await editor.getByLabel(/^سبب الإجراء/).fill('احتساب البداية والنهاية بنسبة الأيام')
  const planSaved = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === `${offerBase}/versions/${initial.id}` &&
      r.request().method() === 'PUT',
  )
  await editor.getByRole('button', { name: 'حفظ مسودة الخطة', exact: true }).click()
  expect((await planSaved).status()).toBe(200)
  await expect(editor).toHaveCount(0)
  let version = (await (await page.request.get(offerBase, { headers })).json())
    .versions[0] as ServiceOfferVersion
  expect(version.definition.agreement.partialMonthBilling).toBe('prorated')
  for (const action of ['submit', 'approve']) {
    const r = await page.request.post(`${offerBase}/versions/${version.id}/actions`, {
      headers,
      data: { action, expectedRevision: version.revision, reason: 'اعتماد شهري' },
    })
    expect(r.status()).toBe(200)
    version = (await r.json()) as ServiceOfferVersion
  }
  const createdHttp = await page.request.post(`/api/learners/${learner.id}/service-requests`, {
    headers,
    data: {
      requestKey: crypto.randomUUID(),
      serviceId: service.id,
      branchId: branch.id,
      reason: 'اشتراك شهري مستمر',
    },
  })
  expect(createdHttp.status()).toBe(201)
  const initialRequest = (await createdHttp.json()) as ServiceRequestDetail
  const requestPath = `/api/learners/${learner.id}/service-requests/${initialRequest.request.id}`
  const savedHttp = await page.request.put(requestPath, {
    headers,
    data: {
      expectedRevision: initialRequest.revision,
      groupId: group.id,
      policyId: policy.policy.id,
      policyVersionId: policy.version.id,
      offerVersionId: version.id,
      levelName: version.definition.levelName,
      startsOn,
      endsOn: null,
      agreement: version.definition.agreement,
      reason: 'حفظ الاتفاق الشهري',
    },
  })
  expect(savedHttp.status()).toBe(200)
  const saved = (await savedHttp.json()) as ServiceRequestDetail
  await page.goto(`/app/learners/${learner.id}/service-requests`)
  await page.getByRole('button', { name: 'عرض الطلب والاتفاق', exact: true }).click()
  await page.getByRole('button', { name: 'إصدار فاتورة شهرية', exact: true }).click()
  let dialog = page.getByRole('dialog', { name: 'إصدار فاتورة شهرية', exact: true })
  await expect(dialog.locator('[data-monthly-invoice-preview]')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'إصدار الفاتورة', exact: true })).toBeDisabled()
  const expectedFirst = calculateServiceMonthlyPeriod(
    version.definition.agreement,
    startsOn,
    null,
    0,
  )
  expect(expectedFirst.isPartial).toBe(true)
  await expect(dialog.locator('[data-monthly-invoice-preview]')).toContainText(
    `أيام الاشتراك: ${expectedFirst.coveredDays} من ${expectedFirst.fullDays}`,
  )
  await dialog.getByLabel(/^تاريخ استحقاق الفاتورة الشهرية/).fill(today)
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
  await dialog.screenshot({ path: testInfo.outputPath('monthly-invoice-preview-320.png') })
  const posted = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === '/api/finance/service-monthly-invoices/from-request' &&
      r.request().method() === 'POST',
  )
  await dialog.getByRole('button', { name: 'إصدار الفاتورة', exact: true }).click()
  const issuedHttp = await posted
  expect(issuedHttp.status()).toBe(201)
  const billing = (await issuedHttp.json()).billing as ServiceMonthlyBilling
  expect(billing.periodCount).toBe(1)
  expect(billing.periods[0]!.amountMinor).toBe(expectedFirst.amountMinor)
  const retry = await page.request.post('/api/finance/service-monthly-invoices/from-request', {
    headers,
    data: issuedHttp.request().postDataJSON(),
  })
  expect(retry.status()).toBe(200)
  expect((await retry.json()).billing.periodCount).toBe(1)
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'استكمال طلب الخدمة', exact: true })).toHaveCount(0)
  await expect(
    page.getByRole('button', { name: 'تأكيد التسجيل وحجز المقعد', exact: true }),
  ).toBeDisabled()
  const cashierContext = await page
    .context()
    .browser()!
    .newContext({
      baseURL: 'http://localhost:3300',
      locale: 'ar-EG',
      timezoneId: 'Africa/Cairo',
      viewport: { width: 320, height: 740 },
    })
  try {
    const cashier = await cashierContext.newPage()
    await signIn(cashier, accounts.accountant, /\/app$/)
    const privateCalls: string[] = []
    cashier.on('request', (r) => {
      const path = new URL(r.url()).pathname
      if (path.startsWith('/api/learners/') || path.startsWith('/api/students/'))
        privateCalls.push(path)
    })
    await cashier.goto(`/app/finance/ledger-accounts/${billing.accountId}`)
    await cashier.getByRole('button', { name: 'تحصيل الفاتورة', exact: true }).click()
    const collect = cashier.getByRole('dialog', { name: 'تحصيل الفاتورة', exact: true })
    await collect.getByLabel(/^المبلغ المستلم/).fill((expectedFirst.amountMinor / 100).toFixed(2))
    const collected = cashier.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/finance/invoices/${billing.firstInvoiceId}/collect` &&
        r.request().method() === 'POST',
    )
    await collect.getByRole('button', { name: 'تأكيد التحصيل', exact: true }).click()
    const paymentHttp = await collected
    expect(paymentHttp.status()).toBe(201)
    const payment = (await paymentHttp.json()) as { id: string }
    await expect(collect).toHaveCount(0)
    await cashier.locator(`a[href='/app/finance/receipts/${payment.id}']`).click()
    await expect(cashier.locator('[data-fk-receipt]')).toContainText(learnerName)
    await expect(cashier.locator('[data-fk-receipt]')).toContainText(serviceName)
    await cashier.screenshot({
      path: testInfo.outputPath('monthly-receipt-320.png'),
      fullPage: true,
    })
    expect(privateCalls).toEqual([])
    await page.reload()
    await page.getByRole('button', { name: 'عرض الطلب والاتفاق', exact: true }).click()
    await page.getByRole('button', { name: 'تأكيد التسجيل وحجز المقعد', exact: true }).click()
    const confirmation = page.getByRole('dialog', {
      name: 'تأكيد التسجيل وحجز المقعد',
      exact: true,
    })
    await expect(confirmation).toContainText('أول فاتورة شهرية')
    const confirmed = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `${requestPath}/confirm` && r.request().method() === 'POST',
    )
    await confirmation.getByRole('button', { name: 'تأكيد التسجيل', exact: true }).click()
    const confirmedHttp = await confirmed
    expect(confirmedHttp.status()).toBe(201)
    const registered = (await confirmedHttp.json()) as ServiceRequestDetail
    expect(registered.enrollment?.monthlyAgreementId).toBe(billing.agreementId)
    expect(registered.enrollment?.invoiceIssueId).toBeNull()
    expect(registered.enrollment?.endsOn).toBeNull()
    expect(registered.states).toEqual({
      registration: 'confirmed',
      seat: 'reserved',
      payment: 'paid',
    })
    await expect(confirmation).toHaveCount(0)
    await page.getByRole('button', { name: 'إصدار فاتورة شهرية', exact: true }).click()
    dialog = page.getByRole('dialog', { name: 'إصدار فاتورة شهرية', exact: true })
    await expect(dialog.locator('[data-monthly-invoice-preview]')).toBeVisible()
    const next = calculateServiceMonthlyPeriod(version.definition.agreement, startsOn, null, 1)
    await dialog.getByLabel(/^تاريخ استحقاق الفاتورة الشهرية/).fill(next.startsOn)
    const renewed = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === '/api/finance/service-monthly-invoices/from-request' &&
        r.request().method() === 'POST',
    )
    await dialog.getByRole('button', { name: 'إصدار الفاتورة', exact: true }).click()
    const renewalHttp = await renewed
    expect(renewalHttp.status()).toBe(201)
    const renewal = (await renewalHttp.json()).billing as ServiceMonthlyBilling
    expect(renewal.periodCount).toBe(2)
    expect(renewal.nextPeriodIndex).toBe(2)
    expect(renewal.periods.find((p) => p.periodIndex === 1)?.amountMinor).toBe(31000)
    await expect(dialog).toHaveCount(0)
    const current = (await (
      await page.request.get(requestPath, { headers })
    ).json()) as ServiceRequestDetail
    expect(current.revision).toBe(saved.revision)
    expect(current.enrollment?.id).toBe(registered.enrollment?.id)
    expect(current.states).toEqual({
      registration: 'confirmed',
      seat: 'reserved',
      payment: 'partial',
    })
    expect(current.confirmation.paymentFollowup).toBe(false)
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1)
    await page.screenshot({
      path: testInfo.outputPath('monthly-billing-history-320.png'),
      fullPage: true,
    })
  } finally {
    await cashierContext.close()
  }
})
