import { expect, test, type Page } from './fixtures'
import axe from 'axe-core'
import { mkdirSync } from 'node:fs'
import { accounts, expectToast, signIn } from './helpers'

/** UI-only authorization fixture; backend identity and accountant defaults remain unchanged. */
async function screenPermissions(page: Page, permissions: string[]) {
  await page.route('**/api/auth/me', async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    const response = await route.fetch()
    expect(response.status()).toBe(200)
    const me = (await response.json()) as { permissions: string[] }
    await route.fulfill({
      response,
      json: { ...me, permissions: [...new Set([...me.permissions, ...permissions])] },
    })
  })
}

async function expectAccessible(page: Page) {
  // Evaluate through the browser testing protocol; keep the product CSP intact.
  await page.evaluate(axe.source)
  const violations = await page.evaluate(async () => {
    const engine = (window as unknown as { axe: typeof axe }).axe
    const result = await engine.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
    })
    return result.violations
      .filter((item) => item.impact === 'serious' || item.impact === 'critical')
      .map((item) => ({ id: item.id, targets: item.nodes.map((node) => node.target) }))
  })
  expect(violations).toEqual([])
}

test('attendance retains an unsaved mark when navigation is cancelled', async ({ page }) => {
  await signIn(page, accounts.teacher, /\/app$/)
  await page.goto('/app/attendance')
  await expect(page.getByRole('button', { name: 'حاضر', exact: true }).first()).toBeVisible()
  const selected = await page
    .getByRole('button', { name: 'حاضر', exact: true })
    .first()
    .getAttribute('aria-pressed')
  const changedStatus = selected === 'true' ? 'غائب' : 'حاضر'
  await page.getByRole('button', { name: changedStatus, exact: true }).first().click()
  const date = page.getByLabel('اليوم')
  const previous = await date.inputValue()
  const day = new Date(previous + 'T12:00:00Z')
  day.setUTCDate(day.getUTCDate() - 1)
  await date.fill(day.toISOString().slice(0, 10))
  const dialog = page.getByRole('dialog', { name: 'تغييرات غير محفوظة' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'البقاء', exact: true }).click()
  await expect(date).toHaveValue(previous)
  await expect(
    page.getByRole('button', { name: changedStatus, exact: true }).first(),
  ).toHaveAttribute('aria-pressed', 'true')
  await expectAccessible(page)
})

test('browser Back preserves attendance until Stay, Discard or a successful Save', async ({
  page,
}) => {
  await signIn(page, accounts.teacher, /\/app$/)
  await page.getByRole('link', { name: 'الحضور', exact: true }).first().click()
  const present = page.getByRole('button', { name: 'حاضر', exact: true }).first()
  await expect(present).toBeVisible()
  const original = (await present.getAttribute('aria-pressed')) === 'true' ? 'حاضر' : 'غائب'
  const changed = original === 'حاضر' ? 'غائب' : 'حاضر'
  await page.getByRole('button', { name: changed, exact: true }).first().click()
  await expect(page.getByRole('button', { name: 'حفظ الحضور', exact: true })).toBeEnabled()
  const length = await page.evaluate(() => history.length)
  await page.evaluate(() => history.back())
  const dialog = page.getByRole('dialog', { name: 'تغييرات غير محفوظة' })
  await expect(dialog).toBeVisible()
  await expect(page).toHaveURL(/\/app\/attendance$/)
  await dialog.getByRole('button', { name: 'البقاء', exact: true }).click()
  await expect(
    page.getByRole('button', { name: changed, exact: true, includeHidden: true }).first(),
  ).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => history.length)).toBe(length)

  await page.evaluate(() => history.back())
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'تجاهل التغييرات', exact: true }).click()
  await expect(page).toHaveURL(/\/app$/)
  await page.evaluate(() => history.forward())
  await expect(page).toHaveURL(/\/app\/attendance$/)
  await expect(page.getByRole('button', { name: original, exact: true }).first()).toHaveAttribute(
    'aria-pressed',
    'true',
  )

  await page.getByRole('button', { name: changed, exact: true }).first().click()
  await page.route('**/api/attendance/classes/*/days/*', async (route) => {
    if (route.request().method() !== 'PUT') return route.continue()
    await route.fulfill({
      status: 503,
      json: { error: { code: 'UNAVAILABLE', message: 'Synthetic attendance save outage' } },
    })
  })
  await page.evaluate(() => history.back())
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'حفظ ثم الانتقال', exact: true }).click()
  await expectToast(page, 'الخدمة غير متاحة الآن. حاول بعد قليل')
  await expect(dialog).toBeVisible()
  await expect(page).toHaveURL(/\/app\/attendance$/)
  await expect(
    page.getByRole('button', { name: changed, exact: true, includeHidden: true }).first(),
  ).toHaveAttribute('aria-pressed', 'true')
  await page.unroute('**/api/attendance/classes/*/days/*')
  await dialog.getByRole('button', { name: 'حفظ ثم الانتقال', exact: true }).click()
  await expect(page).toHaveURL(/\/app$/)
  await page.evaluate(() => history.forward())
  await expect(page).toHaveURL(/\/app\/attendance$/)
  await expect(page.getByRole('button', { name: changed, exact: true }).first()).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  // Restore the disposable fixture's mark for subsequent role journeys.
  await page.getByRole('button', { name: original, exact: true }).first().click()
  await page.getByRole('button', { name: 'حفظ الحضور', exact: true }).click()
  await expectToast(page, 'تم حفظ الحضور')
})

test('failed attendance reads never become an empty editor and Retry recovers', async ({
  page,
}) => {
  await signIn(page, accounts.teacher, /\/app$/)
  let writes = 0
  page.on('request', (request) => {
    if (request.method() === 'PUT' && request.url().includes('/api/attendance/')) writes++
  })
  for (const failure of [403, 500, 'offline'] as const) {
    const matcher = '**/api/attendance/roster?*'
    await page.route(matcher, async (route) => {
      if (failure === 'offline') return route.abort('internetdisconnected')
      await route.fulfill({
        status: failure,
        json: {
          error: {
            code: failure === 403 ? 'FORBIDDEN' : 'INTERNAL',
            message: 'Synthetic read failure',
          },
        },
      })
    })
    await page.goto('/app/attendance')
    const retry = page.getByRole('button', { name: 'إعادة المحاولة', exact: true })
    await expect(retry).toBeVisible()
    await expect(page.getByRole('button', { name: 'حفظ الحضور', exact: true })).toHaveCount(0)
    await expect(page.getByText('لا يوجد أطفال في هذا الفصل', { exact: true })).toHaveCount(0)
    expect(writes).toBe(0)
    await page.unroute(matcher)
    await retry.click()
    await expect(page.getByRole('button', { name: 'حاضر', exact: true }).first()).toBeVisible()
  }
})

test('a failed family lesson has an explicit retry and can recover', async ({ page }) => {
  await signIn(page, accounts.parent, /\/portal$/)
  await page.locator('main a[href^="/portal/children/"]').first().click()
  const lessonId = '00000000-0000-4000-8000-000000000001'
  // Synthetic lesson content only exercises the frontend HTTP recovery contract.
  await page.route('**/api/portal/children/*/curriculum', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: lessonId,
            name: 'مادة اختبار التعافي',
            lessons: [
              {
                id: lessonId,
                title: 'درس اختبار التعافي',
                homeworkText: '',
                homeworkDueAt: null,
                hasPdf: false,
                videoUrl: null,
              },
            ],
          },
        ],
      },
    }),
  )
  let failed = true
  await page.route(`**/api/portal/lessons/${lessonId}`, (route) =>
    failed
      ? route.fulfill({
          status: 500,
          json: { error: { code: 'INTERNAL', message: 'Synthetic lesson failure' } },
        })
      : route.fulfill({
          json: {
            id: lessonId,
            title: 'درس اختبار التعافي',
            homeworkText: 'واجب اختبار بعد التعافي',
            homeworkDueAt: null,
            pdfFileId: null,
            videoUrl: null,
            quizUrl: null,
            textbookTitle: null,
            pageFrom: null,
            pageTo: null,
          },
        }),
  )
  await page.getByRole('tab', { name: 'الدروس', exact: true }).click()
  await page.getByRole('button', { name: 'درس اختبار التعافي', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'الدرس', exact: true })
  await expect(dialog.getByRole('button', { name: 'إعادة المحاولة', exact: true })).toBeVisible()
  failed = false
  await dialog.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click()
  await expect(
    page
      .getByRole('dialog', { name: 'درس اختبار التعافي', exact: true })
      .getByText('واجب اختبار بعد التعافي', { exact: true }),
  ).toBeVisible()
})

test('evaluation radio groups support RTL arrows and one Tab stop per criterion', async ({
  page,
}) => {
  await signIn(page, accounts.teacher, /\/app$/)
  await page.locator('main a[href^="/app/students/"]').first().click()
  await page.getByRole('tab', { name: 'التقييمات', exact: true }).click()
  await page.getByRole('button', { name: 'تقييم هذا الشهر', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: /^تقييم / })
  const groups = dialog.getByRole('radiogroup')
  await expect(groups.first()).toBeVisible()
  const first = groups.first()
  const selected = first.getByRole('radio', { checked: true })
  const before = await selected.getAttribute('data-state')
  expect(before).toBe('checked')
  const label = await selected.getAttribute('aria-label')
  await selected.focus()
  await page.keyboard.press('ArrowLeft')
  await expect(first.getByRole('radio', { checked: true })).not.toHaveAttribute(
    'aria-label',
    label!,
  )
  await page.keyboard.press('ArrowRight')
  await expect(first.getByRole('radio', { checked: true })).toHaveAttribute('aria-label', label!)
  await page.keyboard.press('Tab')
  await expect(groups.nth(1).getByRole('radio', { checked: true })).toBeFocused()
  await expectAccessible(page)
})

test('empty billing month and reversed report dates are recoverable and do not submit', async ({
  page,
}) => {
  // This validates an authorized screen without granting the real cashier issuance or student access.
  await screenPermissions(page, ['finance.issue', 'attendance'])
  let submissions = 0
  await page.route('**/api/finance/invoices/generate', async (route) => {
    submissions++
    await route.fulfill({
      status: 400,
      json: { error: { code: 'VALIDATION_FAILED', message: 'Unexpected synthetic submission' } },
    })
  })
  await page.route('**/api/reports/attendance?*', (route) =>
    route.fulfill({
      json: {
        summary: { present: 0, absent: 0, late: 0, total: 0, rate: 0 },
        byClass: [],
        rows: [],
        totalRows: 0,
        nextOffset: null,
      },
    }),
  )
  await signIn(page, accounts.accountant, /\/app$/)
  await page.goto('/app/finance')
  await page.getByRole('tab', { name: 'الفواتير', exact: true }).click()
  await page.getByRole('button', { name: 'فواتير الشهر', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'إصدار فواتير الرسوم الشهرية' })
  const validMonth = await dialog.getByLabel('الشهر', { exact: true }).inputValue()
  await dialog.getByLabel('الشهر', { exact: true }).fill('')
  await expect(dialog.getByText('اختر شهراً صالحاً')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'إصدار', exact: true })).toBeDisabled()
  await expectAccessible(page)
  await dialog.getByLabel('الشهر', { exact: true }).fill(validMonth)
  await expect(dialog.getByText('اختر شهراً صالحاً')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'إصدار', exact: true })).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(dialog).not.toBeVisible()
  await expect(page.getByRole('button', { name: 'فواتير الشهر', exact: true })).toBeFocused()
  await page.goto('/app/reports')
  await page.getByRole('tab', { name: 'الحضور', exact: true }).click()
  await page.getByLabel('من', { exact: true }).fill('2026-10-10')
  await page.getByLabel('إلى', { exact: true }).fill('2026-10-01')
  await expect(page.getByText('تاريخ البداية يجب أن يسبق تاريخ النهاية أو يساويه')).toBeVisible()
  await expect(page.getByRole('button', { name: 'تصدير Excel', exact: true })).toBeDisabled()
  expect(submissions).toBe(0)
})

test('family screens retain all visible content at phone, tablet and desktop widths', async ({
  page,
}) => {
  await signIn(page, accounts.parent, /\/portal$/)
  await page.locator('main a[href^="/portal/children/"]').first().click()
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(page.getByRole('tab', { name: 'الحضور', exact: true })).toBeVisible()
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1)
    await expectAccessible(page)
    if (width === 320 || width === 1280) {
      mkdirSync('../../.data/qa/screenshots', { recursive: true })
      await page.screenshot({ path: `../../.data/qa/screenshots/family-${width}.png` })
    }
  }
})

test('authorized report screens retain all paginated rows at desktop and phone widths', async ({
  page,
}) => {
  await screenPermissions(page, ['students', 'attendance'])
  await signIn(page, accounts.accountant, /\/app$/)
  // UI permissions and synthetic rows exercise page boundaries; neither changes database authority.
  await page.route('**/api/reports/students?*', async (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get('offset') || 0)
    const rows = Array.from({ length: Math.min(50, 305 - offset) }, (_, index) => ({
      id: `00000000-0000-4000-8000-${String(offset + index + 1).padStart(12, '0')}`,
      name: `طالب اختبار ${offset + index + 1}`,
      dob: '2021-01-01',
      branch: 'فرع الاختبار',
      className: 'فصل الاختبار',
      guardian: `ولي أمر اختبار ${offset + index + 1}`,
      phone: '+201000000000',
      status: 'active',
    }))
    await route.fulfill({
      json: {
        rows,
        totals: { active: 305, inactive: 0, withdrawn: 0, total: 305 },
        totalRows: 305,
        nextOffset: offset + rows.length < 305 ? offset + rows.length : null,
        truncated: false,
      },
    })
  })
  const firstReport = page.waitForResponse(
    (response) => response.url().includes('/api/reports/students?') && response.status() === 200,
  )
  await page.goto('/app/reports')
  await firstReport
  await expect(page.getByLabel('الفصل', { exact: true })).toHaveCount(0)
  await expect(page.locator('main tbody tr')).toHaveCount(50)
  await expect(page.getByRole('list', { name: 'تقرير الطلاب' })).toHaveCount(0)
  for (let offset = 50; offset <= 300; offset += 50) {
    await page.getByRole('button', { name: 'التالي', exact: true }).click()
    await expect(page.getByText(`طالب اختبار ${offset + 1}`, { exact: true })).toBeVisible()
  }
  await expect(page.locator('main tbody tr')).toHaveCount(5)
  await expect(page.getByText('طالب اختبار 305', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'التالي', exact: true })).toBeDisabled()
  await page.setViewportSize({ width: 390, height: 900 })
  const cards = page.getByRole('list', { name: 'تقرير الطلاب' })
  await expect(cards.locator(':scope > li')).toHaveCount(5)
  await expect(page.locator('main table')).toHaveCount(0)
  await expect(cards.getByText('ولي أمر اختبار 305', { exact: true })).toBeVisible()
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
  await expectAccessible(page)

  await page.route('**/api/reports/attendance?*', async (route) => {
    const url = new URL(route.request().url())
    const offset = Number(url.searchParams.get('offset') || 0)
    const end = url.searchParams.get('to')!
    const rows = Array.from({ length: Math.min(50, 305 - offset) }, (_, index) => {
      const sequence = offset + index
      const date = new Date(`${end}T12:00:00Z`)
      date.setUTCDate(date.getUTCDate() - Math.floor(sequence / 20))
      return {
        attendanceId: `00000000-0000-4000-8000-${String(sequence + 1).padStart(12, '0')}`,
        studentId: `00000000-0000-4000-9000-${String((sequence % 20) + 1).padStart(12, '0')}`,
        student: 'اسم طالب متكرر في اختبار التقرير',
        date: date.toISOString().slice(0, 10),
        className: 'فصل اختبار الحضور',
        status: 'present',
        note: `ملاحظة الحضور ${sequence + 1}`,
      }
    })
    await route.fulfill({
      json: {
        summary: { present: 305, absent: 0, late: 0, total: 305, rate: 100 },
        byClass: [
          {
            classId: '00000000-0000-4000-8000-000000000001',
            className: 'فصل اختبار الحضور',
            present: 305,
            absent: 0,
            late: 0,
            total: 305,
          },
        ],
        rows,
        totalRows: 305,
        nextOffset: offset + rows.length < 305 ? offset + rows.length : null,
      },
    })
  })
  await page.getByRole('tab', { name: 'الحضور', exact: true }).click()
  const attendance = page.getByRole('list', { name: 'سجل الحضور', exact: true })
  await expect(attendance.locator(':scope > li')).toHaveCount(50)
  for (let offset = 50; offset <= 300; offset += 50) {
    await page.getByRole('button', { name: 'التالي', exact: true }).click()
    await expect(attendance.getByText(`ملاحظة الحضور ${offset + 1}`, { exact: true })).toBeVisible()
  }
  await expect(attendance.locator(':scope > li')).toHaveCount(5)
  await expect(attendance.getByText('ملاحظة الحضور 305', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'التالي', exact: true })).toBeDisabled()
  await expect(page.locator('main table')).toHaveCount(0)
  await expectAccessible(page)
})
