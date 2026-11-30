import { expect, test } from './fixtures'
import {
  admittedLearner,
  admissionClass,
  fillAdmission,
  fixtureAdmission,
} from './learner-admission-ui-fixtures'
import {
  independentLearner,
  learnerBranch,
  learnerId,
  learnerOtherBranch,
  refreshLearners,
} from './learner-identity-ui-fixtures'

test.use({ viewport: { width: 1440, height: 1000 }, colorScheme: 'light' })
test.afterEach(async ({ page }) => page.unrouteAll({ behavior: 'wait' }))

test('nursery admission requires both canonical write and nursery write grants', async ({
  page,
}) => {
  const audit = await fixtureAdmission(page, { grant: false })
  await page.goto(`/app/learners/${learnerId}`)
  await expect(
    page.getByRole('heading', { name: independentLearner.name, exact: true }),
  ).toBeVisible()
  await expect(page.getByRole('link', { name: 'تسجيل في الحضانة', exact: true })).toHaveCount(0)
  const previousReads = audit.reads.length
  await page.goto(`/app/learners/${learnerId}/nursery/new`)
  await expect(
    page.getByText('ليست لديك صلاحية تسجيل المتعلم في الحضانة.', { exact: true }),
  ).toBeVisible()
  expect(audit.reads).toHaveLength(previousReads)
  expect(audit.writes).toEqual([])
})

for (const actor of ['teacher', 'manager', 'custom'] as const) {
  test(`${actor} cannot open canonical nursery admission with injected registry and nursery grants`, async ({
    page,
  }) => {
    const audit = await fixtureAdmission(page, { actor })
    await page.goto(`/app/learners/${learnerId}/nursery/new`)
    await expect(
      page.getByText('ليست لديك صلاحية تسجيل المتعلم في الحضانة.', { exact: true }),
    ).toBeVisible()
    expect(audit.reads).toEqual([])
    expect(audit.writes).toEqual([])
  })
}

test('existing nursery registration preserves identity provenance and offers its existing file', async ({
  page,
}) => {
  const audit = await fixtureAdmission(page, {
    detail: (route) => route.fulfill({ json: admittedLearner }),
  })
  await page.goto(`/app/learners/${learnerId}`)
  await expect(page.getByText('أنشئت كهوية مستقلة', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'قيد الحضانة', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'تسجيل في الحضانة', exact: true })).toHaveCount(0)
  await page.goto(`/app/learners/${learnerId}/nursery/new`)
  await expect(page.getByRole('heading', { name: 'قيد الحضانة موجود', exact: true })).toBeVisible()
  await expect(
    page.getByRole('link', { name: 'فتح ملف الحضانة الموجود', exact: true }),
  ).toHaveAttribute('href', `/app/students/${learnerId}`)
  await expect(page.locator('main form')).toHaveCount(0)
  expect(audit.writes).toEqual([])
})

test('minimal nursery admission grants can save without a class and do not read class choices', async ({
  page,
}) => {
  const audit = await fixtureAdmission(page, {
    classGrant: false,
    write: (route) =>
      route.fulfill({
        status: 201,
        json: {
          ...admittedLearner,
          nurseryEnrollment: {
            ...admittedLearner.nurseryEnrollment,
            classId: null,
            className: null,
          },
        },
      }),
  })
  await page.goto(`/app/learners/${learnerId}/nursery/new`)
  await fillAdmission(page, { noClass: true })
  await expect(page.getByRole('combobox', { name: 'الفصل', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: 'حفظ التسجيل', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/app/students/${learnerId}$`))
  expect(audit.reads.filter((url) => url.pathname === '/api/classes')).toEqual([])
  expect(audit.writes).toHaveLength(1)
  expect(audit.writes[0]?.postDataJSON().classId).toBeNull()
})

test('nursery admission reads the complete branch class list without pagination parameters', async ({
  page,
}) => {
  const laterClass = '00000000-0000-4000-8000-00000000fc06'
  const audit = await fixtureAdmission(page, {
    classes: (route) =>
      route.fulfill({
        json: {
          items: [
            {
              id: admissionClass,
              name: 'فصل التسجيل التجريبي',
              branchId: learnerBranch,
              status: 'active',
            },
            { id: laterClass, name: 'فصل إضافي', branchId: learnerBranch, status: 'active' },
          ],
        },
      }),
    write: (route) =>
      route.fulfill({
        status: 201,
        json: {
          ...admittedLearner,
          nurseryEnrollment: {
            ...admittedLearner.nurseryEnrollment,
            classId: laterClass,
            className: 'فصل إضافي',
          },
        },
      }),
  })
  await page.goto(`/app/learners/${learnerId}/nursery/new`)
  await fillAdmission(page)
  await page.getByRole('combobox', { name: 'الفصل', exact: true }).selectOption(laterClass)
  await page.getByRole('button', { name: 'حفظ التسجيل', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/app/students/${learnerId}$`))
  const classReads = audit.reads.filter((url) => url.pathname === '/api/classes')
  expect(classReads.length).toBeGreaterThan(0)
  expect(
    classReads.every(
      (url) =>
        url.searchParams.get('branchId') === learnerBranch &&
        !url.searchParams.has('cursor') &&
        !url.searchParams.has('limit'),
    ),
  ).toBe(true)
  expect(audit.writes[0]?.postDataJSON().classId).toBe(laterClass)
})

test('nursery registration reuses the identity UUID and entire application while retrying one command', async ({
  page,
}) => {
  let current = independentLearner
  let release: (() => void) | undefined
  const firstResponse = new Promise<void>((resolve) => {
    release = resolve
  })
  let attempt = 0
  const audit = await fixtureAdmission(page, {
    detail: (route) => route.fulfill({ json: current }),
    write: async (route, url) => {
      expect(url.pathname).toBe(`/api/learners/${learnerId}/nursery-enrollment`)
      attempt += 1
      if (attempt === 1) {
        await firstResponse
        return route.fulfill({
          status: 503,
          json: { error: { code: 'INTERNAL', message: 'Response unavailable' } },
        })
      }
      current = admittedLearner
      return route.fulfill({ status: 201, json: current })
    },
  })
  await page.goto(`/app/learners/${learnerId}`)
  await page.getByRole('link', { name: 'تسجيل في الحضانة', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/app/learners/${learnerId}/nursery/new$`))
  await expect(page.getByRole('textbox', { name: 'اسم الطفل', exact: true })).toHaveCount(0)
  await expect(page.locator('input[name="dob"]')).toHaveCount(0)
  await fillAdmission(page, { extras: true })
  await page.locator('main form').evaluate((form) => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  await expect.poll(() => audit.writes.length).toBe(1)
  release?.()
  await expect(page.getByRole('button', { name: 'حفظ التسجيل', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: 'حفظ التسجيل', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/app/students/${learnerId}$`))
  expect(audit.writes).toHaveLength(2)
  const body = audit.writes[0]?.postDataJSON()
  expect(Object.keys(body).sort()).toEqual(
    [
      'branchId',
      'classId',
      'enrollmentDate',
      'expectedRevision',
      'guardians',
      'health',
      'enrollment',
      'pickups',
    ].sort(),
  )
  expect(body).toMatchObject({
    expectedRevision: '9007199254740993',
    branchId: learnerBranch,
    classId: admissionClass,
    enrollmentDate: '2026-10-13',
    guardians: [
      {
        name: 'ولي أمر قيد المتعلم التجريبي',
        phone: '01012345678',
        relation: 'father',
        isPrimary: true,
        canPickup: true,
        nationalId: 'IDTEST123456',
      },
    ],
    health: {
      diseases: 'معلومة صحية مصطنعة',
      allergies: 'حساسية مصطنعة',
      notes: 'ملاحظة تسجيل مصطنعة',
    },
    enrollment: {
      consent: true,
      monthlyFeeMinor: 175025,
      feeCycle: 'monthly',
      shift: 'morning',
      birthCertificateReceived: true,
      receivedUniform: true,
      receivedBooks: true,
    },
    pickups: [{ name: 'مستلم مصطنع', relation: 'الخالة', phone: '01011112222' }],
  })
  expect(audit.writes[0]?.headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/)
  expect(audit.writes[1]?.headers()['idempotency-key']).toBe(
    audit.writes[0]?.headers()['idempotency-key'],
  )
  expect(audit.writes[1]?.postDataJSON()).toEqual(body)
  expect(audit.serviceReads.filter((path) => !path.startsWith('/api/students/'))).toEqual([])
})

test('revision conflict updates only identity after explicit refresh and retains the registration draft', async ({
  page,
}) => {
  let current = { ...independentLearner, name: 'أ' }
  let attempt = 0
  const audit = await fixtureAdmission(page, {
    detail: (route) => route.fulfill({ json: current }),
    write: (route) => {
      attempt += 1
      if (attempt === 1) {
        current = { ...current, name: 'هوية أحدث من الخادم', revision: '9007199254740994' }
        return route.fulfill({
          status: 409,
          json: { error: { code: 'CONFLICT', message: 'Identity changed' } },
        })
      }
      return route.fulfill({ status: 201, json: { ...admittedLearner, name: current.name } })
    },
  })
  await page.goto(`/app/learners/${learnerId}/nursery/new`)
  await fillAdmission(page)
  await page.getByRole('button', { name: 'حفظ التسجيل', exact: true }).click()
  await expect(
    page.getByText('تغيرت هوية المتعلم. احتفظنا بمسودة التسجيل؛ حمّل الهوية الأحدث قبل الحفظ.', {
      exact: true,
    }),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: 'حفظ التسجيل', exact: true })).toBeDisabled()
  const guardianName = page.locator('input[name="guardians.0.name"]')
  await expect(guardianName).toHaveValue('ولي أمر قيد المتعلم التجريبي')
  await page.getByRole('button', { name: 'تحميل أحدث هوية ومتابعة المسودة', exact: true }).click()
  await expect(page.getByText('هوية أحدث من الخادم', { exact: true })).toBeVisible()
  await expect(guardianName).toHaveValue('ولي أمر قيد المتعلم التجريبي')
  await expect(page.getByLabel('الاشتراك الشهري (ج.م)', { exact: true })).toHaveValue('1750.25')
  await page.getByRole('button', { name: 'حفظ التسجيل', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/app/students/${learnerId}$`))
  expect(audit.writes[0]?.postDataJSON().expectedRevision).toBe('9007199254740993')
  expect(audit.writes[1]?.postDataJSON().expectedRevision).toBe('9007199254740994')
  expect(audit.writes[1]?.postDataJSON().guardians).toEqual(
    audit.writes[0]?.postDataJSON().guardians,
  )
})

test('concurrent registration is recovered through the existing file without replacing the draft', async ({
  page,
}) => {
  let current = independentLearner
  const audit = await fixtureAdmission(page, {
    detail: (route) => route.fulfill({ json: current }),
    write: (route) => {
      current = admittedLearner
      return route.fulfill({
        status: 409,
        json: { error: { code: 'CONFLICT', message: 'Already registered' } },
      })
    },
  })
  await page.goto(`/app/learners/${learnerId}/nursery/new`)
  await fillAdmission(page)
  await page.getByRole('button', { name: 'حفظ التسجيل', exact: true }).click()
  await page.getByRole('button', { name: 'تحميل أحدث هوية ومتابعة المسودة', exact: true }).click()
  await expect(
    page.getByRole('link', { name: 'فتح ملف الحضانة الموجود', exact: true }),
  ).toHaveAttribute('href', `/app/students/${learnerId}`)
  await expect(page.locator('input[name="guardians.0.name"]')).toHaveValue(
    'ولي أمر قيد المتعلم التجريبي',
  )
  await expect(page.getByRole('button', { name: 'حفظ التسجيل', exact: true })).toBeDisabled()
  expect(audit.writes).toHaveLength(1)
})

test('lost registration response can be resolved by a fresh identity read without a duplicate registration', async ({
  page,
}) => {
  let current = independentLearner
  const audit = await fixtureAdmission(page, {
    detail: (route) => route.fulfill({ json: current }),
    write: (route) => {
      current = admittedLearner
      return route.fulfill({
        status: 503,
        json: { error: { code: 'INTERNAL', message: 'Response unavailable' } },
      })
    },
  })
  await page.clock.install()
  await page.goto(`/app/learners/${learnerId}/nursery/new`)
  await fillAdmission(page)
  await page.getByRole('button', { name: 'حفظ التسجيل', exact: true }).click()
  await expect(page.getByRole('button', { name: 'حفظ التسجيل', exact: true })).toBeEnabled()
  await refreshLearners(page)
  await expect(
    page.getByRole('link', { name: 'فتح ملف الحضانة الموجود', exact: true }),
  ).toBeVisible()
  await expect(page.locator('input[name="guardians.0.name"]')).toHaveValue(
    'ولي أمر قيد المتعلم التجريبي',
  )
  await expect(page.getByRole('button', { name: 'حفظ التسجيل', exact: true })).toBeDisabled()
  expect(audit.writes).toHaveLength(1)
})

test('permission failure after registration submission hides the entire application', async ({
  page,
}) => {
  const audit = await fixtureAdmission(page, {
    write: (route) =>
      route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN', message: 'Forbidden' } } }),
  })
  await page.goto(`/app/learners/${learnerId}/nursery/new`)
  await fillAdmission(page)
  await page.getByRole('button', { name: 'حفظ التسجيل', exact: true }).click()
  await expect(
    page.getByText(
      'لم تعد لديك صلاحية تسجيل هذا المتعلم في الحضانة. أعد تحميل الصفحة للتحقق من الصلاحيات.',
      { exact: true },
    ),
  ).toBeVisible()
  await expect(page.locator('main form')).toHaveCount(0)
  await expect(page.getByText(independentLearner.name, { exact: true })).toHaveCount(0)
  expect(audit.writes).toHaveLength(1)
})

test('permission failure refreshing an admission identity hides the cached identity and registration draft', async ({
  page,
}) => {
  let forbidden = false
  const audit = await fixtureAdmission(page, {
    detail: (route) =>
      forbidden
        ? route.fulfill({
            status: 403,
            json: { error: { code: 'FORBIDDEN', message: 'Forbidden' } },
          })
        : route.fulfill({ json: independentLearner }),
  })
  await page.clock.install()
  await page.goto(`/app/learners/${learnerId}/nursery/new`)
  await fillAdmission(page)
  forbidden = true
  await refreshLearners(page)
  await expect(page.getByRole('button', { name: 'إعادة المحاولة', exact: true })).toBeVisible()
  await expect(page.locator('main form')).toHaveCount(0)
  await expect(page.getByText(independentLearner.name, { exact: true })).toHaveCount(0)
  expect(audit.writes).toEqual([])
})

test('a forbidden class refresh hides cached class names and blocks admission writes', async ({
  page,
}) => {
  let forbidden = false
  const audit = await fixtureAdmission(page, {
    classes: (route) =>
      forbidden
        ? route.fulfill({
            status: 403,
            json: { error: { code: 'FORBIDDEN', message: 'Forbidden' } },
          })
        : route.fulfill({
            json: {
              items: [
                {
                  id: admissionClass,
                  name: 'فصل التسجيل التجريبي',
                  branchId: learnerBranch,
                  status: 'active',
                },
              ],
            },
          }),
  })
  await page.clock.install()
  await page.goto(`/app/learners/${learnerId}/nursery/new`)
  await fillAdmission(page)
  forbidden = true
  await refreshLearners(page)
  await expect(page.getByRole('button', { name: 'إعادة تحميل الفصول', exact: true })).toBeVisible()
  await expect(page.getByRole('option', { name: 'فصل التسجيل التجريبي', exact: true })).toHaveCount(
    0,
  )
  await expect(page.getByRole('button', { name: 'حفظ التسجيل', exact: true })).toBeDisabled()
  expect(audit.writes).toEqual([])
})

test('changing the global scope retains the admission draft until explicit discard', async ({
  page,
}) => {
  const audit = await fixtureAdmission(page)
  await page.goto(`/app/learners/${learnerId}/nursery/new`)
  await fillAdmission(page)
  await page.getByRole('combobox', { name: 'الفرع', exact: true }).selectOption(learnerOtherBranch)
  const dialog = page.getByRole('dialog', { name: 'تغييرات غير محفوظة', exact: true })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'البقاء', exact: true }).click()
  await expect(page.locator('input[name="guardians.0.name"]')).toHaveValue(
    'ولي أمر قيد المتعلم التجريبي',
  )
  await page.getByRole('combobox', { name: 'الفرع', exact: true }).selectOption(learnerOtherBranch)
  await dialog.getByRole('button', { name: 'تجاهل التغييرات', exact: true }).click()
  await expect(page.locator('input[name="guardians.0.name"]')).toHaveValue('')
  await expect(page.getByRole('combobox', { name: 'فرع الحضانة', exact: true })).toHaveValue(
    learnerOtherBranch,
  )
  expect(audit.writes).toEqual([])
})
