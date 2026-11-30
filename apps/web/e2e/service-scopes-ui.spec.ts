import { test, expect } from './fixtures'
import {
  serviceUi,
  service,
  group,
  serviceId,
  staffUiBranch,
  openServiceAssignments,
  fillServiceAssignment,
} from './service-scopes-ui-fixtures'
test.afterEach(async ({ page }) => page.unrouteAll({ behavior: 'wait' }))
test('a denied focus refresh removes cached catalog and group data', async ({ page }) => {
  let revoked = false
  await serviceUi(page, {
    actor: 'reader',
    handle: async (route) => {
      if (revoked) {
        await route.fulfill({
          status: 403,
          json: { error: { code: 'FORBIDDEN', message: 'scope withdrawn' } },
        })
        return true
      }
      return false
    },
  })
  await page.goto('/app/services')
  await page.getByRole('button', { name: `عرض مجموعات ${service.name}`, exact: true }).click()
  await expect(page.getByRole('heading', { name: group.name, exact: true })).toBeVisible()
  revoked = true
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await expect(page.getByRole('heading', { name: group.name, exact: true })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: service.name, exact: true })).toHaveCount(0)
})
test('duplicate create conflict permits editing and retrying the unsaved name', async ({
  page,
}) => {
  let first = true
  const audit = await serviceUi(page, {
    handle: async (route, url) => {
      if (first && route.request().method() === 'POST' && url.pathname === '/api/services') {
        first = false
        await route.fulfill({
          status: 409,
          json: { error: { code: 'CONFLICT', message: 'name exists' } },
        })
        return true
      }
      return false
    },
  })
  await page.goto('/app/services')
  await page.getByRole('button', { name: 'إضافة خدمة', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'إضافة خدمة', exact: true })
  await dialog.getByLabel(/^اسم الخدمة/).fill('اسم موجود')
  await dialog.getByRole('button', { name: 'حفظ الإعداد', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'حفظ الإعداد', exact: true })).toBeEnabled()
  await dialog.getByLabel(/^اسم الخدمة/).fill('اسم جديد')
  await dialog.getByRole('button', { name: 'حفظ الإعداد', exact: true }).click()
  await expect(dialog).toBeHidden()
  expect(audit.writes).toHaveLength(2)
})
test('admin creates a service and an online group with a specific branch', async ({ page }) => {
  const audit = await serviceUi(page)
  await page.goto('/app/services')
  await page.getByRole('button', { name: 'إضافة خدمة', exact: true }).click()
  let dialog = page.getByRole('dialog', { name: 'إضافة خدمة', exact: true })
  await dialog.getByLabel(/^اسم الخدمة/).fill('خدمة مصطنعة')
  await dialog.getByRole('button', { name: 'حفظ الإعداد', exact: true }).click()
  await expect(dialog).toBeHidden()
  expect(audit.writes[0]!.postDataJSON()).toEqual({ name: 'خدمة مصطنعة', status: 'active' })
  await page.getByRole('button', { name: `عرض مجموعات ${service.name}`, exact: true }).click()
  await page.getByRole('button', { name: 'إضافة مجموعة', exact: true }).click()
  dialog = page.getByRole('dialog', { name: 'إضافة مجموعة', exact: true })
  await dialog.getByLabel(/^اسم المجموعة/).fill('مجموعة مصطنعة')
  await dialog.getByLabel(/^فرع المجموعة/).selectOption(staffUiBranch)
  await dialog.getByLabel('طريقة تقديم المجموعة', { exact: true }).selectOption('online')
  await dialog.getByRole('button', { name: 'حفظ الإعداد', exact: true }).click()
  await expect(dialog).toBeHidden()
  expect(audit.writes[1]!.postDataJSON()).toEqual({
    name: 'مجموعة مصطنعة',
    status: 'active',
    branchId: staffUiBranch,
    deliveryMode: 'online',
  })
})
test('scoped reader sees assigned service groups without inheriting global nursery branch filter', async ({
  page,
}) => {
  const audit = await serviceUi(page, { actor: 'reader' })
  await page.goto('/app/services')
  await expect(page.getByRole('button', { name: 'إضافة خدمة', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: `عرض مجموعات ${service.name}`, exact: true }).click()
  await expect(page.getByRole('heading', { name: group.name, exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'إضافة مجموعة', exact: true })).toHaveCount(0)
  expect(
    audit.reads
      .filter((u) => u.pathname.includes('/services'))
      .every((u) => !u.searchParams.has('branchId')),
  ).toBe(true)
  expect(audit.writes).toEqual([])
})
test('denied actor never requests the service catalog', async ({ page }) => {
  const audit = await serviceUi(page, { actor: 'denied' })
  await page.goto('/app/services')
  await expect(
    page.getByText('ليست لديك صلاحية عرض الخدمات والمجموعات.', { exact: true }),
  ).toBeVisible()
  expect(audit.reads).toEqual([])
})
test('assignment saves only explicit service, group and dates and leaves nursery editor separate', async ({
  page,
}) => {
  const audit = await serviceUi(page)
  await openServiceAssignments(page)
  const dialog = await fillServiceAssignment(page)
  await dialog.getByRole('button', { name: 'حفظ تكليفات الخدمات', exact: true }).click()
  await expect(dialog).toBeHidden()
  const request = audit.writes[0]!
  expect(new URL(request.url()).pathname).toMatch(/\/service-assignments$/)
  expect(request.postDataJSON()).toMatchObject({
    expectedRevision: '0',
    entries: [
      {
        serviceId,
        groupId: group.id,
        branchId: staffUiBranch,
        validFrom: '2026-10-20',
        validUntil: '2026-12-31',
      },
    ],
  })
  await expect(page.getByRole('button', { name: 'إدارة التكليفات', exact: true })).toBeVisible()
})
test('empty assignment save is explicit revocation with a reason', async ({ page }) => {
  const audit = await serviceUi(page)
  const dialog = await openServiceAssignments(page)
  await dialog.getByLabel(/^سبب تغيير تكليفات الخدمات/).fill('سحب جميع الخدمات')
  await dialog.getByRole('button', { name: 'حفظ تكليفات الخدمات', exact: true }).click()
  await expect(dialog).toBeHidden()
  expect(audit.writes[0]!.postDataJSON()).toEqual({
    expectedRevision: '0',
    reason: 'سحب جميع الخدمات',
    expectedRole: { role: 'teacher', customRoleId: null, scopeMode: 'classes' },
    entries: [],
  })
})
test('concurrent assignment conflict preserves the draft while loading the newer revision', async ({
  page,
}) => {
  let saved = false
  let fresh = false
  const audit = await serviceUi(page, {
    handle: async (route, url) => {
      if (!url.pathname.endsWith('/service-assignments')) return false
      if (route.request().method() === 'PUT' && !saved) {
        saved = true
        await route.fulfill({
          status: 409,
          json: { error: { code: 'CONFLICT', message: 'changed' } },
        })
        return true
      }
      if (route.request().method() === 'GET' && saved) {
        fresh = true
        await route.fulfill({
          json: {
            userId: '00000000-0000-4000-8000-00000000fb03',
            revision: '2',
            assignmentConfigured: true,
            configurationMatchesRole: true,
            hasServicePermission: true,
            role: 'teacher',
            customRoleId: null,
            scopeMode: 'classes',
            today: '2026-10-18',
            current: null,
            effectiveEntries: [],
            history: [],
          },
        })
        return true
      }
      return false
    },
  })
  await openServiceAssignments(page)
  const dialog = await fillServiceAssignment(page)
  await dialog.getByRole('button', { name: 'حفظ تكليفات الخدمات', exact: true }).click()
  await expect(dialog.getByLabel(/^بداية السريان 1/)).toHaveValue('2026-10-20')
  await dialog
    .getByRole('button', { name: 'تحميل الإصدار الحالي مع الاحتفاظ بالمسودة', exact: true })
    .click()
  await expect(
    dialog.getByRole('button', { name: 'حفظ تكليفات الخدمات', exact: true }),
  ).toBeEnabled()
  expect(fresh).toBe(true)
  await dialog.getByRole('button', { name: 'حفظ تكليفات الخدمات', exact: true }).click()
  await expect(dialog).toBeHidden()
  expect(audit.writes.at(-1)!.postDataJSON()).toMatchObject({
    expectedRevision: '2',
    entries: [{ serviceId }],
  })
})
test('catalog conflict reloads the current revision without losing edited fields', async ({
  page,
}) => {
  let conflict = false
  const audit = await serviceUi(page, {
    handle: async (route, url) => {
      if (
        url.pathname === `/api/services/${serviceId}` &&
        route.request().method() === 'PATCH' &&
        !conflict
      ) {
        conflict = true
        await route.fulfill({
          status: 409,
          json: { error: { code: 'CONFLICT', message: 'changed' } },
        })
        return true
      }
      if (url.pathname === `/api/services/${serviceId}` && route.request().method() === 'GET') {
        await route.fulfill({ json: { ...service, revision: '3' } })
        return true
      }
      return false
    },
  })
  await page.goto('/app/services')
  await page.getByRole('button', { name: `تعديل ${service.name}`, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'تعديل الخدمة', exact: true })
  await dialog.getByLabel(/^اسم الخدمة/).fill('تعديل محفوظ في المسودة')
  await dialog.getByRole('button', { name: 'حفظ الإعداد', exact: true }).click()
  await dialog
    .getByRole('button', { name: 'تحميل الإصدار الحالي مع الاحتفاظ بالمسودة', exact: true })
    .click()
  await expect(dialog.getByLabel(/^اسم الخدمة/)).toHaveValue('تعديل محفوظ في المسودة')
  await dialog.getByRole('button', { name: 'حفظ الإعداد', exact: true }).click()
  await expect(dialog).toBeHidden()
  expect(audit.writes.at(-1)!.postDataJSON()).toEqual({
    name: 'تعديل محفوظ في المسودة',
    status: 'active',
    expectedRevision: '3',
  })
})
test('dirty assignment editor requires an explicit discard before closing', async ({ page }) => {
  const audit = await serviceUi(page)
  await openServiceAssignments(page)
  const dialog = await fillServiceAssignment(page)
  await dialog.getByRole('button', { name: 'إلغاء', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: 'تجاهل مسودة التكليفات؟', exact: true })
  await expect(confirm).toBeVisible()
  await confirm.getByRole('button', { name: 'متابعة التعديل', exact: true }).click()
  await expect(dialog.getByLabel(/^بداية السريان 1/)).toHaveValue('2026-10-20')
  await dialog.getByRole('button', { name: 'إلغاء', exact: true }).click()
  await page.getByRole('button', { name: 'تجاهل وإغلاق', exact: true }).click()
  await expect(dialog).toBeHidden()
  expect(audit.writes).toEqual([])
})
