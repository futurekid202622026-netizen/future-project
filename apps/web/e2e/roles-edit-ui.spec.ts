import {
  CUSTOM_ROLE_FORBIDDEN_PERMISSIONS,
  ROLE_DEFAULT_PERMISSIONS,
  ROLE_LABELS,
  createOrganizationRoleSchema,
  updateOrganizationRoleSchema,
} from '@fk/shared'
import { expect, test, type Page, type Route } from './fixtures'
import { accounts, signIn } from './helpers'
import { PERMISSION_LABELS } from '../src/lib/format'

type Role = {
  id: string
  name: string
  description: string | null
  permissions: string[]
  scopeMode: 'branches' | 'classes'
  requireMfa: boolean
  status: 'active' | 'inactive'
  revision: string
  memberCount: number
}
const initialRole: Role = {
  id: '00000000-0000-4000-8000-00000000e170',
  name: 'موظف تحصيل للتعديل',
  description: 'تعريف محفوظ',
  permissions: ['dashboard', 'finance', 'finance.read', 'finance.collect', 'finance.receipts'],
  scopeMode: 'branches',
  requireMfa: false,
  status: 'active',
  revision: '7',
  memberCount: 1,
}

/** Real teacher sign-in; actor and role business HTTP are explicit UI fixtures. */
async function openRoles(page: Page, handler: (route: Route, url: URL) => Promise<void>) {
  await page.route('**/api/auth/me', async (route) => {
    const response = await route.fetch()
    const actual = (await response.json()) as { role: string }
    expect(actual.role).toBe('teacher')
    await route.fulfill({
      json: {
        ...actual,
        role: 'super_admin',
        customRoleId: null,
        permissions: ROLE_DEFAULT_PERMISSIONS.super_admin,
      },
    })
  })
  await page.route(/\/api\/roles(?:\/|\?|$)/, (route) =>
    handler(route, new URL(route.request().url())),
  )
  await signIn(page, accounts.teacher, /\/app$/)
  const loaded = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/roles' &&
      response.request().method() === 'GET' &&
      response.ok(),
  )
  await page.goto('/app/roles')
  await loaded
  await expect(page.getByRole('heading', { name: 'الأدوار والصلاحيات', exact: true })).toBeVisible()
  await expect(page.getByRole('status', { name: 'جارٍ التحميل…', exact: true })).toHaveCount(0)
}

test.afterEach(async ({ page }) => page.unrouteAll({ behavior: 'wait' }))

test('empty custom list hides its whole section and templates reveal valid roles without moving users', async ({
  page,
}, testInfo) => {
  const roles: Role[] = []
  const writes: { method: string; path: string; body: Record<string, unknown> }[] = []
  await openRoles(page, async (route, url) => {
    const request = route.request()
    if (request.method() === 'GET')
      return route.fulfill({ json: { items: roles, nextCursor: null } })
    const body = request.postDataJSON() as Record<string, unknown>
    writes.push({ method: request.method(), path: url.pathname, body })
    const parsed = createOrganizationRoleSchema.parse(body)
    const role = {
      ...parsed,
      description: parsed.description ?? null,
      id: `00000000-0000-4000-8000-${String(roles.length + 1).padStart(12, '0')}`,
      revision: '1',
      memberCount: 0,
    }
    roles.push(role)
    await route.fulfill({ status: 201, json: role })
  })
  await expect(page.getByRole('heading', { name: 'الأدوار المخصصة', exact: true })).toHaveCount(0)
  await expect(page.getByText('لا توجد أدوار مخصصة بعد', { exact: true })).toHaveCount(0)
  await expect(page.getByText('دور نظامي', { exact: true })).toHaveCount(5)
  await expect(page.getByRole('searchbox', { name: 'بحث عن دور مخصص', exact: true })).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath('roles-no-empty-section.png'), fullPage: true })
  await expect(page.getByRole('button', { name: /^تخصيص صلاحيات / })).toHaveCount(3)
  for (const role of ['teacher', 'accountant', 'branch_manager'] as const) {
    await page
      .getByRole('button', { name: `تخصيص صلاحيات ${ROLE_LABELS[role].ar}`, exact: true })
      .click()
    const dialog = page.getByRole('dialog', {
      name: `تخصيص صلاحيات: ${ROLE_LABELS[role].ar}`,
      exact: true,
    })
    await expect(dialog).toContainText('لن تتغير صلاحيات الدور النظامي أو مستخدميه تلقائيًا')
    await dialog.getByRole('textbox', { name: /^اسم الدور/ }).fill(`دور معدل ${role}`)
    if (role === 'teacher') {
      await expect(dialog.getByLabel('نطاق البيانات', { exact: true })).toHaveValue('classes')
      await expect(
        dialog.getByRole('checkbox', { name: PERMISSION_LABELS['meetings.read'], exact: true }),
      ).not.toBeChecked()
      await expect(
        dialog.getByRole('checkbox', { name: PERMISSION_LABELS['meetings.read'], exact: true }),
      ).toBeDisabled()
      await expect(dialog).toContainText('لم تُنسخ هذه الصلاحيات')
      await page.setViewportSize({ width: 320, height: 740 })
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(1)
      await dialog.screenshot({
        path: testInfo.outputPath('customize-teacher-permissions-320.png'),
      })
      await page.setViewportSize({ width: 1280, height: 900 })
    }
    await dialog.getByRole('button', { name: 'إنشاء الدور', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    const body = writes.at(-1)!.body as {
      permissions: string[]
      scopeMode: string
      requireMfa: boolean
    }
    expect(
      body.permissions.every((key) =>
        ROLE_DEFAULT_PERMISSIONS[role].some((permission) => permission === key),
      ),
    ).toBe(true)
    expect(
      body.permissions.some((key) =>
        CUSTOM_ROLE_FORBIDDEN_PERMISSIONS.some((permission) => permission === key),
      ),
    ).toBe(false)
    if (role === 'branch_manager') expect(body.requireMfa).toBe(true)
  }
  expect(writes.map(({ method, path }) => [method, path])).toEqual(
    Array.from({ length: 3 }, () => ['POST', '/api/roles']),
  )
  await expect(page.getByRole('heading', { name: 'الأدوار المخصصة', exact: true })).toBeVisible()
  await expect(page.getByRole('searchbox', { name: 'بحث عن دور مخصص', exact: true })).toBeVisible()
})

test('custom search keeps system cards visible and filtered empty list can be cleared', async ({
  page,
}) => {
  const queries: URL[] = []
  await openRoles(page, async (route, url) => {
    expect(route.request().method()).toBe('GET')
    queries.push(url)
    return route.fulfill({
      json: { items: url.searchParams.get('q') ? [] : [initialRole], nextCursor: null },
    })
  })
  await expect(
    page.getByText('البحث والتصفية هنا يخصان الأدوار التي أنشأتها', { exact: false }),
  ).toBeVisible()
  const search = page.getByRole('searchbox', { name: 'بحث عن دور مخصص', exact: true })
  await search.fill('دور غير موجود')
  await page.getByRole('combobox', { name: /^حالة الدور/ }).selectOption('inactive')
  await expect(page.getByText('لا توجد أدوار مخصصة مطابقة', { exact: true })).toBeVisible()
  await expect(search).toBeVisible()
  await expect(page.getByText('دور نظامي', { exact: true })).toHaveCount(5)
  await page.getByRole('button', { name: 'مسح تصفية الأدوار المخصصة', exact: true }).click()
  await expect(search).toHaveValue('')
  await expect(page.getByRole('combobox', { name: /^حالة الدور/ })).toHaveValue('')
  await expect(
    page.getByRole('button', { name: `تعديل ${initialRole.name}`, exact: true }),
  ).toBeVisible()
  expect(
    queries.some(
      (url) =>
        url.searchParams.get('q') === 'دور غير موجود' &&
        url.searchParams.get('status') === 'inactive',
    ),
  ).toBe(true)
})

test('custom permission viewer opens a fresh editor and applies permission changes after impact review', async ({
  page,
}) => {
  let role = { ...initialRole }
  let detailReads = 0
  const writes: { path: string; body: Record<string, unknown> }[] = []
  await openRoles(page, async (route, url) => {
    const request = route.request()
    if (request.method() === 'GET') {
      if (url.pathname === '/api/roles')
        return route.fulfill({ json: { items: [role], nextCursor: null } })
      detailReads += 1
      if (detailReads === 2) role = { ...role, description: 'آخر تعريف قبل التعديل', revision: '8' }
      return route.fulfill({ json: role })
    }
    const body = request.postDataJSON() as Record<string, unknown>
    writes.push({ path: url.pathname, body })
    updateOrganizationRoleSchema.parse(body)
    if (url.pathname.endsWith('/preview'))
      return route.fulfill({
        json: {
          revision: role.revision,
          memberCount: 1,
          affectedUsers: [],
          addedPermissions: [],
          removedPermissions: ['finance.receipts'],
          scopeChanged: false,
          mfaChanged: false,
        },
      })
    expect(request.method()).toBe('PATCH')
    role = { ...role, ...body, revision: '9' }
    return route.fulfill({ json: role })
  })
  await page.getByRole('button', { name: `عرض صلاحيات ${role.name}`, exact: true }).click()
  const viewer = page.getByRole('dialog', { name: `صلاحيات دور: ${role.name}`, exact: true })
  await expect(viewer.locator('[data-permission="finance.receipts"]')).toBeVisible()
  expect(writes).toEqual([])
  await viewer.getByRole('button', { name: 'تعديل الصلاحيات', exact: true }).click()
  const editor = page.getByRole('dialog', { name: `تعديل الدور: ${role.name}`, exact: true })
  await expect(editor.getByRole('textbox', { name: 'الوصف', exact: true })).toHaveValue(
    'آخر تعريف قبل التعديل',
  )
  await editor
    .getByRole('checkbox', { name: PERMISSION_LABELS['finance.receipts'], exact: true })
    .uncheck()
  await editor.getByRole('button', { name: 'مراجعة التأثير', exact: true }).click()
  await expect(editor).toContainText('سيتأثر 1 مستخدم')
  expect(writes.map((write) => write.path)).toEqual([`/api/roles/${role.id}/preview`])
  await editor.getByRole('button', { name: 'تطبيق التغييرات', exact: true }).click()
  await expect(editor).toHaveCount(0)
  expect(detailReads).toBeGreaterThanOrEqual(3)
  expect(writes).toHaveLength(2)
  expect(writes.every((write) => write.body.expectedRevision === '8')).toBe(true)
  expect(role.permissions).not.toContain('finance.receipts')
})
