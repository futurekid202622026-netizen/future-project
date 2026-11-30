import { expect, test, type Page, type Request } from './fixtures'
import type { Browser } from '@playwright/test'
import { accounts, enterPassword, expectToast, totp } from './helpers'
import { CSRF_HEADER, CSRF_VALUE } from '@fk/shared'
import { adminQueryErrors } from './admin-query-errors'
import { readFailures } from './query-error-cases'
import { payrollClickCases } from './payroll-click-cases'
import { attendanceDraftCases } from './attendance-draft-cases'
import { editConflictCases } from './edit-conflict-cases'
import { educationStageJourney } from './education-stage-journey'
import {
  customRoleConflict,
  customRoleJourney,
  customRoleReadGuards,
  customRoleReadonlyViews,
} from './custom-role-cases'

/**
 * The administrator journey in one signed-in page: mandatory two-step setup,
 * then registering a child and recording a payment for them. Serial because a
 * fresh sign-in would need a new one-time code (codes are single-use).
 */
test.describe.configure({ mode: 'serial' })

let ownedBrowser: Browser
let page: Page
const childName = `طفل اختبار ${Date.now() % 100_000}`

const fixtureId = (group: number, index: number) =>
  `00000000-0000-4000-${String(8000 + group)}-${String(index + 1).padStart(12, '0')}`

/** Read-only HTTP fixtures exercise the UI's opaque cursor contract, never the seed database. */
function fixturePage<T extends { id: string }>(request: Request, rows: T[]) {
  const url = new URL(request.url())
  const cursor = url.searchParams.get('cursor')
  const lastId = cursor
    ? (JSON.parse(Buffer.from(cursor, 'base64url').toString()) as { id: string }).id
    : null
  const start = lastId ? rows.findIndex((row) => row.id === lastId) + 1 : 0
  const limit = Number(url.searchParams.get('limit') ?? 30)
  const items = rows.slice(start, start + limit)
  return {
    items,
    nextCursor:
      start + items.length < rows.length
        ? Buffer.from(JSON.stringify({ id: items.at(-1)!.id })).toString('base64url')
        : null,
  }
}

async function availableBranchId() {
  const branch = page.getByRole('banner').getByRole('combobox', { name: 'الفرع', exact: true })
  await expect.poll(() => branch.locator('option').count()).toBeGreaterThanOrEqual(2)
  return (await branch
    .locator('option')
    .evaluateAll((options) =>
      options.map((option) => (option as HTMLOptionElement).value).find(Boolean),
    ))!
}

test.beforeAll(async ({ playwright, browserName }, testInfo) => {
  ownedBrowser = await playwright[browserName].launch({ channel: testInfo.project.use.channel })
  const context = await ownedBrowser.newContext()
  page = await context.newPage()
})

test.afterAll(async () => {
  try {
    if (page && !page.isClosed()) {
      await test.step('finish fixture handlers', () => page.unrouteAll({ behavior: 'wait' }))
      await test.step('close the signed-in page target', () =>
        page.close({ runBeforeUnload: false }))
    }
  } finally {
    if (ownedBrowser) {
      await test.step('close the administrator browser', () => ownedBrowser.close())
    }
  }
})

test('first sign-in requires setting up two-step verification', async () => {
  await enterPassword(page, accounts.admin)
  await expect(page.getByRole('heading', { name: 'تفعيل التحقق بخطوتين' })).toBeVisible()
  await expect(page.getByRole('img', { name: /رمز QR/ })).toBeVisible()

  const secret = (await page.locator('details code').textContent())?.trim() ?? ''
  expect(secret).toMatch(/^[A-Z2-7]{32}$/)
  await page.getByLabel('الرمز من التطبيق').fill(totp(secret))
  await page.getByRole('button', { name: 'تفعيل' }).click()

  await expect(page.getByRole('heading', { name: 'احفظ رموز الاسترداد' })).toBeVisible()
  await expect(page.locator('ul[dir="ltr"] li')).toHaveCount(10)
  const next = page.getByRole('button', { name: 'متابعة' })
  await expect(next).toBeDisabled()
  await page.getByLabel('حفظت الرموز في مكان آمن').check()
  await next.click()

  await expect(page).toHaveURL(/\/app$/)
  await expect(page.getByRole('heading', { name: /أهلاً/ })).toBeVisible()
})

test('registers a new child', async () => {
  await page.goto('/app/students/new')
  await page.getByLabel('اسم الطفل').fill(childName)
  await page.getByLabel('تاريخ الميلاد').fill('2022-03-15')
  const form = page.locator('main form')
  await form.getByLabel('الفرع').selectOption({ index: 1 })
  await form.getByLabel('الفصل').selectOption({ index: 1 })
  const guardian = form.getByRole('group', { name: 'ولي أمر 1' })
  await guardian.getByRole('textbox', { name: 'الاسم', exact: true }).fill('ولي أمر الاختبار')
  await guardian.getByRole('textbox', { name: 'رقم الهاتف' }).fill('01012345678')
  // Only one guardian for this child: remove the empty second form.
  await form.getByRole('group', { name: 'ولي أمر 2' }).getByRole('button', { name: 'حذف' }).click()
  await page.getByLabel('ولي الأمر اطلع على التعليمات ووافق عليها').check()
  await page.getByRole('button', { name: 'حفظ التسجيل' }).click()

  await expectToast(page, 'تم تسجيل الطفل')
  await expect(page).toHaveURL(/\/app\/students\/[0-9a-f-]{36}$/)
  await expect(page.getByRole('heading', { name: childName })).toBeVisible()
})

test('records a payment from the child file', async () => {
  await page.getByRole('tab', { name: 'الرسوم' }).click()
  await page.getByRole('button', { name: 'تسجيل دفعة' }).click()
  const dialog = page.getByRole('dialog', { name: 'تسجيل دفعة' })
  await dialog.getByLabel('المبلغ (ج.م)').fill('750')
  await dialog.getByRole('button', { name: 'تسجيل' }).click()
  await expectToast(page, /تم التسجيل|تم تسجيل الدفعة/)
})

test('the new child is found by search', async () => {
  await page.goto('/app/students')
  await page.getByRole('searchbox').fill(childName)
  await expect(page.getByText(childName).first()).toBeVisible()
  const row = page.getByRole('row').filter({ hasText: childName })
  await row.focus()
  await row.press('Enter')
  await expect(page).toHaveURL(/\/app\/students\/[0-9a-f-]{36}\?returnTo=/)
  await page.locator('main').getByRole('link', { name: 'العودة للطلاب', exact: true }).click()
  await expect(page.getByRole('searchbox')).toHaveValue(childName)
})

test('transport never saves an empty rider list when its saved baseline cannot load', async () => {
  await page.goto('/app/transport')
  await page.getByRole('button', { name: 'خط جديد', exact: true }).click()
  const create = page.getByRole('dialog', { name: 'خط جديد', exact: true })
  await create.getByLabel('اسم الخط').fill('خط اختبار التحميل')
  await create.getByRole('button', { name: 'حفظ', exact: true }).click()
  await expect(create).not.toBeVisible()
  await page.getByRole('button', { name: 'الأطفال', exact: true }).first().click()
  const riders = page.getByRole('dialog', { name: /^أطفال خط/ })
  await riders.getByRole('checkbox').first().check()
  await riders.getByRole('button', { name: /^حفظ \(1\)$/ }).click()
  await expect(riders).not.toBeVisible()
  let writes = 0
  const matcher = '**/api/transport/routes/*'
  await page.route(matcher, async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 503,
        json: { error: { code: 'UNAVAILABLE', message: 'Synthetic read failure' } },
      })
    } else {
      writes++
      await route.continue()
    }
  })
  try {
    await page.goto('/app/transport')
    await page.getByRole('button', { name: 'الأطفال', exact: true }).first().click()
    const dialog = page.getByRole('dialog', { name: /^أطفال خط/ })
    await expect(dialog.getByRole('button', { name: /^حفظ \(\d+\)$/ })).toBeDisabled()
    await expect(dialog.getByRole('button', { name: 'إعادة المحاولة', exact: true })).toBeVisible()
    expect(writes).toBe(0)
  } finally {
    if (!page.isClosed()) {
      await page.unroute(matcher)
      await page.keyboard.press('Escape')
    }
  }
})

test('branch changes never reuse an attendance, curriculum or report class from the old branch', async () => {
  await page.goto('/app/attendance')
  const branch = page.getByRole('banner').getByRole('combobox', { name: 'الفرع', exact: true })
  await expect.poll(() => branch.locator('option').count()).toBeGreaterThanOrEqual(3)
  const branchIds = await branch
    .locator('option')
    .evaluateAll((options) =>
      options.map((option) => (option as HTMLOptionElement).value).filter(Boolean),
    )
  expect(branchIds.length).toBeGreaterThanOrEqual(2)
  const [a, b] = branchIds as [string, string, ...string[]]
  const readClasses = async (id: string) => {
    const response = page.waitForResponse(
      (response) =>
        response.url().includes('/api/classes?') &&
        new URL(response.url()).searchParams.get('branchId') === id,
    )
    await branch.selectOption(id)
    return (await (await response).json()).items as { id: string; branchId: string }[]
  }
  const classesA = await readClasses(a)
  await page.getByLabel('الفصل', { exact: true }).selectOption(classesA[0]!.id)
  const classesB = await readClasses(b)
  await expect(page.getByLabel('الفصل', { exact: true })).toHaveValue(classesB[0]!.id)
  await expect(page.getByRole('button', { name: 'حاضر', exact: true }).first()).toBeVisible()

  await page.goto('/app/lms')
  await expect(page.getByLabel('الفصل', { exact: true })).toHaveValue(classesB[0]!.id)
  const oldIds = new Set(classesB.map((cls) => cls.id))
  const curriculumCalls: string[] = []
  const observe = (request: Request) => {
    const match = new URL(request.url()).pathname.match(/\/api\/lms\/classes\/([^/]+)\/subjects/)
    if (match) curriculumCalls.push(match[1]!)
  }
  page.on('request', observe)
  await branch.selectOption(a)
  await expect(page.getByLabel('الفصل', { exact: true })).toHaveValue(classesA[0]!.id)
  await expect.poll(() => curriculumCalls.includes(classesA[0]!.id)).toBe(true)
  expect(curriculumCalls.some((id) => oldIds.has(id))).toBe(false)
  page.off('request', observe)

  await page.goto('/app/reports')
  await page.getByLabel('الفصل', { exact: true }).selectOption(classesA[0]!.id)
  const nextReport = page.waitForResponse(
    (response) =>
      response.url().includes('/api/reports/students?') &&
      new URL(response.url()).searchParams.get('branchId') === b,
  )
  await branch.selectOption(b)
  const url = new URL((await nextReport).url())
  expect(url.searchParams.get('classId')).toBeNull()
  await expect(page.getByLabel('الفصل', { exact: true })).toHaveValue('')
  await branch.selectOption('')
})

for (const failure of readFailures) {
  test(`staff, teachers and curriculum ${failure} stay errors and Retry restores reads`, async () => {
    test.setTimeout(90_000)
    await adminQueryErrors(page, failure)
  })
}

test('cancelling health and salary editing discards only the unsaved draft', async () => {
  await page.goto('/app/students')
  await page.getByRole('searchbox').fill(childName)
  await page.getByRole('row').filter({ hasText: childName }).click()
  await page.getByRole('tab', { name: 'الصحة', exact: true }).click()
  await page.getByRole('button', { name: 'تعديل', exact: true }).click()
  const allergies = page.getByLabel('الحساسية', { exact: true })
  const original = await allergies.inputValue()
  await allergies.fill('مسودة اختبار غير محفوظة')
  await page.getByRole('button', { name: 'إلغاء', exact: true }).click()
  await page.getByRole('button', { name: 'تعديل', exact: true }).click()
  await expect(allergies).toHaveValue(original)
  await page.getByRole('button', { name: 'إلغاء', exact: true }).click()

  await page.goto('/app/users')
  await page.getByRole('link', { name: 'عرض ملف معلمة KG1 فرع المعادي', exact: true }).click()
  // Use the heading's card rather than relying on the responsive CSS layout.
  const card = page
    .getByRole('heading', { name: 'الراتب والتعيين', exact: true })
    .locator('..')
    .locator('..')
  await card.getByRole('button', { name: 'تعديل', exact: true }).click()
  const amount = card.getByLabel('الراتب الأساسي (ج.م)', { exact: true })
  const saved = await amount.inputValue()
  await amount.fill('12345')
  await card.getByRole('button', { name: 'إلغاء', exact: true }).click()
  await card.getByRole('button', { name: 'تعديل', exact: true }).click()
  await expect(amount).toHaveValue(saved)
  await card.getByRole('button', { name: 'إلغاء', exact: true }).click()
})

test('server enrollment errors identify the guardian, pickup section and fee, and focus the first field', async () => {
  await page.goto('/app/students/new')
  await page.getByLabel('اسم الطفل').fill('طفل اختبار أخطاء الخادم')
  await page.getByLabel('تاريخ الميلاد').fill('2022-03-15')
  const form = page.locator('main form')
  await form.getByLabel('الفرع').selectOption({ index: 1 })
  await form.getByLabel('الفصل').selectOption({ index: 1 })
  const guardian = form.getByRole('group', { name: 'ولي أمر 1' })
  await guardian.getByRole('textbox', { name: 'الاسم', exact: true }).fill('ولي أمر اختبار الأخطاء')
  const phone = guardian.getByRole('textbox', { name: 'رقم الهاتف' })
  await phone.fill('01012345678')
  await form
    .getByRole('group', { name: 'ولي أمر 2' })
    .getByRole('button', { name: 'حذف', exact: true })
    .click()
  await page.getByLabel('ولي الأمر اطلع على التعليمات ووافق عليها').check()
  await page.route('**/api/students', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    await route.fulfill({
      status: 422,
      json: {
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Synthetic enrollment validation',
          details: [
            { path: 'guardians.0.phone', message: 'Each guardian needs a different phone number' },
            {
              path: 'pickups',
              message: 'تجاوز عدد الأشخاص المسموح لهم بالاستلام في اختبار الخادم',
            },
            { path: 'enrollment.monthlyFeeMinor', message: 'قيمة رسوم غير صالحة في اختبار الخادم' },
          ],
        },
      },
    })
  })
  await page.getByRole('button', { name: 'حفظ التسجيل', exact: true }).click()
  await expect(phone).toHaveAttribute('aria-invalid', 'true')
  await expect(phone).toBeFocused()
  await expect(page.getByLabel('الاشتراك الشهري (ج.م)', { exact: true })).toHaveAttribute(
    'aria-invalid',
    'true',
  )
  await expect(form.getByRole('alert').first()).toContainText('الأشخاص المسموح لهم بالاستلام')
  await expect(form.getByRole('alert').first()).toContainText('الرسوم والتسجيل')
  await page.unroute('**/api/students')
  // Leave through the same draft guard a user sees; no synthetic child was saved.
  await page.getByRole('link', { name: 'الطلاب', exact: true }).first().click()
  const dialog = page.getByRole('dialog', { name: 'تغييرات غير محفوظة', exact: true })
  await dialog.getByRole('button', { name: 'تجاهل التغييرات', exact: true }).click()
  await expect(page).toHaveURL(/\/app\/students$/)
})

test('CMS drafts stay private until publication, then render as safe bilingual text', async () => {
  const slug = `browser-story-${Date.now()}`
  const title = `مقال اختبار ${Date.now()}`
  await page.goto('/app/cms')
  await page.getByRole('button', { name: 'محتوى جديد' }).click()
  const editor = page.getByRole('dialog')
  await editor.getByLabel('الرابط المختصر').fill(slug)
  await editor.getByLabel('العنوان العربي').fill(title)
  await editor.getByLabel('النص الكامل').fill('نص عربي محفوظ للمقال.')
  await editor.getByRole('button', { name: 'English', exact: true }).click()
  await editor.getByLabel('English title').fill('Browser test journal article')
  await editor
    .getByLabel('Full text')
    .fill('<script>window.injected = true</script>\n\nA published article written by the academy.')
  await editor.getByRole('button', { name: 'حفظ المحتوى' }).click()
  await expectToast(page, 'تم حفظ المحتوى')
  await expect(editor).toHaveCount(0)
  const publicBefore = await page.request.get('/api/public/site')
  expect(JSON.stringify(await publicBefore.json())).not.toContain(slug)
  const card = page
    .locator('main li')
    .filter({ has: page.getByRole('heading', { name: title, exact: true }) })
  await card.getByRole('button', { name: 'تعديل', exact: true }).click()
  await page.getByRole('dialog').getByLabel('منشور على الموقع').check()
  await page.getByRole('dialog').getByRole('button', { name: 'حفظ المحتوى' }).click()
  await expectToast(page, 'تم حفظ المحتوى')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect
    .poll(async () => (await page.request.get(`/en/blog/${slug}`)).status(), { timeout: 45_000 })
    .toBe(200)
  await page.goto(`/en/blog/${slug}`)
  await expect(page.getByRole('heading', { name: 'Browser test journal article' })).toBeVisible()
  await expect(
    page.getByText('<script>window.injected = true</script>', { exact: true }),
  ).toBeVisible()
  expect(await page.evaluate(() => 'injected' in window)).toBe(false)
})

test('website requests persist and can be marked contacted', async () => {
  const name = `طلب موقع اختبار ${Date.now()}`
  const submitted = await page.request.post('/api/public/enquiries', {
    headers: { [CSRF_HEADER]: CSRF_VALUE },
    data: {
      kind: 'contact',
      locale: 'ar',
      name,
      phone: '01012345678',
      message: 'أرغب في معرفة تفاصيل الالتحاق.',
      consent: true,
      website: '',
    },
  })
  expect(submitted.status()).toBe(202)
  await page.goto('/app/enquiries')
  const card = page
    .locator('main li')
    .filter({ has: page.getByRole('heading', { name, exact: true }) })
  await expect(card).toBeVisible()
  await card.getByLabel('تحديث الحالة').selectOption('contacted')
  await expectToast(page, 'تم تحديث حالة الطلب')
  await expect(card.getByText('تم التواصل', { exact: true }).first()).toBeVisible()
  await page.reload()
  await expect(card.getByLabel('تحديث الحالة')).toHaveValue('contacted')
})

test('all 31 meetings remain reachable after a failed second page and retry', async () => {
  const rows = Array.from({ length: 31 }, (_, index) => ({
    id: fixtureId(1, index),
    branchId: fixtureId(9, 0),
    title: `اجتماع ترقيم ${String(index + 1).padStart(3, '0')}`,
    audience: 'both',
    startsAt: '2026-10-20T09:00:00.000Z',
    meetingUrl: null,
    notes: '',
  }))
  let failNext = true
  const cursors: (string | null)[] = []
  const matcher = '**/api/meetings?*'
  await page.route(matcher, async (route) => {
    const request = route.request()
    expect(request.method()).toBe('GET')
    const cursor = new URL(request.url()).searchParams.get('cursor')
    cursors.push(cursor)
    if (cursor && failNext)
      return route.fulfill({
        status: 500,
        json: { error: { code: 'INTERNAL', message: 'Synthetic second meeting page failure' } },
      })
    await route.fulfill({ json: fixturePage(request, rows) })
  })
  try {
    await page.goto('/app/meetings')
    const cards = page.locator('main li').filter({ has: page.getByRole('heading', { level: 2 }) })
    const more = page.getByRole('button', { name: 'عرض المزيد من الاجتماعات', exact: true })
    await expect(cards).toHaveCount(30)
    await more.click()
    const retry = page.getByRole('button', { name: 'إعادة المحاولة', exact: true })
    await expect(retry).toBeVisible()
    await expect(page.getByText('لا توجد اجتماعات', { exact: true })).toHaveCount(0)
    failNext = false
    await retry.click()
    await expect(retry).toHaveCount(0)
    // Some infinite queries refetch their saved pages before exposing the next cursor again.
    if (await more.isVisible()) await more.click()
    await expect(cards).toHaveCount(31)
    await expect(page.getByRole('heading', { name: rows[30]!.title, exact: true })).toBeVisible()
    expect(new Set(await cards.getByRole('heading', { level: 2 }).allTextContents()).size).toBe(31)
    await expect(more).toHaveCount(0)
    expect(cursors.filter(Boolean).length).toBeGreaterThanOrEqual(2)
  } finally {
    await page.unroute(matcher)
  }
})

test('all 101 users and students are accessible without duplicate list rows', async () => {
  for (const kind of ['users', 'students'] as const) {
    const rows = Array.from({ length: 101 }, (_, index) => ({
      id: fixtureId(kind === 'users' ? 2 : 3, index),
      name: `${kind === 'users' ? 'موظف' : 'طالب'} ترقيم ${String(index + 1).padStart(3, '0')}`,
      status: 'active',
      role: 'teacher',
      email: null,
      phone: null,
      branchIds: [],
      activated: true,
      lastLoginAt: null,
      dob: '2022-03-15',
      className: 'فصل اختبار الترقيم',
      branchName: 'فرع اختبار الترقيم',
      guardianName: 'ولي أمر اختبار الترقيم',
      guardianPhone: null,
    }))
    let failNext = kind === 'users'
    const cursors: (string | null)[] = []
    const matcher = `**/api/${kind}?*`
    await page.route(matcher, async (route) => {
      const request = route.request()
      expect(request.method()).toBe('GET')
      const cursor = new URL(request.url()).searchParams.get('cursor')
      cursors.push(cursor)
      if (cursor && failNext)
        return route.fulfill({
          status: 500,
          json: { error: { code: 'INTERNAL', message: 'Synthetic second user page failure' } },
        })
      await route.fulfill({ json: fixturePage(request, rows) })
    })
    try {
      await page.goto(`/app/${kind}`)
      const table = page.getByRole('table', {
        name: kind === 'users' ? 'قائمة الموظفين' : 'قائمة الطلاب',
        exact: true,
      })
      const more = page.getByRole('button', { name: 'عرض المزيد', exact: true })
      await expect(table.getByRole('row')).toHaveCount(31)
      if (failNext) {
        await more.click()
        const retry = page.getByRole('button', { name: 'إعادة المحاولة', exact: true })
        await expect(retry).toBeVisible()
        await expect(page.getByText('لا يوجد موظفون مطابقون', { exact: true })).toHaveCount(0)
        failNext = false
        await retry.click()
        await expect(retry).toHaveCount(0)
      }
      for (const expectedCount of [61, 91, 102]) {
        if ((await table.getByRole('row').count()) < expectedCount) await more.click()
        await expect(table.getByRole('row')).toHaveCount(expectedCount)
      }
      await expect(table.getByRole('row')).toHaveCount(102)
      const names = await table.locator('tbody tr td:first-child').allTextContents()
      expect(new Set(names).size).toBe(101)
      await expect(table.getByText(rows[100]!.name, { exact: true })).toBeVisible()
      const pageCursors = [...new Set(cursors.filter(Boolean))]
      expect(pageCursors).toHaveLength(3)
    } finally {
      await page.unroute(matcher)
    }
  }
})

test('the class editor loads all 101 teachers and retries the failed cursor without duplicating an assigned teacher', async () => {
  await page.goto('/app/classes')
  const branchId = await availableBranchId()
  const teachers = Array.from({ length: 101 }, (_, index) => ({
    id: fixtureId(4, index),
    name: `معلم ترقيم ${String(index + 1).padStart(3, '0')}`,
  }))
  const cls = {
    id: fixtureId(9, 1),
    branchId,
    name: 'فصل اختبار ترقيم المعلمين',
    capacity: 20,
    ageMin: 2,
    ageMax: 5,
    status: 'active',
    studentCount: 0,
    teachers: [teachers[0]],
  }
  const classesMatcher = /\/api\/classes(?:\?.*)?$/
  const teachersMatcher = '**/api/teachers?*'
  let failNext = true
  let writes = 0
  const cursors: (string | null)[] = []
  const observe = (request: Request) => {
    if (new URL(request.url()).pathname.startsWith('/api/classes') && request.method() !== 'GET')
      writes++
  }
  page.on('request', observe)
  await page.route(classesMatcher, (route) => route.fulfill({ json: { items: [cls] } }))
  await page.route(teachersMatcher, async (route) => {
    const request = route.request()
    const cursor = new URL(request.url()).searchParams.get('cursor')
    cursors.push(cursor)
    if (cursor && failNext)
      return route.fulfill({
        status: 500,
        json: { error: { code: 'INTERNAL', message: 'Synthetic second teacher page failure' } },
      })
    await route.fulfill({ json: fixturePage(request, teachers) })
  })
  try {
    await page.reload()
    await page.getByRole('button', { name: 'تعديل', exact: true }).click()
    const editor = page.getByRole('dialog', { name: `تعديل ${cls.name}`, exact: true })
    const more = editor.getByRole('button', { name: 'عرض المزيد من المعلمين', exact: true })
    const assigned = editor.getByRole('checkbox', { name: teachers[0]!.name, exact: true })
    await expect(editor.getByRole('checkbox')).toHaveCount(30)
    await expect(assigned).toBeChecked()
    await more.click()
    const retry = editor.getByRole('button', { name: 'إعادة المحاولة', exact: true })
    await expect(retry).toBeVisible()
    await expect(editor.getByRole('button', { name: 'حفظ', exact: true })).toBeDisabled()
    await expect(assigned).toBeChecked()
    failNext = false
    await retry.click()
    await expect(editor.getByRole('checkbox')).toHaveCount(60)
    for (const expectedCount of [90, 101]) {
      await more.click()
      await expect(editor.getByRole('checkbox')).toHaveCount(expectedCount)
    }
    await expect(assigned).toHaveCount(1)
    await expect(assigned).toBeChecked()
    const last = editor.getByRole('checkbox', { name: teachers[100]!.name, exact: true })
    await last.check()
    await expect(last).toBeChecked()
    await expect(editor.getByRole('button', { name: 'حفظ', exact: true })).toBeEnabled()
    await expect(more).toHaveCount(0)
    expect([...new Set(cursors.filter(Boolean))]).toHaveLength(3)
    expect(writes).toBe(0)
    await page.keyboard.press('Escape')
    await expect(editor).toHaveCount(0)
  } finally {
    page.off('request', observe)
    await page.unroute(classesMatcher)
    await page.unroute(teachersMatcher)
  }
})

test('the transport picker reaches child 101 and keeps a saved rider visible only once', async () => {
  await page.goto('/app/transport')
  const branchId = await availableBranchId()
  const students = Array.from({ length: 101 }, (_, index) => ({
    id: fixtureId(5, index),
    name: `طفل خط ترقيم ${String(index + 1).padStart(3, '0')}`,
  }))
  const bus = {
    id: fixtureId(9, 2),
    branchId,
    name: 'خط اختبار الترقيم',
    busName: '',
    driverName: '',
    kind: 'round_trip',
    feeMinor: 0,
    status: 'active',
    riderCount: 1,
    notes: '',
  }
  const matchers = [
    /\/api\/transport\/routes(?:\?.*)?$/,
    `**/api/transport/routes/${bus.id}`,
    '**/api/students?*',
  ]
  let writes = 0
  const observe = (request: Request) => {
    if (new URL(request.url()).pathname.startsWith('/api/transport') && request.method() !== 'GET')
      writes++
  }
  page.on('request', observe)
  await page.route(matchers[0]!, (route) => route.fulfill({ json: { items: [bus] } }))
  await page.route(matchers[1]!, (route) =>
    route.fulfill({ json: { ...bus, riders: [students[0]] } }),
  )
  await page.route(matchers[2]!, (route) =>
    route.fulfill({ json: fixturePage(route.request(), students) }),
  )
  try {
    await page.reload()
    await page.getByRole('button', { name: 'الأطفال', exact: true }).click()
    const editor = page.getByRole('dialog', { name: `أطفال خط ${bus.name}`, exact: true })
    const more = editor.getByRole('button', { name: 'عرض المزيد من الأطفال', exact: true })
    await expect(editor.getByRole('checkbox')).toHaveCount(30)
    for (const expectedCount of [60, 90, 101]) {
      await more.click()
      await expect(editor.getByRole('checkbox')).toHaveCount(expectedCount)
    }
    const saved = editor.getByRole('checkbox', { name: students[0]!.name, exact: true })
    await expect(saved).toHaveCount(1)
    await expect(saved).toBeChecked()
    const last = editor.getByRole('checkbox', { name: students[100]!.name, exact: true })
    await last.check()
    await expect(last).toBeChecked()
    await expect(editor.getByRole('button', { name: 'حفظ (2)', exact: true })).toBeEnabled()
    await expect(more).toHaveCount(0)
    expect(writes).toBe(0)
    await page.keyboard.press('Escape')
    await expect(editor).toHaveCount(0)
  } finally {
    page.off('request', observe)
    for (const matcher of matchers) await page.unroute(matcher)
  }
})

test('staff attendance waits for both 101-person pages and preserves the last saved mark after retry', async () => {
  const staff = Array.from({ length: 101 }, (_, index) => ({
    id: fixtureId(6, index),
    name: `موظف حضور ترقيم ${String(index + 1).padStart(3, '0')}`,
    role: 'teacher',
    status: 'active',
  }))
  const marks = staff.map((person, index) => ({
    id: fixtureId(7, index),
    userId: person.id,
    status: index === 100 ? 'late' : 'present',
    note: '',
  }))
  const usersMatcher = '**/api/users?*'
  const marksMatcher = '**/api/attendance/staff?*'
  let failLastMark = true
  const userLimits: string[] = []
  const markCursors: (string | null)[] = []
  await page.route(usersMatcher, (route) => {
    userLimits.push(new URL(route.request().url()).searchParams.get('limit')!)
    return route.fulfill({ json: fixturePage(route.request(), staff) })
  })
  await page.route(marksMatcher, async (route) => {
    const request = route.request()
    const cursor = new URL(request.url()).searchParams.get('cursor')
    markCursors.push(cursor)
    if (cursor && failLastMark)
      return route.fulfill({
        status: 500,
        json: { error: { code: 'INTERNAL', message: 'Synthetic final staff mark page failure' } },
      })
    await route.fulfill({ json: fixturePage(request, marks) })
  })
  try {
    await page.goto('/app/attendance')
    await page.getByRole('tab', { name: 'الموظفون', exact: true }).click()
    const retry = page.getByRole('button', { name: 'إعادة المحاولة', exact: true })
    await expect(retry).toBeVisible()
    await expect(page.getByRole('button', { name: 'حفظ', exact: true })).toHaveCount(0)
    await expect(page.getByRole('group', { name: staff[100]!.name, exact: true })).toHaveCount(0)
    failLastMark = false
    await retry.click()
    const groups = page
      .getByRole('group')
      .filter({ has: page.getByRole('button', { name: 'حاضر', exact: true }) })
    await expect(groups).toHaveCount(101)
    const last = page.getByRole('group', { name: staff[100]!.name, exact: true })
    await expect(last.getByRole('button', { name: 'متأخر', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await expect(last.getByRole('button', { name: 'حاضر', exact: true })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    await expect(page.getByRole('button', { name: 'حفظ', exact: true })).toBeDisabled()
    expect(userLimits).toEqual(['100', '100'])
    expect(markCursors.filter(Boolean).length).toBeGreaterThanOrEqual(2)
  } finally {
    await page.unroute(usersMatcher)
    await page.unroute(marksMatcher)
  }
})

test('payroll rapid clicks, inline amounts and failed-response retries preserve one command', async () => {
  await payrollClickCases(page)
})

test('ten attendance drafts survive transitions, failed saves and reconnection', async () => {
  test.setTimeout(180_000)
  await attendanceDraftCases(page)
})

test('health and salary conflicts preserve drafts until explicit reload', async () => {
  test.setTimeout(120_000)
  await editConflictCases(page)
})
test('custom roles can be created, cloned, assigned and changed after reviewing affected users', async () => {
  test.setTimeout(180_000)
  await customRoleJourney(page)
})

test('custom role drafts on mobile wait for a fresh read and survive offline retry without writes', async () => {
  test.setTimeout(120_000)
  await customRoleReadGuards(page)
})

test('custom role conflicts keep the draft and require explicit adoption before reviewing again', async () => {
  await customRoleConflict(page)
})

test('custom readonly roles see LMS empty states and salary details without edit or payout controls', async () => {
  test.setTimeout(120_000)
  await customRoleReadonlyViews(page)
})

test('education stages can be managed independently, assigned and archived without changing class names', async () => {
  test.setTimeout(180_000)
  await educationStageJourney(page)
})

test('signing out ends the session', async () => {
  await page.getByRole('button', { name: 'تسجيل الخروج' }).first().click()
  await expect(page).toHaveURL(/\/login/)
  await page.goto('/app')
  await expect(page).toHaveURL(/\/login\?next=%2Fapp/)
})
