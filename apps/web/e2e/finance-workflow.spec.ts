import type { Locator, Page, Request, Route } from '@playwright/test'
import { expectFinancialAccessibility } from './finance-accessibility'
import { expect, test } from './fixtures'
import { accounts, expectToast, signIn } from './helpers'
import { financeInvoicePair } from './finance-test-data'

type Invoice = {
  id: string
  studentId: string
  studentName: string
  branchId: string
  feeType: string
  description: string
  dueOn: string
  billedMinor: number
  paidMinor: number
  outstandingMinor: number
  status: string
}

async function accountant(page: Page) {
  const visited: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/'))
      visited.push(new URL(request.url()).pathname)
  })
  await signIn(page, accounts.accountant, /\/app$/)
  const first = page.waitForRequest(
    (request) => new URL(request.url()).pathname === '/api/finance/invoices',
  )
  await page.goto('/app/finance?tab=invoices')
  const auth = (await first).headers()['authorization']
  expect(auth).toMatch(/^Bearer /)
  const headers = { Authorization: auth! }
  const me = await page.request.get('/api/auth/me', { headers })
  expect(me.status()).toBe(200)
  const profile = (await me.json()) as { role: string; permissions: string[] }
  expect(profile.role).toBe('accountant')
  expect(profile.permissions).not.toContain('students')
  expect(profile.permissions).toContain('finance.collect')
  await expect(page.getByRole('button', { name: 'فواتير الشهر', exact: true })).toHaveCount(0)
  await expect(
    page.getByRole('navigation').first().getByRole('link', { name: 'الطلاب', exact: true }),
  ).toHaveCount(0)
  return { headers, visited }
}

async function realPair(page: Page, headers: { Authorization: string }) {
  const response = await page.request.get('/api/finance/invoices?limit=100', { headers })
  expect(response.status()).toBe(200)
  const { items } = (await response.json()) as { items: Invoice[] }
  const child = items[0]
  expect(child).toBeTruthy()
  const pair = await financeInvoicePair(child!.studentId, child!.branchId)
  await page.reload()
  const row = invoiceEntry(page, pair.selectedDescription)
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: 'تحصيل', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'تحصيل الفاتورة', exact: true })
  await expect(
    dialog.getByRole('textbox', { name: 'المبلغ المستلم (ج.م)', exact: true }),
  ).toHaveValue('500')
  await expect(dialog.getByText(/توجد فواتير أقدم غير مسددة/)).toBeVisible()
  return { ...pair, child: child!, dialog }
}

function invoiceEntry(page: Page, description: string) {
  return page.getByRole('row').or(page.getByRole('listitem')).filter({ hasText: description })
}

async function fiveClicks(button: Locator) {
  await button.evaluate((element) => {
    for (let n = 0; n < 5; n++) (element as HTMLButtonElement).click()
  })
}

test('accountant collects the selected invoice directly, preserves older debt and reprints without another payment', async ({
  page,
  isMobile,
}, info) => {
  test.setTimeout(120_000)
  if (isMobile) await page.setViewportSize({ width: 320, height: 900 })
  const { headers, visited } = await accountant(page)
  const pair = await realPair(page, headers)
  const posts: Request[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/collect'))
      posts.push(request)
  })
  await pair.dialog.getByRole('textbox', { name: 'المبلغ المستلم (ج.م)', exact: true }).fill('100')
  const confirmCollection = pair.dialog.getByRole('button', { name: 'تأكيد التحصيل', exact: true })
  await expect(confirmCollection).toBeInViewport({ ratio: 0.9 })
  const note = pair.dialog.getByLabel('ملاحظة', { exact: true })
  await note.fill('قبول قبض جزئي من الحسابات')
  await note.scrollIntoViewIfNeeded()
  await expect(note).toBeInViewport({ ratio: 0.9 })
  await expect(confirmCollection).toBeInViewport({ ratio: 0.9 })
  const noteBox = (await note.boundingBox())!
  expect(noteBox.y + noteBox.height).toBeLessThanOrEqual((await confirmCollection.boundingBox())!.y)
  await pair.dialog.screenshot({ path: info.outputPath('partial-collection.png') })
  const recorded = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `/api/finance/invoices/${pair.selectedId}/collect` &&
      response.status() === 201,
  )
  await fiveClicks(confirmCollection)
  const payment = (await (await recorded).json()) as {
    id: string
    allocations: { invoiceId: string; amountMinor: number }[]
  }
  await expect(page).toHaveURL(new RegExp(`/app/finance/receipts/${payment.id}$`))
  await expect(page.getByRole('heading', { name: 'إيصال التحصيل', exact: true })).toBeVisible()
  await expect(page.locator('[data-fk-receipt]')).toContainText(pair.child.studentName)
  await expectFinancialAccessibility(page)
  expect(payment.allocations).toEqual([
    expect.objectContaining({ invoiceId: pair.selectedId, amountMinor: 10_000 }),
  ])
  expect(posts).toHaveLength(1)
  const older = (await (
    await page.request.get(`/api/finance/invoices/${pair.olderId}`, { headers })
  ).json()) as Invoice
  const selected = (await (
    await page.request.get(`/api/finance/invoices/${pair.selectedId}`, { headers })
  ).json()) as Invoice
  expect(older.outstandingMinor).toBe(30_000)
  expect(older.paidMinor).toBe(0)
  expect(selected.outstandingMinor).toBe(40_000)
  expect(selected.paidMinor).toBe(10_000)

  // Read-only receipt reload and printing must never submit a financial command.
  await page.reload()
  const print = page.getByRole('button', { name: 'طباعة الإيصال', exact: true })
  await expect(print).toBeEnabled()
  await page.evaluate(() => {
    const state = window as Window & { __financePrints?: number }
    state.__financePrints = 0
    window.print = () => {
      state.__financePrints = (state.__financePrints ?? 0) + 1
    }
  })
  const receiptRead = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `/api/finance/payments/${payment.id}/receipt` &&
      response.status() === 200,
  )
  await print.click()
  await receiptRead
  await expect
    .poll(() =>
      page.evaluate(() => (window as Window & { __financePrints?: number }).__financePrints),
    )
    .toBe(1)
  expect(posts).toHaveLength(1)
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('[data-fk-receipt]')).toBeVisible()
  await expect(print).toBeHidden()
  await page.screenshot({ path: info.outputPath('receipt-print-layout.png'), fullPage: true })
  await page.emulateMedia({ media: 'screen' })

  await page.goto(`/app/finance/accounts/${pair.child.studentId}`)
  await expect(page.getByRole('heading', { name: 'كشف الحساب المالي', exact: true })).toBeVisible()
  await expect(
    invoiceEntry(page, pair.selectedDescription).getByText('مدفوع جزئيًا', { exact: true }),
  ).toBeVisible()
  await expect(page.getByRole('tab', { name: 'الصحة', exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'أولياء الأمور', exact: true })).toHaveCount(0)
  await expectFinancialAccessibility(page)
  await page.goto('/app/finance?tab=invoices')
  await invoiceEntry(page, pair.selectedDescription)
    .getByRole('button', { name: 'تحصيل', exact: true })
    .click()
  const balanceDialog = page.getByRole('dialog', { name: 'تحصيل الفاتورة', exact: true })
  await expect(
    balanceDialog.getByRole('textbox', { name: 'المبلغ المستلم (ج.م)', exact: true }),
  ).toHaveValue('400')
  const balanceRecorded = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `/api/finance/invoices/${pair.selectedId}/collect` &&
      response.request().method() === 'POST',
  )
  await balanceDialog.getByRole('button', { name: 'تأكيد التحصيل', exact: true }).click()
  const balanceResponse = await balanceRecorded
  expect(balanceResponse.status()).toBe(201)
  const finalPayment = (await balanceResponse.json()) as { id: string }
  expect(finalPayment.id).not.toBe(payment.id)
  await expect(page).toHaveURL(new RegExp(`/app/finance/receipts/${finalPayment.id}$`))
  await expect(page.locator('[data-fk-receipt]')).toContainText(pair.child.studentName)
  const settled = await page.request.get(`/api/finance/invoices/${pair.selectedId}`, { headers })
  expect(settled.status()).toBe(200)
  expect(await settled.json()).toMatchObject({
    paidMinor: 50_000,
    outstandingMinor: 0,
    status: 'paid',
  })
  const remainingOlderDebt = await page.request.get(`/api/finance/invoices/${pair.olderId}`, {
    headers,
  })
  expect(remainingOlderDebt.status()).toBe(200)
  expect(await remainingOlderDebt.json()).toMatchObject({ paidMinor: 0, outstandingMinor: 30_000 })
  expect(posts).toHaveLength(2)
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
  expect(visited.filter((url) => /^\/api\/students(?:\/|$)/.test(url))).toEqual([])
  const denied = await page.request.get(`/api/students/${pair.child.studentId}`, { headers })
  expect(denied.status()).toBe(403)
  expect(await denied.text()).not.toMatch(/"dob"|"address"|"guardians"|"health"/)
})

test('financial account search traverses an opaque cursor to the last row without student-profile requests', async ({
  page,
}) => {
  const { visited } = await accountant(page)
  const requests: URL[] = []
  await page.route('**/api/finance/students?*', async (route) => {
    const url = new URL(route.request().url())
    requests.push(url)
    const offset = url.searchParams.get('cursor') === 'finance-page-2' ? 30 : 0
    const items = Array.from({ length: offset ? 1 : 30 }, (_, index) => ({
      id: `00000000-0000-4000-8000-${String(offset + index + 1).padStart(12, '0')}`,
      name: `حساب اختبار ${offset + index + 1}`,
      branchId: '00000000-0000-4000-8000-000000009000',
      branchName: 'فرع اختبار الحسابات',
      code: `ST-${String(offset + index + 1).padStart(12, '0')}`,
    }))
    await route.fulfill({ json: { items, nextCursor: offset ? null : 'finance-page-2' } })
  })
  await page.goto('/app/finance?tab=accounts')
  await page.getByLabel('بحث حساب مالي', { exact: true }).fill('حساب')
  await expect.poll(() => requests.some((url) => url.searchParams.get('q') === 'حساب')).toBe(true)
  await page.getByRole('button', { name: 'عرض المزيد', exact: true }).click()
  const last = page.getByRole('link', { name: 'حساب اختبار 31', exact: true })
  await expect(last).toBeVisible()
  const financialAccountURL = new URL((await last.getAttribute('href'))!, page.url())
  expect(financialAccountURL.pathname).toBe(
    '/app/finance/accounts/00000000-0000-4000-8000-000000000031',
  )
  const returnTo = new URL(financialAccountURL.searchParams.get('returnTo')!, page.url())
  expect(returnTo.pathname).toBe('/app/finance')
  expect([...returnTo.searchParams]).toEqual([
    ['tab', 'accounts'],
    ['q', 'حساب'],
  ])
  expect(
    requests.some(
      (url) =>
        url.searchParams.get('q') === 'حساب' && url.searchParams.get('cursor') === 'finance-page-2',
    ),
  ).toBe(true)
  expect(visited.filter((url) => /^\/api\/students(?:\/|$)/.test(url))).toEqual([])
})

const fakeInvoice: Invoice = {
  id: '00000000-0000-4000-8000-00000000fc01',
  studentId: '00000000-0000-4000-8000-00000000fc02',
  studentName: 'طفل قبول الحسابات',
  branchId: '00000000-0000-4000-8000-00000000fc03',
  feeType: 'tuition',
  description: 'فاتورة فحص تعارض الرصيد',
  dueOn: '2026-10-09',
  billedMinor: 10_000,
  paidMinor: 0,
  outstandingMinor: 10_000,
  status: 'open',
}

function receiptFixture(id: string, invoice: Invoice, amount: number) {
  return {
    receiptId: id,
    paymentId: id,
    organization: { name: 'مؤسسة الاختبار' },
    branch: { id: invoice.branchId, name: 'فرع الاختبار' },
    student: { id: invoice.studentId, name: invoice.studentName, code: 'ST-FINANCE-TEST' },
    paidAt: '2026-10-08T12:00:00Z',
    currency: 'EGP',
    amountMinor: amount,
    method: 'cash',
    incomeType: invoice.feeType,
    reference: '',
    note: '',
    recordedByName: 'محاسب الاختبار',
    reversedMinor: 0,
    reversesPaymentId: null,
    reversals: [],
    allocations: [
      {
        invoiceId: invoice.id,
        feeType: invoice.feeType,
        description: invoice.description,
        dueOn: invoice.dueOn,
        amountMinor: amount,
      },
    ],
  }
}

test('a stale invoice conflict preserves the draft and requires adopting its refreshed balance before another collection', async ({
  page,
}) => {
  await accountant(page)
  const current = { ...fakeInvoice }
  const posts: Request[] = []
  const paymentId = '00000000-0000-4000-8000-00000000fc04'
  await page.route('**/api/finance/**', async (route: Route) => {
    const request = route.request()
    const pathname = new URL(request.url()).pathname
    if (request.method() === 'GET' && pathname === '/api/finance/invoices')
      return route.fulfill({ json: { items: [current], nextCursor: null } })
    if (request.method() === 'GET' && pathname === `/api/finance/invoices/${current.id}`)
      return route.fulfill({ json: current })
    if (request.method() === 'POST' && pathname === `/api/finance/invoices/${current.id}/collect`) {
      posts.push(request)
      if (posts.length === 1) {
        current.outstandingMinor = 8_000
        current.paidMinor = 2_000
        return route.fulfill({
          status: 409,
          json: { error: { code: 'CONFLICT', message: 'Invoice changed before collection' } },
        })
      }
      return route.fulfill({ status: 201, json: { id: paymentId } })
    }
    if (request.method() === 'GET' && pathname === `/api/finance/payments/${paymentId}/receipt`)
      return route.fulfill({ json: receiptFixture(paymentId, current, 2_500) })
    return route.continue()
  })
  await page.goto('/app/finance?tab=invoices')
  await page
    .getByRole('row')
    .filter({ hasText: current.description })
    .getByRole('button', { name: 'تحصيل', exact: true })
    .click()
  const dialog = page.getByRole('dialog', { name: 'تحصيل الفاتورة', exact: true })
  await dialog.getByRole('textbox', { name: 'المبلغ المستلم (ج.م)', exact: true }).fill('25')
  await dialog.getByLabel('طريقة الدفع', { exact: true }).selectOption('transfer')
  await dialog.getByRole('textbox', { name: 'مرجع الدفع', exact: true }).fill('BANK-409')
  await dialog.getByLabel('ملاحظة', { exact: true }).fill('مسودة لا تضيع بعد التعارض')
  await dialog.getByRole('button', { name: 'تأكيد التحصيل', exact: true }).click()
  await expect(dialog.getByText(/تغير رصيد الفاتورة/)).toBeVisible()
  await expect(
    dialog.getByRole('textbox', { name: 'المبلغ المستلم (ج.م)', exact: true }),
  ).toHaveValue('25')
  await expect(dialog.getByRole('textbox', { name: 'مرجع الدفع', exact: true })).toHaveValue(
    'BANK-409',
  )
  await expect(dialog.getByLabel('ملاحظة', { exact: true })).toHaveValue(
    'مسودة لا تضيع بعد التعارض',
  )
  await expect(dialog.getByRole('button', { name: 'تأكيد التحصيل', exact: true })).toBeDisabled()
  const adopt = dialog.getByRole('button', { name: 'اعتماد الرصيد الحالي', exact: true })
  await expect(adopt).toBeEnabled()
  await adopt.click()
  await dialog.getByRole('button', { name: 'تأكيد التحصيل', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/app/finance/receipts/${paymentId}$`))
  expect(posts).toHaveLength(2)
  expect(posts[0]!.postDataJSON()).toMatchObject({
    amountMinor: 2_500,
    expectedOutstandingMinor: 10_000,
  })
  expect(posts[1]!.postDataJSON()).toMatchObject({
    amountMinor: 2_500,
    expectedOutstandingMinor: 8_000,
    method: 'transfer',
    reference: 'BANK-409',
    note: 'مسودة لا تضيع بعد التعارض',
  })
  expect(posts[1]!.headers()['idempotency-key']).not.toBe(posts[0]!.headers()['idempotency-key'])
})

test('a real committed collection followed by a lost response retries the immutable command and creates one receipt', async ({
  page,
}) => {
  const { headers } = await accountant(page)
  const pair = await realPair(page, headers)
  const before = (await (
    await page.request.get(`/api/finance/students/${pair.child.studentId}/statement`, { headers })
  ).json()) as { totals: { paymentCount: number } }
  const attempts: Request[] = []
  let committedId = ''
  await page.route(`**/api/finance/invoices/${pair.selectedId}/collect`, async (route) => {
    attempts.push(route.request())
    const response = await route.fetch()
    expect(response.status()).toBe(201)
    const payment = (await response.json()) as { id: string }
    if (attempts.length === 1) {
      committedId = payment.id
      return route.fulfill({
        status: 503,
        json: { error: { code: 'UNAVAILABLE', message: 'Response lost after commit' } },
      })
    }
    expect(payment.id).toBe(committedId)
    return route.fulfill({ response })
  })
  await pair.dialog.getByRole('textbox', { name: 'المبلغ المستلم (ج.م)', exact: true }).fill('500')
  await pair.dialog.getByLabel('ملاحظة', { exact: true }).fill('الرد انقطع بعد تسجيل الدفعة')
  await fiveClicks(pair.dialog.getByRole('button', { name: 'تأكيد التحصيل', exact: true }))
  await expect(pair.dialog.getByText(/تعذر تأكيد نتيجة التحصيل/)).toBeVisible()
  expect(attempts).toHaveLength(1)
  await expect(
    pair.dialog.getByRole('textbox', { name: 'المبلغ المستلم (ج.م)', exact: true }),
  ).toBeDisabled()
  await expect(pair.dialog.getByRole('textbox', { name: 'مرجع الدفع', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(pair.dialog).toBeVisible()
  await expectToast(page, /انتظر تأكيد نتيجة التحصيل/)
  const changed = (await (
    await page.request.get(`/api/finance/invoices/${pair.selectedId}`, { headers })
  ).json()) as Invoice
  expect(changed.outstandingMinor).toBe(0)
  await fiveClicks(pair.dialog.getByRole('button', { name: 'إعادة تأكيد التحصيل', exact: true }))
  await expect(page).toHaveURL(new RegExp(`/app/finance/receipts/${committedId}$`))
  await expect(page.locator('[data-fk-receipt]')).toContainText(committedId)
  expect(attempts).toHaveLength(2)
  expect(attempts[1]!.headers()['idempotency-key']).toBe(attempts[0]!.headers()['idempotency-key'])
  expect(attempts[1]!.postData()).toBe(attempts[0]!.postData())
  const after = (await (
    await page.request.get(`/api/finance/students/${pair.child.studentId}/statement`, { headers })
  ).json()) as { totals: { paymentCount: number } }
  expect(after.totals.paymentCount).toBe(before.totals.paymentCount + 1)
})

test('invoice read failures and actual offline state block collection until a fresh reconnect read completes', async ({
  page,
}) => {
  await accountant(page)
  let failing = true
  let reads = 0
  const posts: Request[] = []
  let hold = false
  let release = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const id = '00000000-0000-4000-8000-00000000fc05'
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request()
    const pathname = new URL(request.url()).pathname
    if (request.method() === 'GET' && pathname === '/api/finance/invoices')
      return route.fulfill({ json: { items: [fakeInvoice], nextCursor: null } })
    if (request.method() === 'GET' && pathname === `/api/finance/invoices/${fakeInvoice.id}`) {
      reads++
      if (hold) await gate
      return failing
        ? route.fulfill({
            status: 503,
            json: { error: { code: 'UNAVAILABLE', message: 'Balance read failed' } },
          })
        : route.fulfill({ json: fakeInvoice })
    }
    if (
      request.method() === 'POST' &&
      pathname === `/api/finance/invoices/${fakeInvoice.id}/collect`
    ) {
      posts.push(request)
      return route.fulfill({ status: 201, json: { id } })
    }
    if (request.method() === 'GET' && pathname === `/api/finance/payments/${id}/receipt`)
      return route.fulfill({ json: receiptFixture(id, fakeInvoice, 2_500) })
    return route.continue()
  })
  try {
    await page.goto('/app/finance?tab=invoices')
    await page
      .getByRole('row')
      .filter({ hasText: fakeInvoice.description })
      .getByRole('button', { name: 'تحصيل', exact: true })
      .click()
    const dialog = page.getByRole('dialog', { name: 'تحصيل الفاتورة', exact: true })
    await expect(dialog.getByRole('button', { name: 'إعادة المحاولة', exact: true })).toBeEnabled()
    await expect(
      dialog.getByRole('textbox', { name: 'المبلغ المستلم (ج.م)', exact: true }),
    ).toHaveCount(0)
    expect(posts).toHaveLength(0)
    failing = false
    await dialog.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click()
    const amount = dialog.getByRole('textbox', { name: 'المبلغ المستلم (ج.م)', exact: true })
    await expect(amount).toHaveValue('100')
    await amount.fill('25')
    await page.context().setOffline(true)
    await expect(dialog.getByText(/الاتصال غير متاح/)).toBeVisible()
    const confirm = dialog.getByRole('button', { name: 'تأكيد التحصيل', exact: true })
    await expect(confirm).toBeDisabled()
    await fiveClicks(confirm)
    expect(posts).toHaveLength(0)
    hold = true
    const beforeReconnect = reads
    await page.context().setOffline(false)
    await expect.poll(() => reads).toBeGreaterThan(beforeReconnect)
    await expect(confirm).toBeDisabled()
    await expect(amount).toHaveValue('25')
    expect(posts).toHaveLength(0)
    hold = false
    release()
    await expect(confirm).toBeEnabled()
    await confirm.click()
    await expect(page).toHaveURL(new RegExp(`/app/finance/receipts/${id}$`))
    expect(posts).toHaveLength(1)
  } finally {
    release()
    await page.context().setOffline(false)
  }
})

test('invalid JSON after a modeled commit preserves the command even when a fresh balance shows the invoice settled', async ({
  page,
}) => {
  await accountant(page)
  const current = { ...fakeInvoice }
  const attempts: Request[] = []
  const committed = new Set<string>()
  let reads = 0
  const id = '00000000-0000-4000-8000-00000000fc06'
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request()
    const pathname = new URL(request.url()).pathname
    if (request.method() === 'GET' && pathname === '/api/finance/invoices')
      return route.fulfill({ json: { items: [current], nextCursor: null } })
    if (request.method() === 'GET' && pathname === `/api/finance/invoices/${current.id}`) {
      reads++
      return route.fulfill({ json: current })
    }
    if (request.method() === 'POST' && pathname === `/api/finance/invoices/${current.id}/collect`) {
      attempts.push(request)
      committed.add(request.headers()['idempotency-key']!)
      current.outstandingMinor = 0
      current.paidMinor = 10_000
      if (attempts.length === 1)
        return route.fulfill({ status: 201, contentType: 'application/json', body: '{broken' })
      return route.fulfill({ status: 201, json: { id } })
    }
    if (request.method() === 'GET' && pathname === `/api/finance/payments/${id}/receipt`)
      return route.fulfill({ json: receiptFixture(id, current, 10_000) })
    return route.continue()
  })
  try {
    await page.goto('/app/finance?tab=invoices')
    await page
      .getByRole('row')
      .filter({ hasText: current.description })
      .getByRole('button', { name: 'تحصيل', exact: true })
      .click()
    const dialog = page.getByRole('dialog', { name: 'تحصيل الفاتورة', exact: true })
    await expect(
      dialog.getByRole('textbox', { name: 'المبلغ المستلم (ج.م)', exact: true }),
    ).toHaveValue('100')
    await dialog.getByRole('button', { name: 'تأكيد التحصيل', exact: true }).click()
    await expect(dialog.getByText(/تعذر تأكيد نتيجة التحصيل/)).toBeVisible()
    await page.context().setOffline(true)
    await expect(dialog.getByText(/الاتصال غير متاح/)).toBeVisible()
    const beforeReconnect = reads
    await page.context().setOffline(false)
    await expect.poll(() => reads).toBeGreaterThan(beforeReconnect)
    await expect(
      dialog.getByRole('textbox', { name: 'المبلغ المستلم (ج.م)', exact: true }),
    ).toBeDisabled()
    await expect(
      dialog.getByRole('button', { name: 'اعتماد الرصيد الحالي', exact: true }),
    ).toHaveCount(0)
    await dialog.getByRole('button', { name: 'إعادة تأكيد التحصيل', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/app/finance/receipts/${id}$`))
    expect(attempts).toHaveLength(2)
    expect(committed.size).toBe(1)
    expect(attempts[1]!.postData()).toBe(attempts[0]!.postData())
    expect(attempts[1]!.headers()['idempotency-key']).toBe(
      attempts[0]!.headers()['idempotency-key'],
    )
  } finally {
    await page.context().setOffline(false)
  }
})

test('loss of invoice access after an uncertain collection removes sensitive fields and offers a closable recovery message', async ({
  page,
}) => {
  await accountant(page)
  let denied = false
  const attempts: Request[] = []
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request()
    const pathname = new URL(request.url()).pathname
    if (request.method() === 'GET' && pathname === '/api/finance/invoices')
      return route.fulfill({ json: { items: [fakeInvoice], nextCursor: null } })
    if (request.method() === 'GET' && pathname === `/api/finance/invoices/${fakeInvoice.id}`)
      return denied
        ? route.fulfill({
            status: 403,
            json: { error: { code: 'FORBIDDEN', message: 'Invoice access removed' } },
          })
        : route.fulfill({ json: fakeInvoice })
    if (
      request.method() === 'POST' &&
      pathname === `/api/finance/invoices/${fakeInvoice.id}/collect`
    ) {
      attempts.push(request)
      denied = true
      return route.fulfill({
        status: 503,
        json: { error: { code: 'UNAVAILABLE', message: 'Collection outcome unknown' } },
      })
    }
    return route.continue()
  })
  try {
    await page.goto('/app/finance?tab=invoices')
    await page
      .getByRole('row')
      .filter({ hasText: fakeInvoice.description })
      .getByRole('button', { name: 'تحصيل', exact: true })
      .click()
    const dialog = page.getByRole('dialog', { name: 'تحصيل الفاتورة', exact: true })
    await expect(dialog.getByRole('button', { name: 'تأكيد التحصيل', exact: true })).toBeEnabled()
    await dialog.getByRole('button', { name: 'تأكيد التحصيل', exact: true }).click()
    await expect(dialog.getByText(/تعذر تأكيد نتيجة التحصيل/)).toBeVisible()
    await page.context().setOffline(true)
    await expect(dialog.getByText(/الاتصال غير متاح/)).toBeVisible()
    const lost = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === `/api/finance/invoices/${fakeInvoice.id}` &&
        response.status() === 403,
    )
    await page.context().setOffline(false)
    await lost
    await expect(dialog.getByText(/راجع سجل المدفوعات مع المسؤول/)).toBeVisible()
    await expect(
      dialog.getByRole('textbox', { name: 'المبلغ المستلم (ج.م)', exact: true }),
    ).toHaveCount(0)
    await expect(dialog.getByText(fakeInvoice.studentName, { exact: true })).toHaveCount(0)
    await expect(
      dialog.getByRole('button', { name: 'إعادة تأكيد التحصيل', exact: true }),
    ).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    expect(attempts).toHaveLength(1)
  } finally {
    await page.context().setOffline(false)
  }
})

test('a denied retry after a modeled commit keeps the original result uncertain and offers ledger review rather than a new collection', async ({
  page,
}) => {
  await accountant(page)
  const attempts: Request[] = []
  const committed = new Set<string>()
  let reads = 0
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request()
    const pathname = new URL(request.url()).pathname
    if (request.method() === 'GET' && pathname === '/api/finance/invoices')
      return route.fulfill({ json: { items: [fakeInvoice], nextCursor: null } })
    if (request.method() === 'GET' && pathname === `/api/finance/invoices/${fakeInvoice.id}`) {
      reads++
      return route.fulfill({ json: fakeInvoice })
    }
    if (
      request.method() === 'POST' &&
      pathname === `/api/finance/invoices/${fakeInvoice.id}/collect`
    ) {
      attempts.push(request)
      if (attempts.length === 1) {
        committed.add(request.headers()['idempotency-key']!)
        return route.fulfill({
          status: 503,
          json: { error: { code: 'UNAVAILABLE', message: 'Response lost after modeled commit' } },
        })
      }
      // Authorization can reject the replay before idempotency looks up its committed result.
      return route.fulfill({
        status: 403,
        json: {
          error: { code: 'FORBIDDEN', message: 'Collection capability removed before replay' },
        },
      })
    }
    return route.continue()
  })
  await page.goto('/app/finance?tab=invoices')
  await page
    .getByRole('row')
    .filter({ hasText: fakeInvoice.description })
    .getByRole('button', { name: 'تحصيل', exact: true })
    .click()
  const dialog = page.getByRole('dialog', { name: 'تحصيل الفاتورة', exact: true })
  await dialog.getByRole('textbox', { name: 'المبلغ المستلم (ج.م)', exact: true }).fill('25')
  await dialog.getByLabel('ملاحظة', { exact: true }).fill('النتيجة الأصلية لم تتأكد')
  await dialog.getByRole('button', { name: 'تأكيد التحصيل', exact: true }).click()
  await expect(dialog.getByText(/تعذر تأكيد نتيجة التحصيل/)).toBeVisible()
  await dialog.getByRole('button', { name: 'إعادة تأكيد التحصيل', exact: true }).click()
  await expect(dialog.getByText(/راجع سجل المدفوعات مع المسؤول/)).toBeVisible()
  await expect(dialog.getByText(/يمكنك إغلاق النافذة/)).toBeVisible()
  await expect(dialog.getByText(fakeInvoice.studentName, { exact: true })).toHaveCount(0)
  await expect(
    dialog.getByRole('textbox', { name: 'المبلغ المستلم (ج.م)', exact: true }),
  ).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'تأكيد التحصيل', exact: true })).toHaveCount(0)
  await expect(
    dialog.getByRole('button', { name: 'إعادة تأكيد التحصيل', exact: true }),
  ).toHaveCount(0)
  expect(reads).toBeGreaterThan(0)
  expect(attempts).toHaveLength(2)
  expect(attempts[1]!.postData()).toBe(attempts[0]!.postData())
  expect(attempts[1]!.headers()['idempotency-key']).toBe(attempts[0]!.headers()['idempotency-key'])
  expect(committed.size).toBe(1)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  expect(attempts).toHaveLength(2)
})

test('printing waits until refreshed reversal data appears in the receipt DOM', async ({
  page,
}) => {
  await accountant(page)
  const id = '00000000-0000-4000-8000-00000000fc07'
  let reads = 0
  const writes: Request[] = []
  page.on('request', (request) => {
    if (request.method() !== 'GET' && new URL(request.url()).pathname.startsWith('/api/finance/'))
      writes.push(request)
  })
  await page.route(`**/api/finance/payments/${id}/receipt`, async (route) => {
    reads++
    const receipt = receiptFixture(id, fakeInvoice, 10_000)
    await route.fulfill({
      json: {
        ...receipt,
        reversedMinor: reads > 1 ? 2_000 : 0,
        note: reads > 1 ? 'القيد العكسي الأحدث' : '',
        reversals:
          reads > 1
            ? [
                {
                  id: '00000000-0000-4000-8000-00000000fc08',
                  amountMinor: -2_000,
                  paidAt: '2026-10-08T13:00:00Z',
                  reason: 'تصحيح إيصال قبل الطباعة',
                },
              ]
            : [],
      },
    })
  })
  await page.goto(`/app/finance/receipts/${id}`)
  await expect(page.getByRole('button', { name: 'طباعة الإيصال', exact: true })).toBeEnabled()
  await expect(page.locator('[data-fk-receipt]')).not.toContainText('القيد العكسي الأحدث')
  await page.evaluate(() => {
    const state = window as Window & { __printedReceipt?: string }
    window.print = () => {
      state.__printedReceipt = document.querySelector('[data-fk-receipt]')?.textContent ?? ''
    }
  })
  await page.getByRole('button', { name: 'طباعة الإيصال', exact: true }).click()
  await expect
    .poll(() =>
      page.evaluate(() => (window as Window & { __printedReceipt?: string }).__printedReceipt),
    )
    .toContain('القيد العكسي الأحدث')
  const snapshot = await page.evaluate(
    () => (window as Window & { __printedReceipt?: string }).__printedReceipt,
  )
  expect(snapshot).toContain('صُحح من هذه الدفعة')
  expect(snapshot).toContain('تصحيح إيصال قبل الطباعة')
  expect(reads).toBe(2)
  expect(writes).toHaveLength(0)
})
