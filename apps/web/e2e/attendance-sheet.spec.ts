import { expect, test } from './fixtures'
import { expectFinancialAccessibility } from './finance-accessibility'
import {
  fixtureMonthlySheet,
  monthlyScreenshot,
  monthlySheet,
  noMonthlyPageOverflow,
  sheetClassId,
  sheetMonth,
  sheetUrl,
} from './attendance-sheet-fixtures'

test.use({ viewport: { width: 1440, height: 1000 }, colorScheme: 'light' })
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' })
})

test('shows the complete month in the site without an automatic download or private student reads', async ({
  page,
}) => {
  const audit = await fixtureMonthlySheet(page)
  const downloads: string[] = []
  page.on('download', (download) => downloads.push(download.suggestedFilename()))
  await page.goto(sheetUrl)
  const table = page.getByRole('table', { name: /كشف حضور فصل كشف الاختبار/ })
  await expect(table).toBeVisible()
  await expect(table.getByRole('columnheader')).toHaveCount(35)
  const unmarked = table.getByRole('row').filter({ hasText: 'طالب بلا تسجيل' })
  await expect(unmarked.getByRole('cell', { name: '1: غير مسجّل', exact: true })).toHaveText('')
  await expect(unmarked.getByRole('cell', { name: '31: غير مسجّل', exact: true })).toHaveText('')
  await expect(
    page.getByText('حاضر 1 · غائب 1 · متأخر 1 · غير مسجّل 59', { exact: true }),
  ).toBeVisible()
  expect(downloads).toEqual([])
  await expect(page.getByRole('button', { name: 'تنزيل PDF', exact: true })).toBeEnabled()
  await expectFinancialAccessibility(page)
  await noMonthlyPageOverflow(page)
  await monthlyScreenshot(page, 'monthly-desktop.png')
  await page.reload()
  await expect(page.getByLabel('الشهر', { exact: true })).toHaveValue(sheetMonth)
  expect(new URL(page.url()).searchParams.get('classId')).toBe(sheetClassId)
  await page.getByRole('button', { name: 'تفعيل الوضع الداكن', exact: true }).click()
  await expectFinancialAccessibility(page)
  await monthlyScreenshot(page, 'monthly-dark.png')
  expect(audit.writes).toEqual([])
  expect(audit.privateReads).toEqual([])
  expect(audit.reads.every((url) => !/\.pdf$|\.xlsx$/.test(url.pathname))).toBe(true)
})

test('prints a freshly authorized full register with landscape print styles and repeated table headings', async ({
  page,
}) => {
  const audit = await fixtureMonthlySheet(page)
  await page.addInitScript(() => {
    ;(window as unknown as { monthlyPrintCount: number }).monthlyPrintCount = 0
    window.print = () => {
      ;(window as unknown as { monthlyPrintCount: number }).monthlyPrintCount += 1
    }
  })
  await page.goto(sheetUrl)
  await expect(page.getByRole('button', { name: 'طباعة الكشف', exact: true })).toBeEnabled()
  const readsBefore = audit.reads.length
  await page.getByRole('button', { name: 'طباعة الكشف', exact: true }).click()
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { monthlyPrintCount: number }).monthlyPrintCount),
    )
    .toBe(1)
  expect(audit.reads.length).toBeGreaterThan(readsBefore)
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByRole('button', { name: 'طباعة الكشف', exact: true })).toBeHidden()
  const paper = page.locator('[data-fk-month-sheet]')
  await expect(paper).toBeVisible()
  expect(await paper.locator('thead').evaluate((node) => getComputedStyle(node).display)).toBe(
    'table-header-group',
  )
  await expect(paper.locator('thead th')).toHaveCount(35)
  await expect(paper).toContainText(monthlySheet.rows[0]!.studentName)
  const printedBounds = await paper.evaluate((node) => ({
    paper: node.getBoundingClientRect().width,
    table: node.querySelector('table')!.getBoundingClientRect().width,
  }))
  expect(printedBounds.table).toBeLessThanOrEqual(printedBounds.paper + 1)
  await monthlyScreenshot(page, 'monthly-print.png')
  expect(audit.writes).toEqual([])
})

test('opens an authenticated PDF viewer and downloads PDF only after an explicit choice', async ({
  page,
}) => {
  const audit = await fixtureMonthlySheet(page)
  await page.goto(sheetUrl)
  await expect(page.getByRole('button', { name: 'فتح PDF', exact: true })).toBeEnabled()
  const popupPromise = page.waitForEvent('popup')
  await page.getByRole('button', { name: 'فتح PDF', exact: true }).click()
  const viewer = await popupPromise
  await expect.poll(() => viewer.url()).toMatch(/^blob:/)
  expect(await viewer.evaluate(() => window.opener === null)).toBe(true)
  await viewer.close()
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'تنزيل PDF', exact: true }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe('attendance-2026-10.pdf')
  expect(audit.reads.filter((url) => url.pathname.endsWith('.pdf'))).toHaveLength(2)
  expect(audit.privateReads).toEqual([])
  expect(audit.writes).toEqual([])
})

test('Excel remains an explicit download choice after the register has opened', async ({
  page,
}) => {
  const audit = await fixtureMonthlySheet(page)
  await page.goto(sheetUrl)
  await expect(page.getByRole('button', { name: 'تنزيل Excel', exact: true })).toBeEnabled()
  expect(audit.reads.some((url) => url.pathname.endsWith('.xlsx'))).toBe(false)
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'تنزيل Excel', exact: true }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe('attendance-2026-10.xlsx')
  expect(audit.reads.filter((url) => url.pathname.endsWith('.xlsx'))).toHaveLength(1)
  expect(audit.writes).toEqual([])
})

for (const choice of ['فتح PDF', 'تنزيل PDF'] as const) {
  test(`leaving the register cancels a delayed ${choice} response without a stale viewer or download`, async ({
    page,
  }) => {
    let release!: () => void
    let requestStarted!: () => void
    let responseFinished!: () => void
    let responsePending = false
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const started = new Promise<void>((resolve) => {
      requestStarted = resolve
    })
    const finished = new Promise<void>((resolve) => {
      responseFinished = resolve
    })
    const audit = await fixtureMonthlySheet(page, {
      pdfRead: async (route, pdf) => {
        responsePending = true
        requestStarted()
        await gate
        try {
          // Cancellation may remove an intercepted request before its response.
          await route.fulfill({ contentType: 'application/pdf', body: pdf }).catch(() => undefined)
        } finally {
          responseFinished()
        }
      },
    })
    const downloads: string[] = []
    page.on('download', (download) => downloads.push(download.suggestedFilename()))
    await page.goto(sheetUrl)
    await expect(page.getByRole('button', { name: choice, exact: true })).toBeEnabled()
    const popupPromise = choice === 'فتح PDF' ? page.waitForEvent('popup') : null
    const cancellation = page.waitForEvent('requestfailed', {
      predicate: (request) => new URL(request.url()).pathname.endsWith(`/${sheetMonth}.pdf`),
    })
    try {
      await page.getByRole('button', { name: choice, exact: true }).click()
      await started
      const viewer = popupPromise ? await popupPromise : null
      if (viewer) expect(viewer.url()).toBe('about:blank')
      // Next navigation keeps the same document; React must cancel the action.
      await page.getByRole('link', { name: 'العودة للحضور', exact: true }).click()
      await expect(page).toHaveURL(/\/app\/attendance$/)
      await cancellation
      if (viewer) await expect.poll(() => viewer.isClosed()).toBe(true)
      release()
      await finished
      expect(downloads).toEqual([])
      expect(audit.writes).toEqual([])
    } finally {
      release()
      if (responsePending) await finished
    }
  })
}

test('revocation during the print permission check removes the register without printing cached data', async ({
  page,
}) => {
  let forbidden = false
  const audit = await fixtureMonthlySheet(page, {
    reportRead: (route) =>
      forbidden
        ? route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
        : route.fulfill({ json: monthlySheet }),
  })
  await page.addInitScript(() => {
    ;(window as unknown as { monthlyPrintCount: number }).monthlyPrintCount = 0
    window.print = () => {
      ;(window as unknown as { monthlyPrintCount: number }).monthlyPrintCount += 1
    }
  })
  await page.goto(sheetUrl)
  await expect(page.getByRole('button', { name: 'طباعة الكشف', exact: true })).toBeEnabled()
  forbidden = true
  await page.getByRole('button', { name: 'طباعة الكشف', exact: true }).click()
  await expect(
    page.getByRole('main').getByRole('alert').filter({ hasText: 'ليست لديك صلاحية للقيام بذلك' }),
  ).toBeVisible()
  await expect(page.locator('[data-fk-month-sheet]')).toHaveCount(0)
  expect(
    await page.evaluate(
      () => (window as unknown as { monthlyPrintCount: number }).monthlyPrintCount,
    ),
  ).toBe(0)
  await expect(page.getByRole('button', { name: 'طباعة الكشف', exact: true })).toBeDisabled()
  expect(audit.writes).toEqual([])
})

test('a revoked report read hides the cached grid and blocks printing and downloads', async ({
  page,
}) => {
  let forbidden = false
  const audit = await fixtureMonthlySheet(page, {
    reportRead: (route) =>
      forbidden
        ? route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
        : route.fulfill({ json: monthlySheet }),
  })
  await page.goto(sheetUrl)
  await expect(page.getByText(monthlySheet.rows[0]!.studentName, { exact: true })).toBeVisible()
  forbidden = true
  await page.getByRole('button', { name: 'تحديث الكشف', exact: true }).click()
  await expect(
    page.getByRole('main').getByRole('alert').filter({ hasText: 'ليست لديك صلاحية للقيام بذلك' }),
  ).toBeVisible()
  await expect(page.locator('[data-fk-month-sheet]')).toHaveCount(0)
  for (const name of ['طباعة الكشف', 'فتح PDF', 'تنزيل PDF', 'تنزيل Excel'])
    await expect(page.getByRole('button', { name, exact: true })).toBeDisabled()
  expect(audit.writes).toEqual([])
})

test('a custom reader can view the register without export controls', async ({ page }) => {
  const audit = await fixtureMonthlySheet(page, { actor: 'custom-read-only' })
  await page.goto(sheetUrl)
  await expect(page.getByRole('table', { name: /كشف حضور فصل كشف الاختبار/ })).toBeVisible()
  for (const name of ['طباعة الكشف', 'فتح PDF', 'تنزيل PDF', 'تنزيل Excel'])
    await expect(page.getByRole('button', { name, exact: true })).toBeDisabled()
  await expect(
    page.getByText('تستطيع عرض الكشف؛ الطباعة والتنزيل يتطلبان صلاحية تصدير الحضور.', {
      exact: true,
    }),
  ).toBeVisible()
  expect(audit.privateReads).toEqual([])
})

test('a custom reader without reports permission cannot request the monthly register', async ({
  page,
}) => {
  const audit = await fixtureMonthlySheet(page, { actor: 'custom-no-reports' })
  await page.goto(sheetUrl)
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(
    'ليست لديك صلاحية عرض كشف الحضور الشهري.',
  )
  await expect(page.getByRole('table')).toHaveCount(0)
  expect(audit.reads.filter((url) => url.pathname.includes('attendance-sheet'))).toEqual([])
  expect(audit.privateReads).toEqual([])
})

test('changing the month preserves the class and shows an empty February without old student rows', async ({
  page,
}) => {
  const audit = await fixtureMonthlySheet(page, {
    reportRead: (route, url) =>
      route.fulfill({
        json: url.pathname.endsWith('/2026-02')
          ? {
              ...monthlySheet,
              month: '2026-02',
              days: 28,
              rows: [],
              totals: { students: 0, present: 0, absent: 0, late: 0, unrecorded: 0 },
            }
          : monthlySheet,
      }),
  })
  await page.goto(sheetUrl)
  await expect(page.getByRole('table')).toBeVisible()
  await page.getByLabel('الشهر', { exact: true }).fill('2026-02')
  await expect(
    page.getByText('لا يوجد طلاب أو سجلات حضور لهذا الفصل في الشهر المختار', { exact: true }),
  ).toBeVisible()
  await expect(page.getByRole('table')).toHaveCount(0)
  await expect(page.getByText(monthlySheet.rows[0]!.studentName, { exact: true })).toHaveCount(0)
  expect(new URL(page.url()).searchParams.get('classId')).toBe(sheetClassId)
  expect(new URL(page.url()).searchParams.get('month')).toBe('2026-02')
  await expect(page.locator('[data-fk-month-sheet]')).toHaveAttribute('data-month', '2026-02')
  expect(audit.writes).toEqual([])
})

test('an invalid month is explained without making a report request', async ({ page }) => {
  const audit = await fixtureMonthlySheet(page)
  await page.goto(`/app/attendance/sheet?classId=${sheetClassId}&month=2026-13`)
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(
    'اختر الفصل والشهر من صفحة الحضور لعرض الكشف.',
  )
  expect(audit.reads.filter((url) => url.pathname.includes('attendance-sheet'))).toEqual([])
  await expect(page.getByRole('link', { name: 'العودة للحضور', exact: true })).toHaveAttribute(
    'href',
    '/app/attendance',
  )
})
