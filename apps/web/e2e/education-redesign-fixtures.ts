import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { expect, type Page, type Request, type Route } from './fixtures'
import { accounts, signIn } from './helpers'

export const branchId = '00000000-0000-4000-8000-00000000ed01'
export const classId = '00000000-0000-4000-8000-00000000ed02'
export const inactiveClassId = '00000000-0000-4000-8000-00000000ed03'
export const studentId = '00000000-0000-4000-8000-00000000ed04'

export const educationClasses = [
  {
    id: classId,
    branchId,
    name: 'أُسرة اختبار الواجهة',
    capacity: 20,
    ageMin: 3,
    ageMax: 5,
    stageId: null,
    stageName: null,
    stageStatus: null,
    stageAgeMin: null,
    stageAgeMax: null,
    status: 'active',
    studentCount: 12,
    teachers: [{ id: '00000000-0000-4000-8000-00000000ed05', name: 'أَحْمَد معلم الاختبار' }],
  },
  {
    id: inactiveClassId,
    branchId,
    name: 'فصل اختبار غير نشط',
    capacity: 10,
    ageMin: 2,
    ageMax: 3,
    stageId: null,
    stageName: null,
    stageStatus: null,
    stageAgeMin: null,
    stageAgeMax: null,
    status: 'inactive',
    studentCount: 4,
    teachers: [],
  },
  {
    id: '00000000-0000-4000-8000-00000000ed06',
    branchId,
    name: 'فصل اختبار مكتمل',
    capacity: 6,
    ageMin: 4,
    ageMax: 6,
    stageId: null,
    stageName: null,
    stageStatus: null,
    stageAgeMin: null,
    stageAgeMax: null,
    status: 'active',
    studentCount: 6,
    teachers: [{ id: '00000000-0000-4000-8000-00000000ed07', name: 'معلمة اختبار الواجهة' }],
  },
]

export const educationStudents = [
  {
    id: studentId,
    name: 'طفل اختبار الواجهة',
    dob: '2022-03-15',
    status: 'active',
    className: educationClasses[0]!.name,
    branchName: 'فرع اختبار الواجهة',
    guardianName: 'ولي أمر اختبار الواجهة',
    guardianPhone: '+201001234567',
  },
  {
    id: '00000000-0000-4000-8000-00000000ed08',
    name: 'طفلة اختبار غير نشطة',
    dob: '2021-06-01',
    status: 'inactive',
    className: educationClasses[1]!.name,
    branchName: 'فرع اختبار الواجهة',
    guardianName: 'ولي أمر الاختبار الثاني',
    guardianPhone: null,
  },
]

export const educationProfile = {
  id: studentId,
  name: educationStudents[0]!.name,
  dob: educationStudents[0]!.dob,
  status: educationStudents[0]!.status,
  className: educationStudents[0]!.className,
  branchName: educationStudents[0]!.branchName,
  branchId,
  classId,
  gender: 'boy',
  address: 'عنوان اختبار العرض فقط',
  photoFileId: null,
  enrollmentDate: '2026-09-01',
  withdrawnOn: null,
  guardians: [],
  health: null,
  enrollment: null,
  pickups: [],
}

type ReadHandler = (route: Route, url: URL) => Promise<void>

/**
 * Genuine teacher authentication; every education DTO below is synthetic presentation data.
 * Synthetic manager/custom me grants exercise offered controls, never backend authority.
 * Every education/financial write is intercepted and rejected instead of reaching the API.
 */
export async function fixtureEducation(
  page: Page,
  options: {
    actor?: 'teacher' | 'manager' | 'read-only' | 'students-only' | 'classes-only'
    studentsRead?: ReadHandler
    classesRead?: ReadHandler
    profileRead?: ReadHandler
    stagesRead?: ReadHandler
  } = {},
) {
  const actor = options.actor ?? 'teacher'
  const reads: URL[] = []
  const writes: Request[] = []
  const privateReads: string[] = []
  const financialReads: string[] = []

  await page.route('**/api/auth/me', async (route) => {
    const response = await route.fetch()
    const me = (await response.json()) as { role: string; permissions: string[] }
    expect(me.role).toBe('teacher')
    await route.fulfill({
      json: {
        ...me,
        name: 'معلم اختبار العرض',
        ...(actor === 'manager'
          ? {
              role: 'branch_manager',
              customRoleId: null,
              permissions: ['dashboard', 'students', 'classes'],
            }
          : actor === 'read-only' || actor === 'students-only' || actor === 'classes-only'
            ? {
                role: 'custom_staff',
                customRoleId: '00000000-0000-4000-8000-00000000ed09',
                customRoleName: 'قراءة تعليمية للاختبار',
                scopeMode: 'branches',
                classIds: [],
                permissions: [
                  'dashboard',
                  ...(actor === 'classes-only'
                    ? ['classes', 'classes.read']
                    : [
                        'students',
                        'students.read',
                        ...(actor === 'read-only' ? ['classes', 'classes.read'] : []),
                      ]),
                ],
              }
            : {}),
      },
    })
  })
  await page.route(/\/api\/branches(?:\?|$)/, (route) =>
    route.fulfill({
      json: { items: [{ id: branchId, name: 'فرع اختبار الواجهة', status: 'active' }] },
    }),
  )

  await page.route(
    /\/api\/(?:students|classes|education-stages|finance)(?:\/|\?|$)/,
    async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (request.method() !== 'GET') {
        writes.push(request)
        return route.fulfill({ status: 500, json: { error: { code: 'INTERNAL' } } })
      }
      reads.push(url)
      if (url.pathname === '/api/education-stages')
        return options.stagesRead
          ? options.stagesRead(route, url)
          : route.fulfill({ json: { items: [] } })
      if (url.pathname.startsWith('/api/finance')) {
        financialReads.push(url.pathname)
        return route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
      }
      if (url.pathname === '/api/students')
        return options.studentsRead
          ? options.studentsRead(route, url)
          : route.fulfill({ json: { items: educationStudents, nextCursor: null } })
      if (url.pathname === '/api/classes')
        return options.classesRead
          ? options.classesRead(route, url)
          : route.fulfill({
              json: {
                // Student RLS can yield zero for an actor without student-row read grants.
                // These occupied fixtures must be presented as unknown, never vacant.
                items:
                  actor === 'classes-only'
                    ? educationClasses.map((row) => ({ ...row, studentCount: 0 }))
                    : educationClasses,
              },
            })
      if (/^\/api\/students\/[^/]+$/.test(url.pathname))
        return options.profileRead
          ? options.profileRead(route, url)
          : route.fulfill({ json: { ...educationProfile, id: url.pathname.split('/').at(-1) } })
      privateReads.push(url.pathname)
      // A hidden tab must never depend on accidentally available private fixture responses.
      return route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
    },
  )
  await signIn(page, accounts.teacher, /\/app$/)
  return { reads, writes, privateReads, financialReads }
}

export async function noEducationOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
}

export async function educationScreenshot(page: Page, name: string) {
  const directory = path.resolve(import.meta.dirname, '../../../.data/qa/education-redesign')
  mkdirSync(directory, { recursive: true })
  await page.screenshot({ path: path.join(directory, name), fullPage: true })
}
