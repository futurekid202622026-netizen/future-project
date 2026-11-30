import path from 'node:path'
import { expect, test, type Page } from './fixtures'
import { expectFinancialAccessibility } from './finance-accessibility'
import {
  account,
  fixtureFinance,
  invoices,
  statement,
  syntheticScreenshot,
} from './finance-redesign-fixtures'

test.use({ viewport: { width: 1280, height: 960 }, colorScheme: 'light' })

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' })
})

const payment = statement.payments[0]!
const receiptURL = `/app/finance/receipts/${payment.id}`
const receiptRead = `**/api/finance/payments/${payment.id}/receipt*`
const receipt = {
  receiptId: payment.id,
  paymentId: payment.id,
  organization: { name: 'مؤسسة اختبار طباعة الإيصال' },
  branch: { id: account.branchId, name: account.branchName },
  student: { id: account.id, name: account.name, code: account.code },
  paidAt: payment.paidAt,
  currency: 'EGP',
  amountMinor: payment.amountMinor,
  method: 'cash',
  incomeType: 'tuition',
  reference: 'RECEIPT-PRINT-TEST',
  note: 'إيصال اصطناعي لفحص الطباعة',
  recordedByName: 'محاسب اختبار الطباعة',
  reversedMinor: 10_000,
  reversesPaymentId: null,
  reversals: [
    {
      id: '00000000-0000-4000-8000-00000000fd08',
      amountMinor: -10_000,
      paidAt: '2026-10-08T10:30:00Z',
      reason: 'تصحيح اصطناعي محفوظ في سجل الإيصال',
    },
  ],
  allocations: [
    {
      invoiceId: invoices[0]!.id,
      feeType: 'tuition',
      description: invoices[0]!.description,
      dueOn: invoices[0]!.dueOn,
      amountMinor: payment.amountMinor,
    },
  ],
}

type PrintObservation = { paymentId: string | null; text: string | null }

/** Capture the ready paper without opening a native print dialog in acceptance tests. */
async function capturePrint(page: Page) {
  await page.addInitScript(() => {
    const state = window as Window & {
      __receiptPrintObservations?: { paymentId: string | null; text: string | null }[]
    }
    state.__receiptPrintObservations = []
    window.print = () => {
      const paper = document.querySelector('[data-fk-receipt]')
      state.__receiptPrintObservations!.push({
        paymentId: paper?.getAttribute('data-payment-id') ?? null,
        text: paper?.textContent ?? null,
      })
    }
  })
}

async function printObservations(page: Page) {
  return page.evaluate(
    () =>
      (window as Window & { __receiptPrintObservations?: PrintObservation[] })
        .__receiptPrintObservations ?? [],
  )
}

test('payment and statement print links open automatic printing once after the fresh receipt is ready', async ({
  page,
}) => {
  const audit = await fixtureFinance(page)
  await capturePrint(page)
  await page.route(/\/api\/finance\/payments(?:\?|$)/, (route) =>
    route.fulfill({
      json: {
        items: [
          {
            ...payment,
            studentId: account.id,
            studentName: account.name,
            reference: receipt.reference,
            reversedMinor: receipt.reversedMinor,
            allocatedMinor: payment.amountMinor,
            recordedByName: receipt.recordedByName,
          },
        ],
        nextCursor: null,
      },
    }),
  )
  let reads = 0
  let release = () => {}
  const readGate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(receiptRead, async (route) => {
    reads += 1
    await readGate
    await route.fulfill({ json: receipt })
  })
  try {
    await page.goto('/app/finance?tab=payments')
    const record = page.getByRole('row').filter({ hasText: account.name })
    const printLink = record.getByRole('link', { name: 'طباعة الإيصال', exact: true })
    await expect(printLink).toHaveAttribute('href', `${receiptURL}?print=1`)
    await printLink.click()
    await expect(page).toHaveURL(new RegExp(`/app/finance/receipts/${payment.id}\\?print=1$`))
    await expect.poll(() => reads).toBeGreaterThan(0)
    expect(await printObservations(page)).toEqual([])
    await expect(page.locator('[data-fk-receipt]')).toHaveCount(0)
    release()
    await expect
      .poll(() => printObservations(page))
      .toEqual([
        expect.objectContaining({
          paymentId: payment.id,
          text: expect.stringContaining(receipt.note),
        }),
      ])
    await expect(page.locator('[data-fk-receipt]')).toContainText(receipt.reference)
    await page.getByRole('button', { name: 'تفعيل الوضع الداكن', exact: true }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    expect(await printObservations(page)).toHaveLength(1)
    await page.goto(`/app/finance/accounts/${account.id}`)
    await expect(
      page.getByRole('heading', { name: 'كشف الحساب المالي', exact: true }),
    ).toBeVisible()
    await expect(page.getByRole('link', { name: 'طباعة الإيصال', exact: true })).toHaveAttribute(
      'href',
      `${receiptURL}?print=1`,
    )
    expect(audit.financialWrites).toEqual([])
    expect(audit.privateStudentReads).toEqual([])
  } finally {
    release()
  }
})

test('an unavailable first receipt read blocks automatic printing and a successful retry prints once', async ({
  page,
}) => {
  const audit = await fixtureFinance(page)
  await capturePrint(page)
  let failing = true
  let reads = 0
  await page.route(receiptRead, async (route) => {
    reads += 1
    await route.fulfill(
      failing ? { status: 503, json: { error: { code: 'UNAVAILABLE' } } } : { json: receipt },
    )
  })
  await page.goto(`${receiptURL}?print=1`)
  await expect(page.getByRole('alert').filter({ hasText: 'الخدمة غير متاحة الآن' })).toBeVisible()
  expect(await printObservations(page)).toEqual([])
  await expect(page.locator('[data-fk-receipt]')).toHaveCount(0)
  failing = false
  await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click()
  await expect.poll(() => printObservations(page)).toHaveLength(1)
  expect(reads).toBeGreaterThanOrEqual(2)
  expect((await printObservations(page))[0]).toMatchObject({
    paymentId: payment.id,
    text: expect.stringContaining(receipt.organization.name),
  })
  expect(audit.financialWrites).toEqual([])
})

test('a forbidden fresh receipt read never renders printable paper or starts automatic printing', async ({
  page,
}) => {
  const audit = await fixtureFinance(page)
  await capturePrint(page)
  await page.route(receiptRead, (route) =>
    route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } }),
  )
  await page.goto(`${receiptURL}?print=1`)
  await expect(
    page.getByRole('alert').filter({ hasText: 'ليست لديك صلاحية للقيام بذلك' }),
  ).toBeVisible()
  await expect(page.locator('[data-fk-receipt]')).toHaveCount(0)
  expect(await printObservations(page)).toEqual([])
  expect(audit.financialWrites).toEqual([])
})

test('manual printing waits for the latest read and dark-screen receipts produce white A4 paper without application chrome', async ({
  page,
  browserName,
}, testInfo) => {
  const audit = await fixtureFinance(page)
  await capturePrint(page)
  let reads = 0
  let release = () => {}
  const readGate = new Promise<void>((resolve) => {
    release = resolve
  })
  const freshNote = 'آخر قراءة ناجحة قبل الطباعة'
  await page.route(receiptRead, async (route) => {
    reads += 1
    if (reads > 1) await readGate
    await route.fulfill({ json: { ...receipt, note: reads > 1 ? freshNote : receipt.note } })
  })
  try {
    await page.goto(receiptURL)
    const paper = page.locator('[data-fk-receipt]')
    await expect(paper).toContainText(receipt.note)
    expect(await printObservations(page)).toEqual([])
    await page.getByRole('button', { name: 'تفعيل الوضع الداكن', exact: true }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await page.getByRole('button', { name: 'طباعة الإيصال', exact: true }).click()
    await expect.poll(() => reads).toBeGreaterThan(1)
    expect(await printObservations(page)).toEqual([])
    release()
    await expect
      .poll(() => printObservations(page))
      .toEqual([
        expect.objectContaining({
          paymentId: payment.id,
          text: expect.stringContaining(freshNote),
        }),
      ])
    await expect(paper).toContainText('صُحح من هذه الدفعة')
    await expect(paper).toContainText(receipt.reversals[0]!.reason)
    await expectFinancialAccessibility(page)
    await syntheticScreenshot(page, 'receipt-dark-screen.png')
    await page.emulateMedia({ media: 'print' })
    await expect(paper).toBeVisible()
    const colors = await paper.evaluate((element) => {
      const style = getComputedStyle(element)
      return { background: style.backgroundColor, foreground: style.color }
    })
    expect(colors).toEqual({ background: 'rgb(255, 255, 255)', foreground: 'rgb(22, 35, 63)' })
    for (const navigation of await page.locator('nav').all()) await expect(navigation).toBeHidden()
    for (const button of await page.locator('button').all()) await expect(button).toBeHidden()
    await expect(page.getByRole('heading', { name: 'إيصال التحصيل', exact: true })).toBeHidden()
    await expect(
      page.getByRole('table', { name: 'تخصيص الدفعة للطباعة', exact: true }),
    ).toBeVisible()
    await expect(
      page.getByRole('table', { name: 'قيود تصحيح الدفعة للطباعة', exact: true }),
    ).toBeVisible()
    await expect(paper).toContainText(freshNote)
    await syntheticScreenshot(page, 'receipt-print-paper.png')
    if (browserName === 'chromium') {
      await page.pdf({
        path: path.resolve(
          import.meta.dirname,
          '../../../.data/qa/finance-redesign/receipt-print-a4.pdf',
        ),
        format: 'A4',
        preferCSSPageSize: true,
        printBackground: true,
      })
    } else {
      testInfo.annotations.push({ type: 'PDF', description: 'PDF export requires Chromium.' })
    }
    expect(audit.financialWrites).toEqual([])
    expect(audit.privateStudentReads).toEqual([])
  } finally {
    release()
  }
})
