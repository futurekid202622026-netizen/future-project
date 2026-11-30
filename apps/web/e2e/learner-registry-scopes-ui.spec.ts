import { type LearnerRegistryRecord, type Permission } from '@fk/shared'
import { expect, test, type Page, type Request } from './fixtures'
import { accounts, signIn } from './helpers'
import { expectFinancialAccessibility } from './finance-accessibility'

const nurseryBranch = '00000000-0000-4000-8000-00000000fa01'
const serviceBranch = '00000000-0000-4000-8000-00000000fa02'
const learnerId = '00000000-0000-4000-8000-00000000fa03'
const basic: LearnerRegistryRecord = {
  accessLevel: 'basic',
  id: learnerId,
  name: 'متعلم مجموعة الخدمة المسموحة',
  ageYears: 7,
  gender: null,
  canEdit: false,
  editRestriction: 'read_only_role',
  nurseryEnrollment: null,
}
const identity: LearnerRegistryRecord = {
  accessLevel: 'identity',
  id: learnerId,
  name: 'متعلم أنشأه موظف دون صلاحية تعديل',
  dob: '2019-04-15',
  gender: null,
  address: 'عنوان مصطنع للواجهة',
  photoFileId: null,
  revision: '1',
  origin: 'independent',
  registrationBranchId: serviceBranch,
  registrationBranchName: 'فرع الخدمة فقط',
  createdAt: '2026-10-30T08:00:00.000Z',
  updatedAt: '2026-10-30T08:00:00.000Z',
  nurseryEnrollment: null,
  ageYears: 7,
  canEdit: false,
  editRestriction: 'missing_permission',
}

/** Genuine teacher sign-in; actor and registry business responses are explicit UI fixtures. */
async function fixtureScopedRegistry(page: Page, mode: 'basic' | 'create') {
  const reads: URL[] = [],
    writes: Request[] = [],
    privateReads: string[] = []
  let forbidden = false,
    canCreate = mode === 'create'
  await page.route('**/api/auth/me', async (route) => {
    const response = await route.fetch()
    const actual = (await response.json()) as { role: string }
    expect(actual.role).toBe('teacher')
    const permissions: Permission[] = ['dashboard', 'learners', 'learners.read']
    if (mode === 'create') permissions.push('learners.create')
    await route.fulfill({
      json: {
        ...actual,
        role: 'custom_staff',
        customRoleId: learnerId,
        scopeMode: mode === 'basic' ? 'classes' : 'branches',
        permissions,
        branchIds: [nurseryBranch],
        classIds: [],
      },
    })
  })
  await page.route(/\/api\/branches(?:\?|$)/, (route) =>
    route.fulfill({
      json: { items: [{ id: nurseryBranch, name: 'فرع حضانة مختلف', status: 'active' }] },
    }),
  )
  await page.route(/\/api\/(?:learners|family|finance|services)(?:\/|\?|$)/, async (route) => {
    const request = route.request(),
      url = new URL(request.url())
    if (!url.pathname.startsWith('/api/learners/scoped')) {
      privateReads.push(url.pathname)
      return route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
    }
    if (request.method() !== 'GET') {
      writes.push(request)
      return route.fulfill({ status: 201, json: identity })
    }
    reads.push(url)
    if (url.pathname === '/api/learners/scoped/branches')
      return route.fulfill({
        json: { items: [{ id: serviceBranch, name: 'فرع الخدمة فقط', canCreate }] },
      })
    if (forbidden) return route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
    const record = mode === 'basic' ? basic : identity
    return route.fulfill({
      json:
        url.pathname === '/api/learners/scoped' ? { items: [record], nextCursor: null } : record,
    })
  })
  await signIn(page, accounts.teacher, /\/app$/)
  return {
    reads,
    writes,
    privateReads,
    deny: () => (forbidden = true),
    removeCreateBranch: () => (canCreate = false),
  }
}

test.afterEach(async ({ page }) => page.unrouteAll({ behavior: 'wait' }))

test('service-only branch options support a basic view without origin inference or private requests and revoke cached data', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 320, height: 740 })
  const audit = await fixtureScopedRegistry(page, 'basic')
  await page.goto(`/app/learners?origin=independent&branch=${serviceBranch}`)
  await expect(
    page.getByText(
      'نوع ملف الهوية غير متاح في العرض الأساسي. امسح الفلاتر لعرض المتعلمين المسندين إليك.',
      {
        exact: true,
      },
    ),
  ).toBeVisible()
  expect(audit.reads.filter((url) => url.pathname === '/api/learners/scoped')).toEqual([])
  await page.getByRole('button', { name: 'مسح الفلاتر', exact: true }).click()
  await expect(page.getByText(basic.name, { exact: true })).toBeVisible()
  const branch = page.getByLabel('فرع الملف', { exact: true })
  await expect(branch.locator('option', { hasText: 'فرع الخدمة فقط' })).toHaveCount(1)
  await expect(branch.locator(`option[value="${nurseryBranch}"]`)).toHaveCount(0)
  await branch.selectOption(serviceBranch)
  await expect
    .poll(() => audit.reads.some((url) => url.searchParams.get('branchId') === serviceBranch))
    .toBe(true)
  await expect(page.getByLabel('نوع الملف', { exact: true })).toHaveCount(0)
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
  await page.screenshot({
    path: testInfo.outputPath('learner-service-only-filter-320.png'),
    fullPage: true,
  })
  await expectFinancialAccessibility(page)
  await page.goto(`/app/learners/${learnerId}/family`)
  await expect(page.getByText(/إدارة روابط الأسرة متاحة لمدير النظام فقط/)).toBeVisible()
  await page.goto(`/app/learners/${learnerId}/service-requests`)
  await expect(
    page.getByText('طلبات تسجيل الخدمات متاحة لمدير النظام فقط.', { exact: true }),
  ).toBeVisible()
  await page.goto(`/app/learners/${learnerId}/nursery/new`)
  await expect(
    page.getByText('ليست لديك صلاحية تسجيل المتعلم في الحضانة.', { exact: true }),
  ).toBeVisible()
  await page.goto(`/app/learners/${learnerId}`)
  await expect(page.getByText('بيانات تعليمية أساسية', { exact: true })).toBeVisible()
  await expect(page.getByText('تاريخ الميلاد', { exact: true })).toHaveCount(0)
  await expect(page.getByText('العنوان', { exact: true })).toHaveCount(0)
  expect(audit.privateReads).toEqual([])
  audit.deny()
  await page.clock.install()
  await page.clock.fastForward(31000)
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(page.getByRole('heading', { name: basic.name, exact: true })).toHaveCount(0)
  await expect(page.getByRole('alert').first()).toBeVisible()
  expect(audit.writes).toEqual([])
})

test('create grant uses eligible service branches without granting edit and an empty create scope blocks the form', async ({
  page,
}) => {
  const audit = await fixtureScopedRegistry(page, 'create')
  await page.goto('/app/learners/new')
  await expect(page.getByRole('combobox', { name: 'فرع إنشاء الملف', exact: true })).toHaveValue(
    serviceBranch,
  )
  await page.getByRole('textbox', { name: /^اسم المتعلم/ }).fill(identity.name)
  await page.getByLabel(/^تاريخ الميلاد/).fill('2019-04-15')
  await page.getByRole('button', { name: 'إنشاء الهوية', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/app/learners/${learnerId}$`))
  expect(audit.writes).toHaveLength(1)
  expect(audit.writes[0]!.postDataJSON().registrationBranchId).toBe(serviceBranch)
  expect(audit.writes[0]!.headers()['idempotency-key']).toBeTruthy()
  await expect(page.getByRole('button', { name: 'تعديل الهوية', exact: true })).toHaveCount(0)
  await expect(
    page.getByText('لديك صلاحية عرض البيانات؛ تعديل الهوية يحتاج صلاحية مستقلة.', { exact: true }),
  ).toBeVisible()
  audit.removeCreateBranch()
  await page.goto('/app/learners/new')
  await expect(
    page.getByText(
      'لا توجد فروع مسموح لك بإنشاء متعلم فيها. راجع أماكن العمل أو تكليفات الخدمات مع مدير النظام.',
      { exact: true },
    ),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: 'إنشاء الهوية', exact: true })).toHaveCount(0)
  expect(audit.writes).toHaveLength(1)
})
