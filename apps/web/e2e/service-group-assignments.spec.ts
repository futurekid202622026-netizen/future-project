import { test, expect } from './fixtures'
import { accounts, enterPassword, signIn, totp } from './helpers'
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { createDatabase, requireTestTargets } from '../../../packages/db/src'
import { dispatchInAppNotifications } from '../../worker/src/in-app-notifications'
import {
  blankServiceOffer,
  CSRF_HEADER,
  CSRF_VALUE,
  type ServiceOfferVersion,
  type ServiceInvoiceIssue,
  type ServiceRequestDetail,
  type ServiceGroupAssignmentOptions,
} from '@fk/shared'

async function distributeRegistrations() {
  const target = requireTestTargets(
    {
      ...parseEnv(readFileSync(new URL('../../api/.env.local', import.meta.url), 'utf8')),
      ...process.env,
    },
    'e2e',
  )
  const db = createDatabase({
    connectionString: target.database,
    max: 1,
    applicationName: 'registration-notification-e2e',
  })
  try {
    await dispatchInAppNotifications({ db, orgIds: [accounts.organizationId] })
  } finally {
    await db.close()
  }
}

test('a paid registration waits without a seat and then joins a compatible group at its saved price', async ({
  page,
}, testInfo) => {
  test.setTimeout(300000)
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
  const learnerName = `متعلم بانتظار التوزيع ${Date.now()}`
  const learnerHttp = await page.request.post('/api/learners', {
    headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() },
    data: { name: learnerName, dob: '2019-01-01', registrationBranchId: branch.id },
  })
  expect(learnerHttp.status()).toBe(201)
  const learner = (await learnerHttp.json()) as { id: string }
  const serviceName = `خدمة توزيع إداري ${Date.now()}`
  const serviceHttp = await page.request.post('/api/services', {
    headers,
    data: { name: serviceName },
  })
  expect(serviceHttp.status()).toBe(201)
  const service = (await serviceHttp.json()) as { id: string }
  const policyHttp = await page.request.post(
    `/api/services/${service.id}/policies/quick-registration`,
    {
      headers,
      data: {
        policyId: crypto.randomUUID(),
        name: 'توزيع الإدارة بعد الاشتراك',
        branchId: null,
        expectedVersionId: null,
        expectedRevision: null,
        content: 'تفاصيل التسجيل الخاصة لا تظهر للمحاسب',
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
  const endsOn = new Date(Date.parse(`${today}T12:00:00Z`) + 30 * 86400000)
    .toISOString()
    .slice(0, 10)
  const createGroup = async (
    name: string,
    amountMinor: number,
    deliveryMode: 'online' | 'in_person' = 'online',
  ) => {
    const groupHttp = await page.request.post(`/api/services/${service.id}/groups`, {
      headers,
      data: { name, branchId: branch.id, deliveryMode },
    })
    expect(groupHttp.status()).toBe(201)
    const group = (await groupHttp.json()) as { id: string }
    const base = `/api/services/${service.id}/groups/${group.id}/offer`
    const created = await page.request.post(base, {
      headers,
      data: { name: `خطة ${name}`, reason: 'تجهيز مجموعة' },
    })
    expect(created.status()).toBe(201)
    let version = (await created.json()).version as ServiceOfferVersion
    const draft = await page.request.put(`${base}/versions/${version.id}`, {
      headers,
      data: {
        expectedRevision: version.revision,
        policyId: policy.policy.id,
        policyVersionId: policy.version.id,
        effectiveFrom: today,
        reason: 'خطة معتمدة',
        definition: {
          ...blankServiceOffer(),
          levelName: 'المستوى الأول',
          startsOn: today,
          endsOn,
          ageOn: today,
          minAgeMonths: 0,
          ageMaxMode: 'unbounded',
          capacity: 1,
          paymentOptions: 'full_only',
          agreement: {
            ...blankServiceOffer().agreement,
            billingModel: 'fixed_total',
            currency: 'EGP',
            amountMinor,
            paymentMode: 'full',
            terms: 'السعر المحفوظ عند الاشتراك',
          },
        },
      },
    })
    expect(draft.status()).toBe(200)
    version = (await draft.json()) as ServiceOfferVersion
    for (const action of ['submit', 'approve']) {
      const result = await page.request.post(`${base}/versions/${version.id}/actions`, {
        headers,
        data: { action, expectedRevision: version.revision, reason: 'اعتماد الخطة' },
      })
      expect(result.status()).toBe(200)
      version = (await result.json()) as ServiceOfferVersion
    }
    return { ...group, name, version }
  }
  const source = await createGroup('مصدر سعر الاشتراك', 10000)
  const destination = await createGroup('مجموعة الحضور النهائية', 25000)
  const incompatible = await createGroup('مجموعة في الفرع', 30000, 'in_person')
  await page.setViewportSize({ width: 320, height: 740 })
  await page.goto(`/app/learners/${learner.id}/service-requests`)
  await page.getByRole('button', { name: 'طلب تسجيل خدمة', exact: true }).click()
  const create = page.getByRole('dialog', { name: 'طلب تسجيل خدمة', exact: true })
  await create.getByLabel(/^الخدمة/).selectOption(service.id)
  await create.getByLabel(/^فرع الخدمة/).selectOption(branch.id)
  await create.getByLabel(/^سبب التغيير/).fill('تسجيل يوزع لاحقًا')
  const creating = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === `/api/learners/${learner.id}/service-requests` &&
      r.request().method() === 'POST',
  )
  await create.getByRole('button', { name: 'إنشاء الطلب', exact: true }).click()
  const createdHttp = await creating
  expect(createdHttp.status()).toBe(201)
  const created = (await createdHttp.json()) as ServiceRequestDetail
  const requestPath = `/api/learners/${learner.id}/service-requests/${created.request.id}`
  await expect(create).toHaveCount(0)
  await page.getByRole('button', { name: 'استكمال طلب الخدمة', exact: true }).click()
  const editor = page.getByRole('dialog', { name: 'استكمال طلب الخدمة', exact: true })
  await editor.getByLabel('المجموعة مصدر خطة السعر', { exact: true }).selectOption(source.id)
  await editor.getByLabel('السداد من الخطة', { exact: true }).selectOption('full')
  await editor.getByRole('button', { name: 'استخدام خطة المجموعة المعتمدة', exact: true }).click()
  await editor.getByLabel('متى نحدد مجموعة الحضور؟', { exact: true }).selectOption('later')
  await expect(editor).toContainText('لن يحجز مكانًا في مجموعة مصدر السعر')
  await expect(editor.getByLabel('المبلغ المقترح', { exact: true })).toHaveValue('100.00')
  await editor.getByLabel(/^سبب التغيير/).fill('حفظ الاتفاق دون تخصيص مجموعة')
  const saving = page.waitForResponse(
    (r) => new URL(r.url()).pathname === requestPath && r.request().method() === 'PUT',
  )
  await editor.getByRole('button', { name: 'حفظ الطلب والاتفاق المقترح', exact: true }).click()
  const savedHttp = await saving
  expect(savedHttp.status()).toBe(200)
  const saved = (await savedHttp.json()) as ServiceRequestDetail
  expect(saved.current.groupId).toBeNull()
  expect(saved.current.offerSnapshot).toMatchObject({
    sourceGroupId: source.id,
    deliveryMode: 'online',
    versionId: source.version.id,
  })
  await expect(editor).toHaveCount(0)
  await page.getByRole('button', { name: 'إصدار فاتورة الاشتراك', exact: true }).click()
  const issueDialog = page.getByRole('dialog', { name: 'إصدار فاتورة الاشتراك', exact: true })
  await issueDialog.getByLabel(/^تاريخ استحقاق الفاتورة/).fill(today)
  const issuing = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === '/api/finance/service-invoices/from-request' &&
      r.request().method() === 'POST',
  )
  await issueDialog.getByRole('button', { name: 'إصدار الفاتورة', exact: true }).click()
  const issuedHttp = await issuing
  expect(issuedHttp.status()).toBe(201)
  const issued = (await issuedHttp.json()).issue as ServiceInvoiceIssue
  expect(issued.totalMinor).toBe(10000)
  await expect(issueDialog).toHaveCount(0)
  await expect(
    page.getByRole('button', { name: 'تأكيد التسجيل بانتظار المجموعة', exact: true }),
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
    await cashier.goto(`/app/finance/ledger-accounts/${issued.accountId}`)
    await cashier.getByRole('button', { name: 'تحصيل الفاتورة', exact: true }).click()
    const collect = cashier.getByRole('dialog', { name: 'تحصيل الفاتورة', exact: true })
    await collect.getByLabel(/^المبلغ المستلم/).fill('100.00')
    const collecting = cashier.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/finance/invoices/${issued.invoices[0]!.id}/collect` &&
        r.request().method() === 'POST',
    )
    await collect.getByRole('button', { name: 'تأكيد التحصيل', exact: true }).click()
    const paymentHttp = await collecting
    expect(paymentHttp.status()).toBe(201)
    const payment = (await paymentHttp.json()) as { id: string }
    await expect(collect).toHaveCount(0)
    await cashier.locator(`a[href='/app/finance/receipts/${payment.id}']`).click()
    await expect(cashier.locator('[data-fk-receipt]')).toContainText(learnerName)
    await expect(cashier.locator('[data-fk-receipt]')).toContainText(serviceName)
    expect(privateCalls).toEqual([])
  } finally {
    await cashierContext.close()
  }
  await page.reload()
  await page.getByRole('button', { name: 'عرض الطلب والاتفاق', exact: true }).click()
  await page.getByRole('button', { name: 'تأكيد التسجيل بانتظار المجموعة', exact: true }).click()
  const confirmation = page.getByRole('dialog', {
    name: 'تأكيد التسجيل بانتظار المجموعة',
    exact: true,
  })
  const confirming = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === `${requestPath}/confirm` && r.request().method() === 'POST',
  )
  await confirmation.getByRole('button', { name: 'تأكيد التسجيل', exact: true }).click()
  const confirmedHttp = await confirming
  expect(confirmedHttp.status()).toBe(201)
  const pending = (await confirmedHttp.json()) as ServiceRequestDetail
  const familyContext = await page
    .context()
    .browser()!
    .newContext({
      baseURL: 'http://localhost:3300',
      locale: 'ar-EG',
      timezoneId: 'Africa/Cairo',
      viewport: { width: 320, height: 900 },
    })
  const parent = await familyContext.newPage()
  const parentLogin = parent.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/auth/login' && r.ok(),
  )
  await signIn(parent, accounts.parent, /\/portal$/)
  const parentHeaders = {
    Authorization: `Bearer ${((await (await parentLogin).json()) as { accessToken: string }).accessToken}`,
    [CSRF_HEADER]: CSRF_VALUE,
  }
  const parentChildren = (
    (await (
      await parent.request.get('/api/portal/children', { headers: parentHeaders })
    ).json()) as { items: { id: string }[] }
  ).items
  const nurseryProfile = await (
    await page.request.get(`/api/students/${parentChildren[0]!.id}`, { headers })
  ).json()
  const guardianId = (nurseryProfile.guardians as { id: string; phone: string }[]).find((g) =>
    g.phone.endsWith(accounts.parent.slice(1)),
  )!.id
  const familyGrant = {
    expectedRevision: '0',
    relation: 'father',
    active: true,
    validFrom: today,
    validUntil: null,
    reason: 'متابعة تسجيل الخدمة',
    scopes: [
      {
        serviceId: service.id,
        branchId: branch.id,
        education: true,
        attendance: false,
        meetings: false,
        finance: false,
        health: false,
        submitWork: false,
        pickup: false,
      },
    ],
  }
  const familyPath = `/api/learners/${learner.id}/family/${guardianId}`
  expect((await page.request.put(familyPath, { headers, data: familyGrant })).ok()).toBe(true)
  await distributeRegistrations()
  await parent.goto('/portal/notifications')
  await parent.getByLabel('النوع', { exact: true }).selectOption('registrations')
  await parent
    .locator('li')
    .filter({ has: parent.getByText(learnerName, { exact: true }) })
    .getByRole('button', { name: 'تفاصيل التسجيل', exact: true })
    .click()
  const summary = parent.locator('[data-notification-registration]')
  await expect(summary.getByRole('status')).toContainText('لم يخصص مقعد')
  await expect(summary).not.toContainText('تفاصيل التسجيل الخاصة لا تظهر للمحاسب')
  await parent.screenshot({
    path: testInfo.outputPath('registration-waiting-320.png'),
    fullPage: true,
  })
  expect(
    (await parent.request.get(`/api/learners/${learner.id}`, { headers: parentHeaders })).status(),
  ).toBe(403)
  expect(pending.states).toEqual({
    registration: 'confirmed',
    seat: 'awaiting_assignment',
    payment: 'paid',
  })
  expect(pending.enrollment).toMatchObject({
    groupId: null,
    capacityVersionId: null,
    capacity: null,
  })
  expect(pending.confirmation.capacity).toBeNull()
  expect(pending.current).toEqual(saved.current)
  await expect(confirmation).toHaveCount(0)
  await expect(page.getByText('بانتظار تحديد المجموعة', { exact: true })).toBeVisible()
  await expect(page.getByText('المقعد: محجوز', { exact: true })).toHaveCount(0)
  await page.screenshot({
    path: testInfo.outputPath('service-registration-awaiting-320.png'),
    fullPage: true,
  })
  const options = (await (
    await page.request.get(`${requestPath}/assignment-options`, { headers })
  ).json()) as ServiceGroupAssignmentOptions
  expect(options.items.find((g) => g.groupId === source.id)).toMatchObject({
    occupied: 0,
    available: 1,
  })
  expect(options.items.find((g) => g.groupId === destination.id)).toMatchObject({
    occupied: 0,
    available: 1,
    eligible: true,
  })
  expect(options.items.find((g) => g.groupId === incompatible.id)?.blockers).toContain(
    'delivery_mismatch',
  )
  await page.getByRole('button', { name: 'تحديد المجموعة وحجز المقعد', exact: true }).click()
  const assignment = page.getByRole('dialog', { name: 'تحديد المجموعة وحجز المقعد', exact: true })
  await expect(assignment).toContainText('طريقة الحضور مختلفة عن الاتفاق المحفوظ')
  await assignment.getByLabel(/^مجموعة الحضور/).selectOption(destination.id)
  await assignment
    .getByLabel(/^سبب تحديد المجموعة/)
    .fill('المجموعة مناسبة مع بقاء اتفاق الاشتراك الأصلي')
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
  await assignment.screenshot({ path: testInfo.outputPath('service-group-assignment-320.png') })
  // Forward to the real server, then lose only its response. The UI must retain
  // the exact intent and recover the committed assignment without a second seat.
  let first = true
  await page.route(`**${requestPath}/assign-group`, async (route) => {
    if (!first || route.request().method() !== 'POST') return route.continue()
    first = false
    const response = await route.fetch()
    expect(response.status()).toBe(201)
    await route.abort('failed')
  })
  await assignment.getByRole('button', { name: 'تأكيد المجموعة وحجز المقعد', exact: true }).click()
  await expect(
    assignment.getByRole('button', { name: 'التحقق من تحديد المجموعة', exact: true }),
  ).toBeVisible()
  await expect(assignment.getByLabel(/^مجموعة الحضور/)).toBeDisabled()
  const recovering = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === `${requestPath}/assign-group` &&
      r.request().method() === 'POST',
  )
  await assignment.getByRole('button', { name: 'التحقق من تحديد المجموعة', exact: true }).click()
  const recoveredHttp = await recovering
  expect(recoveredHttp.status()).toBe(200)
  const assigned = (await recoveredHttp.json()) as ServiceRequestDetail & { replayed: boolean }
  expect(assigned.replayed).toBe(true)
  expect(assigned.current).toEqual(saved.current)
  expect(assigned.enrollment?.id).toBe(pending.enrollment!.id)
  expect(assigned.enrollment?.groupId).toBeNull()
  expect(assigned.invoiceIssue?.id).toBe(issued.id)
  expect(assigned.invoiceIssue?.invoices).toHaveLength(1)
  expect(assigned.invoiceIssue?.totalMinor).toBe(10000)
  expect(assigned.groupAssignment).toMatchObject({
    groupId: destination.id,
    groupName: destination.name,
    startsOn: today,
    endsOn,
    capacity: 1,
  })
  expect(assigned.states.seat).toBe('reserved')
  await expect(assignment).toHaveCount(0)
  await page.unroute(`**${requestPath}/assign-group`)
  await expect(
    page.getByRole('heading', { name: 'سجل تحديد مجموعة الحضور', exact: true }),
  ).toBeVisible()
  await expect(page.getByText('المقعد: محجوز', { exact: true })).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'تحديد المجموعة وحجز المقعد', exact: true }),
  ).toHaveCount(0)
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
  await page.screenshot({
    path: testInfo.outputPath('service-group-assigned-320.png'),
    fullPage: true,
  })
  const learnerDetail = await (
    await page.request.get(`/api/learners/${learner.id}`, { headers })
  ).json()
  expect(learnerDetail.nurseryEnrollment).toBeNull()
  await distributeRegistrations()
  await expect(summary).toHaveCount(0, { timeout: 12000 })
  await parent.getByRole('link', { name: 'العودة للإشعارات' }).click()
  await parent.getByLabel('النوع', { exact: true }).selectOption('registrations')
  await parent
    .locator('li')
    .filter({ has: parent.getByText(learnerName, { exact: true }) })
    .getByRole('button', { name: 'تفاصيل التسجيل' })
    .click()
  await expect(summary).toContainText(destination.name)
  await expect(summary.getByRole('status')).toHaveCount(0)
  expect(
    await parent.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
  await parent.screenshot({
    path: testInfo.outputPath('registration-assigned-320.png'),
    fullPage: true,
  })
  expect(
    (
      await page.request.put(familyPath, {
        headers,
        data: { ...familyGrant, expectedRevision: '1', active: false, scopes: [] },
      })
    ).ok(),
  ).toBe(true)
  await expect(summary).toHaveCount(0, { timeout: 12000 })
  await familyContext.close()
  // A second learner's ordinary request observes the same single occupied
  // destination seat, including the first assignment recovered above.
  const probeLearnerHttp = await page.request.post('/api/learners', {
    headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() },
    data: { name: 'متعلم فحص المكان المتبقي', dob: '2019-01-01', registrationBranchId: branch.id },
  })
  expect(probeLearnerHttp.status()).toBe(201)
  const probeLearner = (await probeLearnerHttp.json()) as { id: string }
  const probeBase = `/api/learners/${probeLearner.id}/service-requests`
  const probeCreated = await page.request.post(probeBase, {
    headers,
    data: {
      requestKey: crypto.randomUUID(),
      serviceId: service.id,
      branchId: branch.id,
      reason: 'فحص السعة المشتركة',
    },
  })
  expect(probeCreated.status()).toBe(201)
  const probe = (await probeCreated.json()) as ServiceRequestDetail
  const probeSaved = await page.request.put(`${probeBase}/${probe.request.id}`, {
    headers,
    data: {
      expectedRevision: probe.revision,
      groupId: destination.id,
      policyId: policy.policy.id,
      policyVersionId: policy.version.id,
      offerVersionId: destination.version.id,
      levelName: destination.version.definition.levelName,
      startsOn: today,
      endsOn,
      agreement: destination.version.definition.agreement,
      reason: 'استعلام عن آخر مكان',
    },
  })
  expect(probeSaved.status()).toBe(200)
  const occupied = (await probeSaved.json()) as ServiceRequestDetail
  expect(occupied.confirmation).toMatchObject({ occupied: 1, available: 0, capacity: 1 })
  expect(occupied.confirmation.blockers).toContain('group_full')
  const financialBefore = (await (
    await page.request.get(requestPath, { headers })
  ).json()) as ServiceRequestDetail
  const lifecycle = page.locator('[data-service-lifecycle]')
  await lifecycle
    .getByRole('button', { name: 'إلغاء أو إنهاء أو نقل الاشتراك', exact: true })
    .click()
  const change = page.getByRole('dialog', { name: 'مراجعة إجراء الاشتراك', exact: true })
  await change.getByLabel('الإجراء', { exact: true }).selectOption('transfer')
  await change.getByLabel(/^أول يوم في المجموعة الجديدة/).fill(today, { timeout: 15000 })
  await change.getByLabel(/^المجموعة الجديدة/).selectOption(source.id, { timeout: 15000 })
  await change
    .getByLabel(/^سبب الإجراء/)
    .fill('نقل المجموعة مع الحفاظ على السعر المسدد', { timeout: 15000 })
  await change.getByRole('button', { name: 'معاينة أثر الإجراء', exact: true }).click()
  await expect(change).toContainText('الفواتير الصادرة:')
  await change.getByRole('button', { name: 'تأكيد إجراء الاشتراك', exact: true }).click()
  await expect(change).not.toBeVisible()
  await expect(lifecycle).toContainText(source.name)
  const moved = (await (
    await page.request.get(requestPath, { headers })
  ).json()) as ServiceRequestDetail
  expect(moved.lifecycle?.groupId).toBe(source.id)
  expect(moved.current.agreement).toEqual(financialBefore.current.agreement)
  expect(moved.invoiceIssue).toEqual(financialBefore.invoiceIssue)
  await lifecycle
    .getByRole('button', { name: 'إلغاء أو إنهاء أو نقل الاشتراك', exact: true })
    .click()
  await change.getByLabel('الإجراء', { exact: true }).selectOption('terminate')
  await change.getByLabel(/^أول يوم لإيقاف الاستفادة/).fill(today, { timeout: 15000 })
  await change
    .getByLabel(/^سبب الإجراء/)
    .fill('إنهاء الاستفادة والتسوية يراجعها المحاسب', { timeout: 15000 })
  await change.getByRole('button', { name: 'معاينة أثر الإجراء', exact: true }).click()
  await change.getByRole('button', { name: 'تأكيد إجراء الاشتراك', exact: true }).click()
  await expect(change).not.toBeVisible()
  await expect(lifecycle).toContainText('اشتراك منتهٍ')
  const ended = (await (
    await page.request.get(requestPath, { headers })
  ).json()) as ServiceRequestDetail
  expect(ended.invoiceIssue).toEqual(financialBefore.invoiceIssue)
  await page.screenshot({ path: testInfo.outputPath('subscription-ended.png'), fullPage: true })
})
