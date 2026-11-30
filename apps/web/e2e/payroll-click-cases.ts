import { expect, type Locator, type Page, type Request, type Route } from '@playwright/test'
import { expectToast } from './helpers'

/** Run inside the existing signed-in administrator journey; all payroll I/O is intercepted. */
export async function payrollClickCases(page: Page) {
  const draftId = '00000000-0000-4000-8000-00000000f010'
  const payoutId = '00000000-0000-4000-8000-00000000f011'
  const record = {
    userId: '00000000-0000-4000-8000-00000000f012',
    branchId: '00000000-0000-4000-8000-00000000f013',
    month: '2026-09-01',
    baseSalaryMinor: 100_000,
    absenceDays: 0,
    absenceDeductionMinor: 0,
    netMinor: 100_000,
    paidMinor: 0,
    notes: '',
  }
  const draft = {
    ...record,
    id: draftId,
    userName: 'موظف فحص المكافأة',
    status: 'draft',
    adjustments: [] as { id: string; type: string; amountMinor: number; note: string }[],
    payouts: [],
  }
  const finalized = {
    ...record,
    id: payoutId,
    userName: 'موظف فحص الصرف',
    status: 'finalized',
    paidMinor: 25_000,
    adjustments: [],
    payouts: [
      {
        id: 'initial-payout',
        amountMinor: 25_000,
        paidAt: '2026-09-29',
        method: 'cash',
        note: '',
        reversesPayoutId: null,
        reversedMinor: 0,
      },
    ] as {
      id: string
      amountMinor: number
      paidAt: string
      method: string
      note: string
      reversesPayoutId: null
      reversedMinor: number
    }[],
  }
  const bonuses: Request[] = []
  const payouts: Request[] = []
  let releaseBonus = () => {}
  let releasePayout = () => {}
  const bonusGate = new Promise<void>((resolve) => (releaseBonus = resolve))
  const payoutGate = new Promise<void>((resolve) => (releasePayout = resolve))
  const bonusCommitted = new Set<string>()
  const committed = new Set<string>()
  const matcher = (url: URL) =>
    url.pathname === '/api/payroll' || url.pathname.startsWith('/api/payroll/')
  const handler = async (route: Route) => {
    const request = route.request()
    const pathname = new URL(request.url()).pathname
    if (request.method() === 'GET') {
      if (pathname === '/api/payroll')
        return route.fulfill({ json: { items: [draft, finalized], nextCursor: null } })
      if (pathname === `/api/payroll/${draftId}`) return route.fulfill({ json: draft })
      if (pathname === `/api/payroll/${payoutId}`) return route.fulfill({ json: finalized })
    }
    if (request.method() === 'POST' && pathname === `/api/payroll/${draftId}/adjustments`) {
      bonuses.push(request)
      const attempt = bonuses.length
      await bonusGate
      const key = request.headers()['idempotency-key'] ?? ''
      const body = request.postDataJSON() as { type: string; amountMinor: number; note: string }
      if (!bonusCommitted.has(key)) {
        bonusCommitted.add(key)
        draft.adjustments.push({ id: `bonus-${attempt}`, ...body })
        draft.netMinor += body.amountMinor
      }
      if (attempt === 1)
        return route.fulfill({
          status: 503,
          json: { error: { code: 'UNAVAILABLE', message: 'Synthetic bonus response outage' } },
        })
      return route.fulfill({ status: 201, json: draft })
    }
    if (request.method() === 'POST' && pathname === `/api/payroll/${payoutId}/payouts`) {
      payouts.push(request)
      const attempt = payouts.length
      await payoutGate
      const key = request.headers()['idempotency-key'] ?? ''
      const body = request.postDataJSON() as { amountMinor: number; method: string }
      // Model a committed command whose first response is lost. The API's real
      // transaction/replay invariants are exercised separately by API tests.
      if (!committed.has(key)) {
        committed.add(key)
        finalized.paidMinor += body.amountMinor
        finalized.payouts.push({
          id: `payout-${attempt}`,
          ...body,
          paidAt: '2026-09-30',
          note: '',
          reversesPayoutId: null,
          reversedMinor: 0,
        })
      }
      if (attempt === 1)
        return route.fulfill({
          status: 503,
          json: { error: { code: 'UNAVAILABLE', message: 'Synthetic payout response outage' } },
        })
      return route.fulfill({ status: 201, json: finalized })
    }
    // A fixture test must never let an unexpected financial write reach the DB.
    return route.fulfill({
      status: 405,
      json: { error: { code: 'FIXTURE_UNEXPECTED', message: pathname } },
    })
  }
  const clickFive = async (button: Locator) => {
    await expect(button).toBeEnabled()
    await button.evaluate((element: HTMLButtonElement) => {
      for (let i = 0; i < 5; i++) element.click()
    })
  }

  await page.route(matcher, handler)
  try {
    await page.goto('/app/payroll?month=2026-09')
    await page.getByText(draft.userName, { exact: true }).click()
    const bonusDialog = page.getByRole('dialog', { name: new RegExp(draft.userName) })
    await bonusDialog.getByLabel('المبلغ', { exact: true }).fill('100')
    await bonusDialog.getByLabel('السبب', { exact: true }).fill('فحص منع النقر المتكرر')
    const add = bonusDialog.getByRole('button', { name: 'إضافة', exact: true })
    await clickFive(add)
    await expect.poll(() => bonuses.length).toBe(1)
    await expect(add).toBeDisabled()
    await expect(
      bonusDialog.getByRole('button', { name: 'اعتماد الشهر', exact: true }),
    ).toBeDisabled()
    expect(bonuses[0]!.postDataJSON()).toEqual({
      type: 'bonus',
      amountMinor: 10_000,
      note: 'فحص منع النقر المتكرر',
    })
    const bonusKey = bonuses[0]!.headers()['idempotency-key']
    expect(bonusKey).toMatch(/^[0-9a-f-]{36}$/)
    releaseBonus()
    await expectToast(page, 'الخدمة غير متاحة الآن. حاول بعد قليل')
    await expect(bonusDialog.getByLabel('المبلغ', { exact: true })).toHaveValue('100')
    await clickFive(add)
    await expect(bonusDialog.getByLabel('المبلغ', { exact: true })).toHaveValue('')
    await expect(
      bonusDialog.getByText('مكافأة · فحص منع النقر المتكرر', { exact: true }),
    ).toBeVisible()
    expect(bonuses).toHaveLength(2)
    expect(bonuses[1]!.headers()['idempotency-key']).toBe(bonusKey)
    expect(bonuses[1]!.postDataJSON()).toEqual(bonuses[0]!.postDataJSON())
    expect(draft.adjustments).toHaveLength(1)
    expect(draft.netMinor).toBe(110_000)
    await page.keyboard.press('Escape')
    await expect(bonusDialog).not.toBeVisible()

    await page.getByText(finalized.userName, { exact: true }).click()
    const payoutDialog = page.getByRole('dialog', { name: new RegExp(finalized.userName) })
    const amount = payoutDialog.getByLabel('المبلغ', { exact: true })
    const pay = payoutDialog.getByRole('button', { name: 'صرف', exact: true })
    await amount.fill('751')
    await expect(amount).toHaveAttribute('aria-invalid', 'true')
    await expect(payoutDialog.getByRole('alert')).toHaveText('المبلغ أكبر من المتبقي من المرتب')
    expect((await amount.getAttribute('aria-describedby'))?.split(' ')).toContain(
      await payoutDialog.getByRole('alert').getAttribute('id'),
    )
    await expect(pay).toBeDisabled()
    expect(payouts).toHaveLength(0)
    await amount.fill('250')
    await expect(amount).not.toHaveAttribute('aria-invalid', 'true')
    await expect(payoutDialog.getByRole('alert')).toHaveCount(0)
    await clickFive(pay)
    await expect.poll(() => payouts.length).toBe(1)
    await expect(pay).toBeDisabled()
    await expect(
      payoutDialog.getByRole('button', { name: 'إلغاء الصرف', exact: true }),
    ).toBeDisabled()
    const firstKey = payouts[0]!.headers()['idempotency-key']
    expect(firstKey).toMatch(/^[0-9a-f-]{36}$/)
    expect(payouts[0]!.postDataJSON()).toEqual({ amountMinor: 25_000, method: 'cash' })
    releasePayout()
    await expectToast(page, 'الخدمة غير متاحة الآن. حاول بعد قليل')
    await expect(amount).toHaveValue('250')
    await clickFive(pay)
    await expect(amount).toHaveValue('')
    expect(payouts).toHaveLength(2)
    expect(payouts[1]!.headers()['idempotency-key']).toBe(firstKey)
    expect(payouts[1]!.postDataJSON()).toEqual(payouts[0]!.postDataJSON())
    expect(finalized.payouts).toHaveLength(2)
    expect(finalized.paidMinor).toBe(50_000)
    await expect(payoutDialog.getByText('المتبقي 500 ج.م', { exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(payoutDialog).not.toBeVisible()
  } finally {
    releaseBonus()
    releasePayout()
    if (!page.isClosed()) {
      await page.keyboard.press('Escape')
      await page.unroute(matcher, handler)
    }
  }
}
