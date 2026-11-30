import type { StaffNurseryAssignmentEntry, StaffNurseryAssignmentsDetail } from '@fk/shared'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { expect, type Page, type Request, type Route } from './fixtures'
import { accounts, signIn } from './helpers'
import {
  staffUiBranch,
  staffUiClassId,
  staffUiOtherBranch,
  staffUiUser,
  staffUiUserId,
} from './staff-ui-redesign-fixtures'

export { staffUiBranch, staffUiClassId, staffUiOtherBranch, staffUiUserId }
export const legacyStaffAssignments: StaffNurseryAssignmentsDetail = {
  userId: staffUiUserId,
  revision: '0',
  mode: 'legacy',
  today: '2026-10-14',
  assignmentConfigured: false,
  configurationMatchesRole: true,
  role: 'teacher',
  customRoleId: null,
  scopeMode: 'classes',
  legacyBindings: { branchIds: [staffUiBranch], classIds: [staffUiClassId] },
  effectiveBindings: { branchIds: [staffUiBranch], classIds: [staffUiClassId] },
  legacyEntries: [
    { branchId: staffUiBranch, classId: null },
    { branchId: staffUiBranch, classId: staffUiClassId },
  ],
  current: null,
  history: [],
}

export function configuredStaffAssignments(
  entries: StaffNurseryAssignmentEntry[] = [],
  revision = '1',
): StaffNurseryAssignmentsDetail {
  const current = {
    revision,
    role: 'teacher' as const,
    customRoleId: null,
    scopeMode: 'classes' as const,
    reason: 'أماكن محفوظة للاختبار',
    createdAt: '2026-10-14T08:00:00.000Z',
    createdBy: staffUiUserId,
    entries,
  }
  return {
    ...legacyStaffAssignments,
    revision,
    mode: 'explicit',
    assignmentConfigured: true,
    legacyEntries: [],
    current,
    history: [current],
  }
}

type Handler = (route: Route, url: URL) => Promise<void>
/** Real teacher sign-in. Staff actor, directory, schedules and mutations use business HTTP fixtures. */
export async function fixtureStaffAssignments(
  page: Page,
  options: {
    actor?: 'admin' | 'manager' | 'teacher' | 'custom'
    user?: Partial<typeof staffUiUser> & { assignmentConfigured?: boolean }
    assignments?: Handler
    write?: Handler
    catalog?: Handler
    roles?: Handler
  } = {},
) {
  const reads: URL[] = []
  const writes: Request[] = []
  const actor = options.actor ?? 'admin'
  const user = { ...staffUiUser, assignmentConfigured: true, ...options.user }
  await page.route('**/api/auth/me', async (route) => {
    const response = await route.fetch()
    const actual = (await response.json()) as { role: string }
    expect(actual.role).toBe('teacher')
    await route.fulfill({
      json: {
        ...actual,
        role:
          actor === 'admin'
            ? 'super_admin'
            : actor === 'manager'
              ? 'branch_manager'
              : actor === 'custom'
                ? 'custom_staff'
                : 'teacher',
        name: 'مسؤول اختبار التكليفات',
        customRoleId: null,
        scopeMode: 'branches',
        classIds: [],
        branchIds: [staffUiBranch, staffUiOtherBranch],
        permissions: [
          'dashboard',
          'users',
          'users.read',
          'users.write',
          'classes',
          'classes.read',
          'teachers',
          'teachers.read',
        ],
      },
    })
  })
  await page.route(
    /\/api\/(?:users|teachers|classes|branches|roles|education-stages)(?:\/|\?|$)/,
    async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (request.method() !== 'GET') {
        writes.push(request)
        return options.write
          ? options.write(route, url)
          : route.fulfill({
              status: 405,
              json: { error: { code: 'FIXTURE_UNEXPECTED', message: 'Unexpected write' } },
            })
      }
      reads.push(url)
      if (url.pathname.endsWith('/assignments'))
        return options.assignments
          ? options.assignments(route, url)
          : route.fulfill({ json: configuredStaffAssignments() })
      if (url.pathname === `/api/users/${staffUiUserId}`) return route.fulfill({ json: user })
      if (url.pathname === `/api/teachers/${staffUiUserId}`)
        return route.fulfill({
          json: {
            ...user,
            branches: [{ id: staffUiBranch, name: 'فرع التكليفات' }],
            classes: [{ id: staffUiClassId, name: 'فصل التكليفات' }],
          },
        })
      if (url.pathname === '/api/branches' || url.pathname === '/api/classes') {
        const allowedKeys =
          url.pathname === '/api/branches' ? ['q', 'status'] : ['q', 'status', 'branchId']
        if ([...url.searchParams.keys()].some((key) => !allowedKeys.includes(key)))
          return route.fulfill({
            status: 400,
            json: { error: { code: 'VALIDATION_FAILED', message: 'Invalid catalog query' } },
          })
        if (options.catalog) return options.catalog(route, url)
        return route.fulfill({
          json: {
            items:
              url.pathname === '/api/branches'
                ? [
                    { id: staffUiBranch, name: 'فرع التكليفات', status: 'active' },
                    { id: staffUiOtherBranch, name: 'فرع آخر', status: 'active' },
                  ]
                : [
                    {
                      id: staffUiClassId,
                      branchId: staffUiBranch,
                      name: 'فصل التكليفات',
                      status: 'active',
                    },
                  ],
          },
        })
      }
      if (url.pathname === '/api/teachers')
        return route.fulfill({ json: { items: [user], nextCursor: null } })
      if (url.pathname === '/api/roles' && options.roles) return options.roles(route, url)
      if (url.pathname === '/api/roles' || url.pathname === '/api/education-stages')
        return route.fulfill({ json: { items: [], nextCursor: null } })
      return route.fulfill({
        status: 403,
        json: { error: { code: 'FORBIDDEN', message: 'Forbidden' } },
      })
    },
  )
  await signIn(page, accounts.teacher, /\/app$/)
  return { reads, writes }
}
export async function openStaffAssignments(page: Page) {
  await page.goto(`/app/users/${staffUiUserId}`)
  await page.getByRole('button', { name: 'إدارة أماكن العمل', exact: true }).click()
  const dialog = page.getByRole('dialog', {
    name: 'الفروع والفصول المسموح للموظف بالعمل عليها',
    exact: true,
  })
  await expect(dialog).toBeVisible()
  return dialog
}
export async function fillStaffAssignment(page: Page) {
  const main = page.getByRole('dialog', {
    name: 'الفروع والفصول المسموح للموظف بالعمل عليها',
    exact: true,
  })
  await main.getByRole('button', { name: 'إضافة مكان عمل', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'إضافة مكان عمل', exact: true })
  await dialog.getByLabel(/^الفرع/).selectOption(staffUiBranch)
  await dialog.getByLabel(/^الفصل أو الفرع/).selectOption(staffUiClassId)
  await dialog.getByLabel(/^يبدأ من/).fill('2026-10-20')
  await dialog.getByText('تاريخ نهاية اختياري', { exact: true }).click()
  await dialog.getByText('تفاصيل إضافية', { exact: true }).click()
  await dialog.getByLabel('ينتهي في', { exact: true }).fill('2026-12-31')
  await dialog.getByLabel(/^سبب التغيير/).fill('تكليف مصطنع لفصل محدد')
  return dialog
}
export async function noAssignmentOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
}
export async function assignmentScreenshot(page: Page, name: string) {
  const directory = path.resolve(import.meta.dirname, '../../../.data/qa/staff-assignments-ui')
  mkdirSync(directory, { recursive: true })
  await page.screenshot({ path: path.join(directory, name), fullPage: true })
  await page
    .getByRole('dialog')
    .last()
    .screenshot({
      path: path.join(directory, name.replace(/\.png$/, '-dialog.png')),
    })
}
