import type { GuardianNurseryRights, GuardianNurseryRightsDetail } from '@fk/shared'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import type { PortalChild } from '../src/lib/portal-rights'
import { expect, type Page, type Request, type Route } from './fixtures'
import { accounts, signIn } from './helpers'

export const familyStudentId = '00000000-0000-4000-8000-00000000fd01'
export const familyGuardianId = '00000000-0000-4000-8000-00000000fd02'
export const familyBranchId = '00000000-0000-4000-8000-00000000fd03'
export const familyLessonId = '00000000-0000-4000-8000-00000000fd04'

export const noFamilyRights: GuardianNurseryRights = {
  education: false,
  attendance: false,
  meetings: false,
  pickup: false,
  finance: false,
  health: false,
  submitWork: false,
}
export const legacyFamilyRights: GuardianNurseryRightsDetail = {
  studentId: familyStudentId,
  guardianId: familyGuardianId,
  revision: '0',
  mode: 'legacy',
  today: '2026-10-14',
  linkActive: true,
  legacyCanPickup: true,
  effectiveRights: {
    ...noFamilyRights,
    education: true,
    attendance: true,
    meetings: true,
    pickup: true,
  },
  current: null,
  history: [],
}
export const familyChild: PortalChild = {
  id: familyStudentId,
  name: 'طفل اختبار حقوق الأسرة',
  branchName: 'فرع حقوق الأسرة',
  className: 'فصل حقوق الأسرة',
  dob: '2022-03-05',
  gender: 'girl',
  enrollmentDate: '2025-09-01',
  photoFileId: null,
  pickups: [{ name: 'مستلم آخر مصطنع', relation: 'الخالة' }],
  canPickup: true,
  capabilities: { ...legacyFamilyRights.effectiveRights },
}
const familyStudent = {
  id: familyStudentId,
  name: familyChild.name,
  branchId: familyBranchId,
  branchName: familyChild.branchName,
  classId: null,
  className: familyChild.className,
  dob: familyChild.dob,
  gender: 'girl',
  address: '',
  photoFileId: null,
  status: 'active',
  enrollmentDate: familyChild.enrollmentDate,
  withdrawnOn: null,
  health: null,
  enrollment: null,
  pickups: [],
  guardians: [
    {
      id: familyGuardianId,
      name: 'ولي أمر اختبار الحقوق',
      phone: '01012345678',
      email: null,
      job: '',
      qualification: '',
      relation: 'mother',
      isPrimary: true,
      canPickup: true,
      effectiveCanPickup: false,
      hasPortalAccount: true,
      hasNationalId: false,
    },
  ],
}

type Handler = (route: Route, url: URL) => Promise<void>

/** Real teacher sign-in; actor and business HTTP responses are isolated UI fixtures. */
export async function fixtureFamilyRights(
  page: Page,
  options: {
    actor?: 'admin' | 'manager' | 'teacher' | 'custom' | 'parent'
    effectiveCanPickup?: boolean | null
    rights?: Handler
    write?: Handler
    child?: Handler
    children?: Handler
    feature?: Handler
  } = {},
) {
  const actor = options.actor ?? 'admin'
  const reads: URL[] = []
  const writes: Request[] = []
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
                : actor,
        name: 'مسؤول اختبار حقوق الأسرة',
        branchIds: [familyBranchId],
        scopeMode: 'branches',
        classIds: [],
        permissions:
          actor === 'parent'
            ? []
            : [
                'dashboard',
                'students',
                'students.read',
                'students.write',
                'students.guardians.read',
                'students.guardians.write',
                'guardians',
                'guardians.read',
                'guardians.write',
              ],
      },
    })
  })
  await page.route(
    /\/api\/(?:students|portal|branches|classes|dashboard|files)(?:\/|\?|$)/,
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
      if (url.pathname.endsWith('/nursery-rights'))
        return options.rights
          ? options.rights(route, url)
          : route.fulfill({ json: legacyFamilyRights })
      if (url.pathname === `/api/students/${familyStudentId}`)
        return route.fulfill({
          json: {
            ...familyStudent,
            guardians: familyStudent.guardians.map((guardian) => ({
              ...guardian,
              effectiveCanPickup:
                options.effectiveCanPickup === undefined
                  ? guardian.effectiveCanPickup
                  : options.effectiveCanPickup,
            })),
          },
        })
      if (url.pathname === '/api/branches')
        return route.fulfill({
          json: { items: [{ id: familyBranchId, name: familyChild.branchName, status: 'active' }] },
        })
      if (url.pathname === '/api/classes')
        return route.fulfill({ json: { items: [], nextCursor: null } })
      if (url.pathname === '/api/portal/children')
        return options.children
          ? options.children(route, url)
          : route.fulfill({ json: { items: [familyChild] } })
      if (url.pathname === `/api/portal/children/${familyStudentId}`)
        return options.child ? options.child(route, url) : route.fulfill({ json: familyChild })
      if (url.pathname.startsWith('/api/portal/') || url.pathname.startsWith('/api/files/')) {
        if (options.feature) return options.feature(route, url)
        if (url.pathname.endsWith('/attendance'))
          return route.fulfill({
            json: {
              summary: { present: 1, absent: 0, late: 0, total: 1 },
              days: [{ date: '2026-10-14', status: 'present', note: 'حضور مصطنع' }],
            },
          })
        return route.fulfill({ json: { items: [] } })
      }
      return route.fulfill({
        status: 403,
        json: { error: { code: 'FORBIDDEN', message: 'Forbidden' } },
      })
    },
  )
  await signIn(page, accounts.teacher, actor === 'parent' ? /\/portal$/ : /\/app$/)
  return { reads, writes }
}

export async function openFamilyRights(page: Page) {
  await page.goto(`/app/students/${familyStudentId}`)
  await page.getByRole('tab', { name: 'أولياء الأمور', exact: true }).click()
  await page.getByRole('button', { name: 'حقوق الأسرة', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(
    page.getByRole('checkbox', { name: 'التعليم وبيانات الطفل', exact: true }),
  ).toBeVisible()
  return page.getByRole('dialog')
}

export async function fillFamilyRights(page: Page) {
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('checkbox', { name: 'متابعة الحضور', exact: true }).check()
  await dialog.getByLabel(/^بداية سريان الحقوق/).fill('2026-10-20')
  await dialog.getByLabel('نهاية سريان الحقوق', { exact: true }).fill('2026-12-31')
  await dialog.getByLabel(/^سبب تحديد أو تعديل الحقوق/).fill('تفويض مصطنع لمتابعة الحضور فقط')
}

export async function familyScreenshot(page: Page, name: string) {
  const directory = path.resolve(import.meta.dirname, '../../../.data/qa/family-rights-ui')
  mkdirSync(directory, { recursive: true })
  await page.screenshot({ path: path.join(directory, name), fullPage: true })
}

export async function noFamilyOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
}
