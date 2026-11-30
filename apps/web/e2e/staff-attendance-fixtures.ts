import { mkdirSync } from 'node:fs'
import path from 'node:path'
import type { StaffAttendanceCardMetadata, StaffAttendanceScanResult } from '@fk/shared'
import { expect, type Page, type Request, type Route } from './fixtures'
import {
  fixtureAttendanceScan,
  scanBranchId,
  scanBranchName,
  scanPhoto,
} from './attendance-scan-fixtures'

export const staffUserId = '00000000-0000-4000-8000-00000000ec01'
export const staffCardId = '00000000-0000-4000-8000-00000000ec02'
export const staffToken = `fk-staff-attendance:v1:${'S'.repeat(43)}`
export const staffCard = { id: staffCardId, issuedAt: '2026-10-09T05:00:00.000Z' }
export const staffIdentity: StaffAttendanceCardMetadata = {
  userId: staffUserId,
  userName: 'موظفة اختبار الحضور',
  role: 'teacher',
  userStatus: 'active',
  branchId: scanBranchId,
  branchName: scanBranchName,
  photoAvailable: true,
  card: null,
}
export const staffResult: StaffAttendanceScanResult = {
  outcome: 'recorded',
  workDate: '2026-10-09',
  timezone: 'Africa/Cairo',
  userId: staffUserId,
  userName: staffIdentity.userName,
  branchId: scanBranchId,
  direction: 'check_in',
  checkIn: '2026-10-09T05:12:00.000Z',
  checkOut: null,
}

type Handler = (route: Route, url: URL) => Promise<void>

/** Real sign-in, synthetic staff presentation data, and no persistent employee writes. */
export async function fixtureStaffAttendance(
  page: Page,
  options: {
    actor?: 'manager' | 'scan-only' | 'teacher'
    identity?: Partial<StaffAttendanceCardMetadata>
    cardDirectoryRead?: Handler
    cardRead?: Handler
    cardPhotoRead?: Handler
    cardWrite?: Handler
    scanWrite?: Handler
    movementsRead?: Handler
    openSessionsRead?: Handler
    reviewCloseWrite?: Handler
  } = {},
) {
  const base = await fixtureAttendanceScan(page, { actor: 'manager' })
  const staffScans: Request[] = []
  const staffCardWrites: Request[] = []
  const reviewCloseWrites: Request[] = []
  const staffReads: URL[] = []
  const cardDirectoryReads: URL[] = []
  let active = options.identity?.card ?? null
  const currentIdentity = () => ({ ...staffIdentity, ...options.identity, card: active })
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.pathname === '/api/auth/me') {
      const response = await route.fetch()
      const me = (await response.json()) as { role: string; permissions: string[] }
      expect(me.role).toBe('teacher')
      const actor = options.actor ?? 'manager'
      return route.fulfill({
        json: {
          ...me,
          name: 'موظف اختبار المسح',
          branchIds: [scanBranchId],
          classIds: [],
          ...(actor === 'manager'
            ? {
                role: 'branch_manager',
                customRoleId: null,
                permissions: ['dashboard', 'attendance', 'attendance.read', 'attendance.write'],
              }
            : actor === 'scan-only'
              ? {
                  role: 'custom_staff',
                  customRoleId: '00000000-0000-4000-8000-00000000ec03',
                  customRoleName: 'استقبال اختبار الموظفين',
                  scopeMode: 'branches',
                  permissions: ['dashboard', 'attendance', 'attendance.staff.scan'],
                }
              : { role: 'teacher', customRoleId: null, permissions: ['dashboard', 'attendance'] }),
        },
      })
    }
    if (url.pathname.startsWith('/api/auth/')) return route.fallback()
    if (request.method() !== 'GET') {
      if (url.pathname === '/api/attendance/staff/scan' && request.method() === 'POST') {
        staffScans.push(request)
        if (options.scanWrite) return options.scanWrite(route, url)
        const input = request.postDataJSON() as { direction: 'check_in' | 'check_out' }
        const duplicates = staffScans.filter(
          (scan) => (scan.postDataJSON() as { direction: string }).direction === input.direction,
        )
        return route.fulfill({
          json: {
            ...staffResult,
            direction: input.direction,
            outcome: duplicates.length === 1 ? 'recorded' : 'already_recorded',
            checkOut: input.direction === 'check_out' ? '2026-10-09T13:42:00.000Z' : null,
          },
        })
      }
      if (/^\/api\/attendance\/staff\/cards\/users\/[^/]+(?:\/photo)?$/.test(url.pathname)) {
        staffCardWrites.push(request)
        if (options.cardWrite) return options.cardWrite(route, url)
        if (request.method() === 'POST' && !url.pathname.endsWith('/photo')) {
          expect(request.postDataJSON()).toEqual({
            branchId: scanBranchId,
            expectedCardId: active?.id ?? null,
          })
          active = staffCard
          return route.fulfill({
            json: { userId: staffUserId, card: staffCard, token: staffToken },
          })
        }
        if (request.method() === 'DELETE' && !url.pathname.endsWith('/photo')) {
          expect(url.searchParams.get('branchId')).toBe(scanBranchId)
          expect(url.searchParams.get('expectedCardId')).toBe(active?.id)
          active = null
          return route.fulfill({ status: 204 })
        }
        return route.fulfill({ status: 500, json: { error: { code: 'INTERNAL' } } })
      }
      if (
        /^\/api\/attendance\/staff\/movements\/users\/[^/]+\/close$/.test(url.pathname) &&
        request.method() === 'POST'
      ) {
        reviewCloseWrites.push(request)
        return options.reviewCloseWrite
          ? options.reviewCloseWrite(route, url)
          : route.fulfill({ status: 500, json: { error: { code: 'INTERNAL' } } })
      }
      base.blockedWrites.push(url.pathname)
      return route.fulfill({ status: 500, json: { error: { code: 'INTERNAL' } } })
    }
    if (/^\/api\/(?:students|users|finance|payroll|classes)(?:\/|$)/.test(url.pathname)) {
      base.privateReads.push(url.pathname)
      return route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
    }
    if (url.pathname === '/api/attendance/staff/cards') {
      staffReads.push(url)
      cardDirectoryReads.push(url)
      return options.cardDirectoryRead
        ? options.cardDirectoryRead(route, url)
        : route.fulfill({ json: { items: [currentIdentity()], nextCursor: null } })
    }
    if (/^\/api\/attendance\/staff\/cards\/users\/[^/]+\/photo$/.test(url.pathname)) {
      staffReads.push(url)
      return options.cardPhotoRead
        ? options.cardPhotoRead(route, url)
        : route.fulfill({
            contentType: 'image/png',
            headers: { 'Cache-Control': 'no-store' },
            body: scanPhoto,
          })
    }
    if (/^\/api\/attendance\/staff\/cards\/users\/[^/]+$/.test(url.pathname)) {
      staffReads.push(url)
      return options.cardRead
        ? options.cardRead(route, url)
        : route.fulfill({ json: currentIdentity() })
    }
    if (
      url.pathname === '/api/attendance/staff/movements' ||
      url.pathname === '/api/attendance/staff/open-sessions'
    ) {
      staffReads.push(url)
      if (url.pathname.endsWith('/movements') && options.movementsRead)
        return options.movementsRead(route, url)
      if (url.pathname.endsWith('/open-sessions') && options.openSessionsRead)
        return options.openSessionsRead(route, url)
      return route.fulfill({ json: { items: [], nextCursor: null, timezone: 'Africa/Cairo' } })
    }
    return route.fallback()
  })
  return { ...base, staffScans, staffCardWrites, reviewCloseWrites, staffReads, cardDirectoryReads }
}

export async function openStaffCard(page: Page) {
  await page.goto('/app/attendance/staff-cards')
  await page.getByLabel('الفرع', { exact: true }).selectOption(scanBranchId)
  await page.getByLabel('الموظف', { exact: true }).selectOption(staffUserId)
}

export async function openStaffScanner(page: Page) {
  await page.goto('/app/attendance/staff-scan')
  await page
    .getByRole('combobox', { name: 'فرع تسجيل الحركة', exact: true })
    .selectOption(scanBranchId)
}

export async function staffUsb(page: Page) {
  await page.getByRole('combobox', { name: 'طريقة المسح', exact: true }).selectOption('usb')
  await expect(page.getByLabel('كود الكارت', { exact: true })).toBeVisible()
}

export async function submitStaffCard(
  page: Page,
  token = staffToken,
  direction: 'check_in' | 'check_out' = 'check_in',
) {
  await page.getByLabel('كود الكارت', { exact: true }).fill(token)
  await page
    .getByRole('button', {
      name: direction === 'check_in' ? 'تسجيل الحضور' : 'تسجيل الانصراف',
      exact: true,
    })
    .click()
}

export async function staffAttendanceScreenshot(page: Page, name: string) {
  const directory = path.resolve(import.meta.dirname, '../../../.data/qa/staff-attendance')
  mkdirSync(directory, { recursive: true })
  await page.screenshot({ path: path.join(directory, name), fullPage: true })
}
