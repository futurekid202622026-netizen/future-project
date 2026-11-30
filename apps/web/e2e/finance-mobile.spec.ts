import { expect, test } from './fixtures'
import { expectFinancialAccessibility } from './finance-accessibility'
import { accounts, signIn } from './helpers'

test('an accountant collects from the phone invoice card and sees a receipt without opening a student profile', async ({
  page,
}, testInfo) => {
  const invoiceId = '00000000-0000-4000-8000-00000000fa01'
  const studentId = '00000000-0000-4000-8000-00000000fa02'
  const paymentId = '00000000-0000-4000-8000-00000000fa03'
  const invoice = {
    id: invoiceId,
    studentId,
    studentName: 'طفل اختبار الهاتف',
    branchId: '00000000-0000-4000-8000-00000000fa04',
    feeType: 'tuition',
    description: 'تحصيل من بطاقة الهاتف',
    dueOn: '2026-10-09',
    billedMinor: 10_000,
    paidMinor: 0,
    outstandingMinor: 10_000,
    status: 'open',
  }
  const visits: string[] = []
  const posts: unknown[] = []
  page.on('request', (request) => {
    visits.push(new URL(request.url()).pathname)
  })
  await signIn(page, accounts.accountant, /\/app$/)
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request()
    const pathname = new URL(request.url()).pathname
    if (request.method() === 'GET' && pathname === '/api/finance/invoices')
      return route.fulfill({ json: { items: [invoice], nextCursor: null } })
    if (request.method() === 'GET' && pathname === `/api/finance/invoices/${invoiceId}`)
      return route.fulfill({ json: invoice })
    if (request.method() === 'POST' && pathname === `/api/finance/invoices/${invoiceId}/collect`) {
      posts.push(request.postDataJSON())
      return route.fulfill({ status: 201, json: { id: paymentId } })
    }
    if (request.method() === 'GET' && pathname === `/api/finance/payments/${paymentId}/receipt`)
      return route.fulfill({
        json: {
          receiptId: paymentId,
          paymentId,
          organization: { name: 'مؤسسة الاختبار' },
          branch: { id: invoice.branchId, name: 'فرع الهاتف' },
          student: { id: studentId, name: invoice.studentName, code: 'ST-PHONE-TEST' },
          paidAt: '2026-10-08T12:00:00Z',
          currency: 'EGP',
          amountMinor: 2_500,
          method: 'cash',
          incomeType: 'tuition',
          reference: '',
          note: '',
          recordedByName: 'محاسب الهاتف',
          reversedMinor: 0,
          reversesPaymentId: null,
          reversals: [],
          allocations: [
            {
              invoiceId,
              feeType: 'tuition',
              description: invoice.description,
              dueOn: invoice.dueOn,
              amountMinor: 2_500,
            },
          ],
        },
      })
    return route.continue()
  })
  await page.goto('/app/finance?tab=invoices')
  await expect(page.getByRole('button', { name: 'فواتير الشهر', exact: true })).toHaveCount(0)
  await page
    .getByRole('list', { name: 'الفواتير', exact: true })
    .getByRole('button', { name: 'تحصيل', exact: true })
    .click()
  const dialog = page.getByRole('dialog', { name: 'تحصيل الفاتورة', exact: true })
  await dialog.getByRole('textbox', { name: 'المبلغ المستلم (ج.م)', exact: true }).fill('25')
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
  await expectFinancialAccessibility(page)
  await dialog.getByRole('button', { name: 'تأكيد التحصيل', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/app/finance/receipts/${paymentId}$`))
  await expect(page.locator('[data-fk-receipt]')).toContainText(invoice.studentName)
  expect(posts).toEqual([
    expect.objectContaining({ amountMinor: 2_500, expectedOutstandingMinor: 10_000 }),
  ])
  expect(visits.filter((url) => /^\/api\/students(?:\/|$)/.test(url))).toEqual([])
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
  await expectFinancialAccessibility(page)
  await page.screenshot({
    path: testInfo.outputPath('financial-receipt-phone.png'),
    fullPage: true,
  })
})
