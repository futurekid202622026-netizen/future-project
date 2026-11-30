import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { expect, type Page, type Request, type Route } from './fixtures'
import { accounts, signIn } from './helpers'

export const staffUiBranch = '00000000-0000-4000-8000-00000000fb01'
export const staffUiOtherBranch = '00000000-0000-4000-8000-00000000fb02'
export const staffUiUserId = '00000000-0000-4000-8000-00000000fb03'
export const staffUiClassId = '00000000-0000-4000-8000-00000000fb04'
export const staffUiBranchName = 'فرع اختبار واجهة الموظفين'

export const staffUiUser = {
  id: staffUiUserId,
  name: 'معلمة اختبار الموظفين',
  email: 'staff-ui@example.test',
  phone: '+201001234567',
  role: 'teacher',
  customRoleId: null as string | null,
  customRoleName: null as string | null,
  rolePermissions: [] as string[],
  scopeMode: 'branches',
  classIds: [] as string[],
  requireMfa: false,
  status: 'active',
  activated: true,
  lastLoginAt: '2026-10-09T05:10:00.000Z',
  createdAt: '2025-09-01T09:00:00.000Z',
  branchIds: [staffUiBranch],
  hireDate: '2025-09-01',
  baseSalaryMinor: 500000,
  permissions: ['dashboard', 'classes', 'attendance'],
}

type ReadHandler = (route: Route, url: URL) => Promise<void>

/** Real teacher login; all employee DTOs and writes are isolated presentation fixtures. */
export async function fixtureStaffUi(
  page: Page,
  options: {
    actor?: 'manager' | 'manager-no-teachers' | 'teacher'
    user?: Partial<typeof staffUiUser>
    rows?: (typeof staffUiUser)[]
    usersRead?: ReadHandler
    userRead?: ReadHandler
    teacherRead?: ReadHandler
  } = {},
) {
  const actor = options.actor ?? 'manager'
  const user = { ...staffUiUser, ...options.user }
  const reads: URL[] = []
  const privateReads: string[] = []
  const writes: Request[] = []
  await page.route('**/api/auth/me', async (route) => {
    const response = await route.fetch()
    const me = (await response.json()) as { role: string; permissions: string[] }
    expect(me.role).toBe('teacher')
    await route.fulfill({
      json: {
        ...me,
        name: 'مسؤول اختبار عرض الموظفين',
        branchIds: [staffUiBranch, staffUiOtherBranch],
        ...(actor === 'teacher'
          ? { permissions: ['dashboard'] }
          : {
              role: 'branch_manager',
              customRoleId: null,
              scopeMode: 'branches',
              classIds: [],
              permissions: [
                'dashboard',
                'users',
                ...(actor === 'manager'
                  ? ['teachers', 'teachers.read', 'classes', 'classes.read']
                  : []),
              ],
            }),
      },
    })
  })
  await page.route(/\/api\/branches(?:\?|$)/, (route) =>
    route.fulfill({
      json: {
        items: [
          { id: staffUiBranch, name: staffUiBranchName, status: 'active' },
          { id: staffUiOtherBranch, name: 'الفرع الآخر لاختبار الموظفين', status: 'active' },
        ],
      },
    }),
  )
  await page.route(
    /\/api\/(?:users|teachers|classes|finance|payroll|students|attendance|roles)(?:\/|\?|$)/,
    async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (request.method() !== 'GET') {
        writes.push(request)
        return route.fulfill({ status: 500, json: { error: { code: 'INTERNAL' } } })
      }
      reads.push(url)
      if (url.pathname === '/api/users')
        return options.usersRead
          ? options.usersRead(route, url)
          : route.fulfill({ json: { items: options.rows ?? [user], nextCursor: null } })
      if (/^\/api\/users\/[^/]+$/.test(url.pathname))
        return options.userRead
          ? options.userRead(route, url)
          : route.fulfill({ json: { ...user, id: url.pathname.split('/').at(-1) } })
      if (/^\/api\/users\/[^/]+\/profile$/.test(url.pathname))
        return route.fulfill({
          json: {
            baseSalaryMinor: user.baseSalaryMinor,
            hireDate: user.hireDate,
            revision: '1',
          },
        })
      if (/^\/api\/teachers\/[^/]+$/.test(url.pathname))
        return options.teacherRead
          ? options.teacherRead(route, url)
          : route.fulfill({
              json: {
                id: user.id,
                name: user.name,
                branches: [{ id: staffUiBranch, name: staffUiBranchName }],
                classes: [{ id: staffUiClassId, name: 'فصل اختبار تعيين المعلم' }],
              },
            })
      privateReads.push(url.pathname)
      return route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
    },
  )
  await signIn(page, accounts.teacher, /\/app$/)
  return { reads, privateReads, writes }
}

export async function noStaffUiOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
}

export async function staffUiScreenshot(page: Page, name: string) {
  const directory = path.resolve(import.meta.dirname, '../../../.data/qa/staff-ui-redesign')
  mkdirSync(directory, { recursive: true })
  await page.screenshot({ path: path.join(directory, name), fullPage: true })
}

export async function refreshStaffUiReads(page: Page) {
  await page.clock.fastForward(31_000)
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
}
