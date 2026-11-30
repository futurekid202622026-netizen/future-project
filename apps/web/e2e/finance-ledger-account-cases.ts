import { expect, type Page, type TestInfo } from '@playwright/test'
import { accounts, signIn } from './helpers'
import type { ServiceRequestDetail, FinanceLedgerAccount, ServiceInvoiceIssue } from '@fk/shared'
export async function exerciseFinanceLedgerAccount(
  page: Page,
  testInfo: TestInfo,
  p: {
    requestPath: string
    learnerId: string
    branchId: string
    headers: Record<string, string>
    dueOn: string
  },
) {
  await page.goto(`/app/learners/${p.learnerId}/service-requests`)
  await page.getByRole('button', { name: 'عرض الطلب والاتفاق', exact: true }).click()
  const before = (await (
    await page.request.get(p.requestPath, { headers: p.headers })
  ).json()) as ServiceRequestDetail
  await page.getByRole('button', { name: 'فتح حساب مالي للخدمة', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'فتح حساب مالي للخدمة', exact: true })
  await expect(dialog).toContainText('لا يصدر فاتورة')
  await dialog.getByLabel(/^سبب التغيير/).fill('فتح الحساب دون مديونية')
  const opening = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === '/api/finance/ledger-accounts/from-request' &&
      r.request().method() === 'POST',
  )
  await dialog.getByRole('button', { name: 'فتح الحساب دون فاتورة', exact: true }).click()
  const response = await opening
  expect(response.status()).toBe(201)
  const opened = (await response.json()) as { account: FinanceLedgerAccount }
  await expect(dialog).toHaveCount(0)
  await page.getByRole('link', { name: 'عرض الحساب المالي للخدمة', exact: true }).click()
  await expect(page.getByText('لم تصدر فواتير لهذا الحساب.', { exact: true })).toBeVisible()
  await expect(page.getByText('لا توجد دفعات لهذا الحساب.', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'تحصيل الفاتورة', exact: true })).toHaveCount(0)
  const after = (await (
    await page.request.get(p.requestPath, { headers: p.headers })
  ).json()) as ServiceRequestDetail
  expect(after.current).toEqual(before.current)
  expect(after.states).toEqual(before.states)
  expect(after.financeAccountId).toBe(opened.account.id)
  // Prepare a real legacy invoice so the accountant also verifies collection
  // through the new per-service context without changing existing receipt IDs.
  const children = (
    await (
      await page.request.get(`/api/finance/students?branchId=${p.branchId}`, { headers: p.headers })
    ).json()
  ).items as { id: string }[]
  expect(children.length).toBeGreaterThan(0)
  const invoiceResponse = await page.request.post('/api/finance/invoices', {
    headers: p.headers,
    data: {
      studentId: children[0]!.id,
      feeType: 'other',
      description: `فاتورة ربط ${Date.now()}`,
      amountMinor: 10000,
      dueOn: p.dueOn,
    },
  })
  expect(invoiceResponse.status()).toBe(201)
  const invoice = (await invoiceResponse.json()) as { id: string }
  const list = (
    await (
      await page.request.get(`/api/finance/ledger-accounts?kind=nursery&branchId=${p.branchId}`, {
        headers: p.headers,
      })
    ).json()
  ).items as FinanceLedgerAccount[]
  const nursery = list.find((a) => a.learnerId === children[0]!.id)!
  expect(nursery).toBeTruthy()
  const context = await page
    .context()
    .browser()!
    .newContext({
      baseURL: 'http://localhost:3300',
      locale: 'ar-EG',
      timezoneId: 'Africa/Cairo',
      viewport: { width: 320, height: 740 },
    })
  try {
    const cashier = await context.newPage()
    await signIn(cashier, accounts.accountant, /\/app$/)
    const privateCalls: string[] = []
    cashier.on('request', (r) => {
      const path = new URL(r.url()).pathname
      if (path.startsWith('/api/learners/') || path.startsWith('/api/students/'))
        privateCalls.push(path)
    })
    await cashier.goto('/app/finance?tab=ledger-accounts')
    await cashier.getByLabel('نوع الحساب', { exact: true }).selectOption('service')
    await cashier.getByLabel('بحث حساب الخدمة', { exact: true }).fill(opened.account.learnerName!)
    await cashier.getByRole('link', { name: 'عرض كشف حساب الخدمة', exact: true }).click()
    await expect(cashier).toHaveURL(new RegExp(`/ledger-accounts/${opened.account.id}$`))
    await expect(cashier.getByText('لم تصدر فواتير لهذا الحساب.', { exact: true })).toBeVisible()
    expect(
      await cashier.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1)
    await cashier.screenshot({
      path: testInfo.outputPath('service-ledger-account-320.png'),
      fullPage: true,
    })
    // Issue from the real administrator's saved agreement, then collect only
    // through the cashier's financial view of the external learner.
    await page.goto(`/app/learners/${p.learnerId}/service-requests`)
    await page.getByRole('button', { name: 'عرض الطلب والاتفاق', exact: true }).click()
    await page.getByRole('button', { name: 'إصدار فاتورة الاشتراك', exact: true }).click()
    const issueDialog = page.getByRole('dialog', { name: 'إصدار فاتورة الاشتراك', exact: true })
    const issueButton = issueDialog.getByRole('button', { name: 'إصدار الفاتورة', exact: true })
    await expect(issueButton).toBeDisabled()
    await issueDialog.getByLabel(/^تاريخ استحقاق الفاتورة/).fill(p.dueOn)
    await expect(issueButton).toBeEnabled()
    await expect(issueDialog.getByLabel(/^سبب إصدار الفاتورة/)).not.toBeVisible()
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1)
    await page.screenshot({
      path: testInfo.outputPath('service-invoice-review-320.png'),
      fullPage: true,
    })
    const issuedResponse = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === '/api/finance/service-invoices/from-request' &&
        r.request().method() === 'POST',
    )
    await issueButton.click()
    const issuedHttp = await issuedResponse
    expect(issuedHttp.status()).toBe(201)
    const issued = (await issuedHttp.json()).issue as ServiceInvoiceIssue
    expect(issued.accountId).toBe(opened.account.id)
    expect(issued.invoices).toHaveLength(1)
    expect(issued.totalMinor).toBe(10000)
    const repeated = await page.request.post('/api/finance/service-invoices/from-request', {
      headers: p.headers,
      data: issuedHttp.request().postDataJSON(),
    })
    expect(repeated.status()).toBe(200)
    expect((await repeated.json()).issue.id).toBe(issued.id)
    await expect(issueDialog).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'استكمال طلب الخدمة', exact: true })).toHaveCount(
      0,
    )
    await expect(
      page.getByRole('button', { name: 'إصدار فاتورة الاشتراك', exact: true }),
    ).toHaveCount(0)
    const billed = (await (
      await page.request.get(p.requestPath, { headers: p.headers })
    ).json()) as ServiceRequestDetail
    expect(billed.current).toEqual(before.current)
    expect(billed.states).toEqual({ registration: 'draft', seat: 'unreserved', payment: 'unpaid' })
    expect(billed.confirmation.eligible).toBe(false)
    expect(billed.confirmation.blockers).toContain('payment_required')
    await expect(
      page.getByRole('button', { name: 'تأكيد التسجيل وحجز المقعد', exact: true }),
    ).toBeDisabled()
    expect(
      (
        await (
          await page.request.get(`/api/learners/${p.learnerId}`, { headers: p.headers })
        ).json()
      ).nurseryEnrollment,
    ).toBeNull()
    await cashier.reload()
    await expect(cashier.getByRole('button', { name: 'تحصيل الفاتورة', exact: true })).toHaveCount(
      1,
    )
    await cashier.getByRole('button', { name: 'تحصيل الفاتورة', exact: true }).click()
    const serviceCollect = cashier.getByRole('dialog', { name: 'تحصيل الفاتورة', exact: true })
    await expect(serviceCollect).toContainText(opened.account.learnerName!)
    await expect(serviceCollect).toContainText(opened.account.serviceName)
    await serviceCollect.getByLabel(/^المبلغ المستلم/).fill('100.00')
    const serviceCollected = cashier.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/finance/invoices/${issued.invoices[0]!.id}/collect` &&
        r.request().method() === 'POST',
    )
    await serviceCollect.getByRole('button', { name: 'تأكيد التحصيل', exact: true }).click()
    const servicePaymentHttp = await serviceCollected
    expect(servicePaymentHttp.status()).toBe(201)
    const servicePayment = (await servicePaymentHttp.json()) as {
      id: string
      studentId: string | null
      learnerId: string
      serviceAccountId: string
    }
    expect(servicePayment.studentId).toBeNull()
    expect(servicePayment.learnerId).toBe(p.learnerId)
    expect(servicePayment.serviceAccountId).toBe(opened.account.id)
    await expect(serviceCollect).toHaveCount(0)
    await cashier.locator(`a[href='/app/finance/receipts/${servicePayment.id}']`).click()
    await expect(cashier.getByRole('button', { name: 'طباعة الإيصال', exact: true })).toBeVisible()
    const paper = cashier.locator('[data-fk-receipt]')
    await expect(paper).toContainText(opened.account.learnerName!)
    await expect(paper).toContainText(opened.account.serviceName)
    await expect(paper).not.toContainText('إيراد عام')
    expect(
      await cashier.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1)
    await cashier.screenshot({
      path: testInfo.outputPath('service-invoice-receipt-320.png'),
      fullPage: true,
    })
    const settled = (await (
      await page.request.get(p.requestPath, { headers: p.headers })
    ).json()) as ServiceRequestDetail
    expect(settled.states).toEqual({ registration: 'draft', seat: 'unreserved', payment: 'paid' })
    expect(settled.invoiceIssue?.outstandingMinor).toBe(0)
    expect(settled.invoiceIssue?.invoices).toHaveLength(1)
    expect(privateCalls).toEqual([])
    await page.goto(`/app/learners/${p.learnerId}/service-requests`)
    await page.getByRole('button', { name: 'عرض الطلب والاتفاق', exact: true }).click()
    const confirmButton = page.getByRole('button', {
      name: 'تأكيد التسجيل وحجز المقعد',
      exact: true,
    })
    await expect(confirmButton).toBeEnabled()
    await confirmButton.click()
    const confirmDialog = page.getByRole('dialog', {
      name: 'تأكيد التسجيل وحجز المقعد',
      exact: true,
    })
    await expect(confirmDialog).toContainText('كامل مبلغ الاشتراك')
    await expect(confirmDialog.getByLabel(/^سبب تأكيد التسجيل/)).not.toBeVisible()
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1)
    await page.screenshot({
      path: testInfo.outputPath('service-enrollment-confirmation-320.png'),
      fullPage: true,
    })
    const confirming = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `${p.requestPath}/confirm` && r.request().method() === 'POST',
    )
    await confirmDialog.getByRole('button', { name: 'تأكيد التسجيل', exact: true }).click()
    const confirmationHttp = await confirming
    expect(confirmationHttp.status()).toBe(201)
    const confirmed = (await confirmationHttp.json()) as ServiceRequestDetail
    expect(confirmed.enrollment?.id).toBeTruthy()
    expect(confirmed.states).toEqual({
      registration: 'confirmed',
      seat: 'reserved',
      payment: 'paid',
    })
    expect(confirmed.current).toEqual(before.current)
    const retryConfirmation = await page.request.post(`${p.requestPath}/confirm`, {
      headers: p.headers,
      data: confirmationHttp.request().postDataJSON(),
    })
    expect(retryConfirmation.status()).toBe(200)
    expect((await retryConfirmation.json()).enrollment.id).toBe(confirmed.enrollment!.id)
    await expect(confirmDialog).toHaveCount(0)
    await expect(page.getByText('التسجيل: مؤكد', { exact: true })).toBeVisible()
    await expect(page.getByText('المقعد: محجوز', { exact: true })).toBeVisible()
    await expect(
      page.getByRole('heading', { name: 'سجل تأكيد التسجيل', exact: true }),
    ).toBeVisible()
    await expect(confirmButton).toHaveCount(0)
    await page.screenshot({
      path: testInfo.outputPath('service-enrollment-confirmed-320.png'),
      fullPage: true,
    })
    const refund = await page.request.post(`/api/finance/payments/${servicePayment.id}/reverse`, {
      headers: p.headers,
      data: { amountMinor: 1000, reason: 'تصحيح بعد تأكيد التسجيل' },
    })
    expect(refund.status()).toBe(201)
    await page.reload()
    await page.getByRole('button', { name: 'عرض الطلب والاتفاق', exact: true }).click()
    await expect(
      page.getByRole('status').filter({ hasText: 'يحتاج السداد إلى متابعة' }),
    ).toBeVisible()
    const followedUp = (await (
      await page.request.get(p.requestPath, { headers: p.headers })
    ).json()) as ServiceRequestDetail
    expect(followedUp.enrollment?.id).toBe(confirmed.enrollment!.id)
    expect(followedUp.states).toEqual({
      registration: 'confirmed',
      seat: 'reserved',
      payment: 'partial',
    })
    expect(followedUp.confirmation.paymentFollowup).toBe(true)
    expect(privateCalls).toEqual([])
    await cashier.goto(`/app/finance/ledger-accounts/${nursery.id}`)
    const row = cashier
      .locator('div')
      .filter({ has: cashier.getByText(new RegExp(`فاتورة ربط`)) })
      .filter({ has: cashier.getByRole('button', { name: 'تحصيل الفاتورة', exact: true }) })
      .last()
    await row.getByRole('button', { name: 'تحصيل الفاتورة', exact: true }).click()
    const collect = cashier.getByRole('dialog', { name: 'تحصيل الفاتورة', exact: true })
    await collect.getByLabel(/^المبلغ المستلم/).fill('100.00')
    const posted = cashier.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/finance/invoices/${invoice.id}/collect` &&
        r.request().method() === 'POST',
    )
    await collect.getByRole('button', { name: 'تأكيد التحصيل', exact: true }).click()
    const collected = await posted
    expect(collected.status()).toBe(201)
    const receipt = (await collected.json()) as { id: string }
    await expect(collect).toHaveCount(0)
    await expect(cashier.locator(`a[href='/app/finance/receipts/${receipt.id}']`)).toBeVisible()
    await cashier.locator(`a[href='/app/finance/receipts/${receipt.id}']`).click()
    await expect(cashier.getByRole('button', { name: /طباعة/ })).toBeVisible()
    expect(privateCalls).toEqual([])
  } finally {
    await context.close()
  }
}
