import { mkdirSync } from 'node:fs'
import path from 'node:path'
import type { LearnerIdentityDetail } from '@fk/shared'
import { expect, type Page, type Request, type Route } from './fixtures'
import { accounts, signIn } from './helpers'

export const learnerBranch = '00000000-0000-4000-8000-00000000fc01'
export const learnerOtherBranch = '00000000-0000-4000-8000-00000000fc02'
export const learnerId = '00000000-0000-4000-8000-00000000fc03'
export const legacyLearnerId = '00000000-0000-4000-8000-00000000fc04'
export const learnerBranchName = 'فرع اختبار هوية المتعلم'

export const independentLearner: LearnerIdentityDetail = {
  id: learnerId,
  name: 'متعلم خارجي لاختبار الواجهة',
  dob: '2018-04-15',
  gender: null,
  address: 'عنوان مصطنع للاختبار فقط',
  photoFileId: null,
  revision: '9007199254740993',
  origin: 'independent',
  registrationBranchId: learnerBranch,
  registrationBranchName: learnerBranchName,
  createdAt: '2026-10-13T09:00:00.000Z',
  updatedAt: '2026-10-13T09:00:00.000Z',
  nurseryEnrollment: null,
}

export const legacyLearner: LearnerIdentityDetail = {
  ...independentLearner,
  id: legacyLearnerId,
  name: 'متعلم مرتبط بقيد حضانة مصطنع',
  origin: 'legacy_nursery',
  registrationBranchId: null,
  registrationBranchName: null,
  nurseryEnrollment: {
    id: legacyLearnerId,
    branchId: learnerBranch,
    branchName: learnerBranchName,
    classId: null,
    className: null,
    status: 'withdrawn',
    enrollmentDate: '2023-09-01',
    withdrawnOn: '2025-08-31',
    deletedAt: null,
  },
}

type Handler = (route: Route, url: URL) => Promise<void>

/** Real teacher sign-in; canonical identity HTTP fixtures never persist learner data. */
export async function fixtureLearners(
  page: Page,
  options: {
    actor?: 'admin' | 'readonly' | 'teacher' | 'manager' | 'custom'
    studentGrant?: boolean
    admissionGrant?: boolean
    classGrant?: boolean
    list?: Handler
    detail?: Handler
    write?: Handler
    branches?: Handler
    classes?: Handler
  } = {},
) {
  const actor = options.actor ?? 'admin'
  const reads: URL[] = []
  const writes: Request[] = []
  const serviceReads: string[] = []
  await page.route('**/api/auth/me', async (route) => {
    const response = await route.fetch()
    const actual = (await response.json()) as { role: string }
    expect(actual.role).toBe('teacher')
    await route.fulfill({
      json: {
        ...actual,
        role:
          actor === 'admin' || actor === 'readonly'
            ? 'super_admin'
            : actor === 'manager'
              ? 'branch_manager'
              : actor === 'custom'
                ? 'custom_staff'
                : 'teacher',
        name: 'مسؤول اختبار هوية المتعلم',
        customRoleId: actor === 'custom' ? learnerId : null,
        scopeMode: 'branches',
        classIds: [],
        branchIds: [learnerBranch, learnerOtherBranch],
        permissions: [
          'dashboard',
          ...(actor === 'admin' || actor === 'readonly'
            ? ['learners', 'learners.read', ...(actor === 'readonly' ? [] : ['learners.write'])]
            : []),
          ...(options.studentGrant ? ['students', 'students.read'] : []),
          ...(options.admissionGrant ? ['students', 'students.read', 'students.write'] : []),
          ...(options.admissionGrant && options.classGrant !== false
            ? ['classes', 'classes.read']
            : []),
        ],
      },
    })
  })
  await page.route(/\/api\/branches(?:\?|$)/, (route) =>
    options.branches
      ? options.branches(route, new URL(route.request().url()))
      : route.fulfill({
          json: {
            items: [
              { id: learnerBranch, name: learnerBranchName, status: 'active' },
              { id: learnerOtherBranch, name: 'الفرع الثاني لهوية المتعلم', status: 'active' },
            ],
          },
        }),
  )
  await page.route(
    /\/api\/(?:learners|students|attendance|finance|reports|classes|users|roles)(?:\/|\?|$)/,
    async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (request.method() !== 'GET') {
        writes.push(request)
        return options.write
          ? options.write(route, url)
          : route.fulfill({
              status: 405,
              json: { error: { code: 'FIXTURE_UNEXPECTED', message: 'Unexpected fixture write' } },
            })
      }
      if (url.pathname === '/api/learners') {
        reads.push(url)
        return options.list
          ? options.list(route, url)
          : route.fulfill({
              json: {
                items: [independentLearner, legacyLearner].map(
                  ({ nurseryEnrollment: _nursery, ...row }) => row,
                ),
                nextCursor: null,
              },
            })
      }
      if (url.pathname.startsWith('/api/learners/')) {
        reads.push(url)
        return options.detail
          ? options.detail(route, url)
          : route.fulfill({
              json: url.pathname.endsWith(legacyLearnerId) ? legacyLearner : independentLearner,
            })
      }
      if (url.pathname === '/api/classes' && options.classes) {
        reads.push(url)
        return options.classes(route, url)
      }
      serviceReads.push(url.pathname)
      return route.fulfill({
        status: 403,
        json: { error: { code: 'FORBIDDEN', message: 'Forbidden' } },
      })
    },
  )
  await signIn(page, accounts.teacher, /\/app$/)
  return { reads, writes, serviceReads }
}

export async function fillLearner(page: Page) {
  await page
    .getByRole('textbox', { name: 'اسم المتعلم', exact: true })
    .fill('متعلم خارجي جديد للاختبار')
  await page.getByLabel(/^تاريخ الميلاد/).fill('2018-04-15')
  await page.getByLabel('النوع', { exact: true }).selectOption('girl')
  await page.getByLabel('العنوان', { exact: true }).fill('عنوان ملف تجريبي')
  await page
    .getByRole('combobox', { name: 'فرع إنشاء الملف', exact: true })
    .selectOption(learnerBranch)
}

export async function refreshLearners(page: Page) {
  await page.clock.fastForward(31_000)
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
}

export async function learnerScreenshot(page: Page, name: string) {
  const directory = path.resolve(import.meta.dirname, '../../../.data/qa/learner-identity-ui')
  mkdirSync(directory, { recursive: true })
  await page.screenshot({ path: path.join(directory, name), fullPage: true })
}

export async function noLearnerOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
}
