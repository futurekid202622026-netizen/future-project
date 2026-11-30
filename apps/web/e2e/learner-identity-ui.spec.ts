import { expect, test } from './fixtures'
import { expectFinancialAccessibility } from './finance-accessibility'
import {
  fillLearner,
  fixtureLearners,
  independentLearner,
  learnerBranch,
  learnerId,
  learnerOtherBranch,
  learnerScreenshot,
  legacyLearnerId,
  noLearnerOverflow,
  refreshLearners,
} from './learner-identity-ui-fixtures'

test.use({ viewport: { width: 1440, height: 1000 }, colorScheme: 'light' })
test.afterEach(async ({ page }) => page.unrouteAll({ behavior: 'wait' }))

test('learner identity filters survive detail return and reload without service reads', async ({
  page,
}) => {
  const audit = await fixtureLearners(page)
  await page.goto(`/app/learners?q=اختبار&origin=independent&branch=${learnerBranch}`)
  await expect(page.getByRole('heading', { name: 'المتعلمون', exact: true })).toBeVisible()
  await expect(page.getByLabel('بحث المتعلمين')).toHaveValue('اختبار')
  await expect(page.getByLabel('نوع الملف')).toHaveValue('independent')
  await expect(page.getByLabel('فرع الملف')).toHaveValue(learnerBranch)
  await expect
    .poll(() =>
      audit.reads.some(
        (url) =>
          url.pathname === '/api/learners' &&
          url.searchParams.get('q') === 'اختبار' &&
          url.searchParams.get('origin') === 'independent' &&
          url.searchParams.get('branchId') === learnerBranch,
      ),
    )
    .toBe(true)
  await page.getByText(independentLearner.name, { exact: true }).click()
  await expect(
    page.getByRole('heading', { name: independentLearner.name, exact: true }),
  ).toBeVisible()
  await expect(page.getByRole('link', { name: 'فتح ملف الحضانة', exact: true })).toHaveCount(0)
  await page.getByRole('link', { name: 'العودة للمتعلمين', exact: true }).click()
  await expect(page).toHaveURL(/\/app\/learners\?/)
  await expect(page.getByLabel('بحث المتعلمين')).toHaveValue('اختبار')
  await page.reload()
  await expect(page.getByLabel('بحث المتعلمين')).toHaveValue('اختبار')
  await expect(page.getByLabel('نوع الملف')).toHaveValue('independent')
  await expect(page.getByLabel('فرع الملف')).toHaveValue(learnerBranch)
  await expectFinancialAccessibility(page)
  await noLearnerOverflow(page)
  await learnerScreenshot(page, 'learners-desktop.png')
  expect(audit.serviceReads).toEqual([])
  expect(audit.writes).toEqual([])
})

for (const actor of ['teacher', 'manager', 'custom'] as const) {
  test(`${actor} cannot unlock learner registry from student grants alone`, async ({ page }) => {
    const audit = await fixtureLearners(page, { actor, studentGrant: true })
    await page.goto('/app/learners')
    await expect(page.getByText('ليست لديك صلاحية عرض المتعلمين.', { exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'المتعلمون', exact: true })).toHaveCount(0)
    await page.goto('/app/learners/new')
    await expect(page.getByText('ليست لديك صلاحية إنشاء متعلم.', { exact: true })).toBeVisible()
    await page.goto(`/app/learners/${learnerId}`)
    await expect(page.getByText('ليست لديك صلاحية عرض ملف المتعلم.', { exact: true })).toBeVisible()
    expect(audit.reads).toEqual([])
    expect(audit.writes).toEqual([])
  })
}

test('readonly canonical identity does not create or edit and nursery link needs its own grant', async ({
  page,
}) => {
  const audit = await fixtureLearners(page, { actor: 'readonly' })
  await page.goto('/app/learners')
  await expect(page.getByText(independentLearner.name, { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'إنشاء متعلم خارجي', exact: true })).toHaveCount(0)
  await page.goto(`/app/learners/${legacyLearnerId}`)
  await expect(page.getByRole('heading', { name: 'قيد الحضانة', exact: true })).toBeVisible()
  await expect(page.getByText('منسحب', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'تعديل الهوية', exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'فتح ملف الحضانة', exact: true })).toHaveCount(0)
  expect(audit.serviceReads).toEqual([])
  expect(audit.writes).toEqual([])
})

test('legacy identity offers the existing nursery file only with the nursery grant', async ({
  page,
}) => {
  const audit = await fixtureLearners(page, { studentGrant: true })
  await page.goto(`/app/learners/${legacyLearnerId}`)
  await expect(page.getByRole('link', { name: 'فتح ملف الحضانة', exact: true })).toHaveAttribute(
    'href',
    `/app/students/${legacyLearnerId}`,
  )
  expect(audit.serviceReads).toEqual([])
  expect(audit.writes).toEqual([])
})

test('independent creation reuses one command after failed response and blocks double submit', async ({
  page,
}) => {
  let release: (() => void) | undefined
  const firstResponse = new Promise<void>((resolve) => {
    release = resolve
  })
  let attempt = 0
  const audit = await fixtureLearners(page, {
    write: async (route) => {
      attempt += 1
      if (attempt === 1) {
        await firstResponse
        return route.fulfill({
          status: 503,
          json: { error: { code: 'INTERNAL', message: 'Response unavailable' } },
        })
      }
      return route.fulfill({ status: 201, json: independentLearner })
    },
  })
  await page.goto('/app/learners/new')
  await fillLearner(page)
  await page.locator('form').evaluate((form) => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  await expect.poll(() => audit.writes.length).toBe(1)
  release?.()
  await expect(page.getByRole('button', { name: 'إنشاء الهوية', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: 'إنشاء الهوية', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/app/learners/${learnerId}$`))
  expect(audit.writes).toHaveLength(2)
  expect(audit.writes[0]?.postDataJSON()).toEqual({
    name: 'متعلم خارجي جديد للاختبار',
    dob: '2018-04-15',
    gender: 'girl',
    address: 'عنوان ملف تجريبي',
    registrationBranchId: learnerBranch,
  })
  expect(audit.writes[0]?.headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/)
  expect(audit.writes[1]?.headers()['idempotency-key']).toBe(
    audit.writes[0]?.headers()['idempotency-key'],
  )
  expect(audit.writes[1]?.postDataJSON()).toEqual(audit.writes[0]?.postDataJSON())
  expect(audit.serviceReads).toEqual([])
})

test('revision conflict preserves the draft and requires explicit reload before another save', async ({
  page,
}) => {
  let current = independentLearner
  const audit = await fixtureLearners(page, {
    detail: (route) => route.fulfill({ json: current }),
    write: (route) => {
      current = { ...independentLearner, name: 'نسخة الخادم الأحدث', revision: '9007199254740994' }
      return route.fulfill({
        status: 409,
        json: {
          error: { code: 'CONFLICT', message: 'This learner changed; reload before saving' },
        },
      })
    },
  })
  await page.goto(`/app/learners/${learnerId}`)
  await page.getByRole('button', { name: 'تعديل الهوية', exact: true }).click()
  await page
    .getByRole('textbox', { name: 'اسم المتعلم', exact: true })
    .fill('المسودة المحلية محفوظة')
  await page.getByRole('button', { name: 'حفظ الهوية', exact: true }).click()
  await expect(
    page.getByText('توجد نسخة أحدث من الهوية. احتفظنا بمسودتك ولم نستبدل بيانات الخادم.', {
      exact: true,
    }),
  ).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'اسم المتعلم', exact: true })).toHaveValue(
    'المسودة المحلية محفوظة',
  )
  await expect(page.getByRole('button', { name: 'حفظ الهوية', exact: true })).toBeDisabled()
  expect(audit.writes[0]?.postDataJSON().expectedRevision).toBe('9007199254740993')
  await page.getByRole('button', { name: 'تحميل أحدث نسخة وتجاهل المسودة', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'اسم المتعلم', exact: true })).toHaveValue(
    'نسخة الخادم الأحدث',
  )
  expect(audit.writes).toHaveLength(1)
  expect(audit.serviceReads).toEqual([])
})

test('forbidden identity detail refresh removes cached identity and its editor', async ({
  page,
}) => {
  let forbidden = false
  const audit = await fixtureLearners(page, {
    detail: (route) =>
      forbidden
        ? route.fulfill({
            status: 403,
            json: { error: { code: 'FORBIDDEN', message: 'Forbidden' } },
          })
        : route.fulfill({ json: independentLearner }),
  })
  await page.clock.install()
  await page.goto(`/app/learners/${learnerId}`)
  await page.getByRole('button', { name: 'تعديل الهوية', exact: true }).click()
  await page
    .getByRole('textbox', { name: 'اسم المتعلم', exact: true })
    .fill('مسودة يجب إخفاؤها عند سحب الحق')
  forbidden = true
  await refreshLearners(page)
  await expect(page.getByRole('button', { name: 'إعادة المحاولة', exact: true })).toBeVisible()
  await expect(
    page.getByRole('heading', { name: independentLearner.name, exact: true }),
  ).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: 'اسم المتعلم', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'حفظ الهوية', exact: true })).toHaveCount(0)
  expect(audit.writes).toEqual([])
})

test('forbidden next cursor removes the entire cached learner list', async ({ page }) => {
  const audit = await fixtureLearners(page, {
    list: (route, url) =>
      url.searchParams.has('cursor')
        ? route.fulfill({
            status: 403,
            json: { error: { code: 'FORBIDDEN', message: 'Forbidden' } },
          })
        : route.fulfill({ json: { items: [independentLearner], nextCursor: 'fixture-next' } }),
  })
  await page.goto('/app/learners')
  await expect(page.getByText(independentLearner.name, { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'عرض المزيد', exact: true }).click()
  await expect(page.getByRole('button', { name: 'إعادة المحاولة', exact: true })).toBeVisible()
  await expect(page.getByText(independentLearner.name, { exact: true })).toHaveCount(0)
  await expect(page.getByRole('table', { name: 'قائمة المتعلمين', exact: true })).toHaveCount(0)
  expect(audit.writes).toEqual([])
})

test('global branch change asks about the identity draft and discards it before the new scope', async ({
  page,
}) => {
  const audit = await fixtureLearners(page)
  await page.goto('/app/learners/new')
  await fillLearner(page)
  await page.getByRole('combobox', { name: 'الفرع', exact: true }).selectOption(learnerOtherBranch)
  const dialog = page.getByRole('dialog', { name: 'تغييرات غير محفوظة', exact: true })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'البقاء', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'اسم المتعلم', exact: true })).toHaveValue(
    'متعلم خارجي جديد للاختبار',
  )
  await page.getByRole('combobox', { name: 'الفرع', exact: true }).selectOption(learnerOtherBranch)
  await dialog.getByRole('button', { name: 'تجاهل التغييرات', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'اسم المتعلم', exact: true })).toHaveValue('')
  await expect(page.getByRole('combobox', { name: 'فرع إنشاء الملف', exact: true })).toHaveValue(
    learnerOtherBranch,
  )
  expect(audit.writes).toEqual([])
})

test('invalid learner filters and invalid identity links make no identity reads', async ({
  page,
}) => {
  const audit = await fixtureLearners(page)
  await page.goto('/app/learners?origin=unrecognized')
  await expect(
    page.getByText('اختر نوع ملف صالحاً أو امسح الفلاتر.', { exact: true }),
  ).toBeVisible()
  await page.goto('/app/learners?branch=unknown')
  await expect(
    page.getByText('فرع الملف غير متاح. اختر فرعاً من القائمة أو امسح الفلاتر.', { exact: true }),
  ).toBeVisible()
  await page.goto('/app/learners/not-an-id')
  await expect(page.getByText('رابط المتعلم غير صالح.', { exact: true })).toBeVisible()
  expect(audit.reads).toEqual([])
  expect(audit.writes).toEqual([])
})

test('a forbidden create hides identity fields without recording a service registration', async ({
  page,
}) => {
  const audit = await fixtureLearners(page, {
    write: (route) =>
      route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN', message: 'Forbidden' } } }),
  })
  await page.goto('/app/learners/new')
  await fillLearner(page)
  await page.getByRole('button', { name: 'إنشاء الهوية', exact: true }).click()
  await expect(
    page.getByText('لم تعد لديك صلاحية إنشاء المتعلم. أعد تحميل الصفحة للتحقق من الصلاحيات.', {
      exact: true,
    }),
  ).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'اسم المتعلم', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'إنشاء الهوية', exact: true })).toHaveCount(0)
  expect(audit.writes).toHaveLength(1)
  expect(audit.writes[0]?.url()).toContain('/api/learners')
  expect(audit.serviceReads).toEqual([])
})
