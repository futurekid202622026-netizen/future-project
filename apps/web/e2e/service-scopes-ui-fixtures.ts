import type { StaffServiceAssignmentsDetail, StaffServiceAssignmentEntry } from '@fk/shared'
import {
  fixtureStaffAssignments,
  staffUiBranch,
  staffUiOtherBranch,
  staffUiUserId,
} from './staff-assignments-ui-fixtures'
import { expect, type Page, type Route, type Request } from './fixtures'

export { staffUiBranch, staffUiUserId }
export const serviceId = '00000000-0000-4000-8000-00000000fc01'
export const groupId = '00000000-0000-4000-8000-00000000fc02'
export const service = { id: serviceId, name: 'البرمجة للاختبار', status: 'active', revision: '1' }
export const group = {
  id: groupId,
  serviceId,
  branchId: staffUiBranch,
  branchName: 'فرع التكليفات',
  deliveryMode: 'online',
  name: 'مجموعة البرمجة أونلاين',
  status: 'active',
  revision: '1',
}
export const emptyServiceAssignments: StaffServiceAssignmentsDetail = {
  userId: staffUiUserId,
  revision: '0',
  assignmentConfigured: false,
  configurationMatchesRole: true,
  hasServicePermission: true,
  role: 'teacher',
  customRoleId: null,
  scopeMode: 'classes',
  today: '2026-10-18',
  effectiveEntries: [],
  current: null,
  history: [],
}
/** Real teacher login, followed by explicitly mocked actor and business HTTP. */
export async function serviceUi(
  page: Page,
  options: {
    actor?: 'admin' | 'reader' | 'denied'
    detail?: StaffServiceAssignmentsDetail
    handle?: (route: Route, url: URL) => Promise<boolean>
  } = {},
) {
  await fixtureStaffAssignments(page, {
    actor: options.actor === 'admin' || !options.actor ? 'admin' : 'teacher',
  })
  if (options.actor === 'reader')
    await page.route('**/api/auth/me', async (route) => {
      const response = await route.fetch()
      const actual = await response.json()
      await route.fulfill({
        json: {
          ...actual,
          permissions: ['dashboard', 'services', 'services.read'],
          branchIds: [staffUiOtherBranch],
          classIds: [],
        },
      })
    })
  const writes: Request[] = []
  const reads: URL[] = []
  let detail = options.detail ?? emptyServiceAssignments
  await page.route(
    /\/api\/(?:services(?:\/|\?|$)|users\/[^/]+\/service-assignments(?:\?|$))/,
    async (route) => {
      const req = route.request()
      const url = new URL(req.url())
      if (req.method() === 'GET') reads.push(url)
      else writes.push(req)
      if (options.handle && (await options.handle(route, url))) return
      if (url.pathname.endsWith('/service-assignments')) {
        if (req.method() === 'PUT') {
          const payload = req.postDataJSON() as {
            entries: StaffServiceAssignmentEntry[]
            expectedRevision: string
            reason: string
          }
          const version = {
            revision: (BigInt(payload.expectedRevision) + 1n).toString(),
            role: detail.role,
            customRoleId: detail.customRoleId,
            scopeMode: detail.scopeMode,
            entries: payload.entries,
            reason: payload.reason,
            createdAt: '2026-10-18T09:00:00.000Z',
            createdBy: staffUiUserId,
          }
          detail = {
            ...detail,
            revision: version.revision,
            assignmentConfigured: true,
            current: version,
            history: [version, ...detail.history],
            effectiveEntries: payload.entries,
          }
        }
        return route.fulfill({ json: detail })
      }
      if (req.method() === 'GET') {
        if (url.pathname.endsWith(`/groups/${groupId}`)) return route.fulfill({ json: group })
        if (url.pathname.endsWith('/groups'))
          return route.fulfill({ json: { items: [group], nextCursor: null } })
        if (url.pathname.endsWith(`/${serviceId}`)) return route.fulfill({ json: service })
        return route.fulfill({ json: { items: [service], nextCursor: null } })
      }
      return route.fulfill({
        status: req.method() === 'POST' ? 201 : 200,
        json: req.url().includes('/groups') ? group : service,
      })
    },
  )
  return { reads, writes }
}
export async function openServiceAssignments(page: Page) {
  await page.goto(`/app/users/${staffUiUserId}`)
  await page.getByRole('button', { name: 'إدارة تكليفات الخدمات', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'تكليفات الموظف في الخدمات', exact: true })
  await expect(dialog.getByRole('button', { name: 'إضافة تكليف خدمة', exact: true })).toBeEnabled()
  return dialog
}
export async function fillServiceAssignment(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'تكليفات الموظف في الخدمات', exact: true })
  await dialog.getByRole('button', { name: 'إضافة تكليف خدمة', exact: true }).click()
  await dialog.getByLabel(/^الخدمة 1/).selectOption(serviceId)
  await dialog.getByLabel(/^الفرع 1/).selectOption(staffUiBranch)
  await dialog.getByLabel(/^المجموعة 1/).selectOption(groupId)
  await dialog.getByLabel(/^بداية السريان 1/).fill('2026-10-20')
  await dialog.getByLabel('نهاية السريان 1', { exact: true }).fill('2026-12-31')
  await dialog.getByLabel(/^سبب تغيير تكليفات الخدمات/).fill('تكليف مصطنع مستقل عن الحضانة')
  return dialog
}
