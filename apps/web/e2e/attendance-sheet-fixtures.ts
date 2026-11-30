import { mkdirSync } from 'node:fs'
import path from 'node:path'
import type { AttendanceMonthSheet } from '@fk/shared'
import { renderAttendanceSheetPdf } from '../../api/src/pdf/attendance-sheet'
import { expect, type Page, type Route } from './fixtures'
import { accounts, signIn } from './helpers'

export const sheetClassId = '00000000-0000-4000-8000-00000000ea01'
const branchId = '00000000-0000-4000-8000-00000000ea02'
export const sheetMonth = '2026-10'
export const monthlySheet: AttendanceMonthSheet = {
  generatedAt: '2026-10-08T12:00:00.000Z',
  organizationName: 'فيوتشر كيد - اختبار العرض',
  class: { id: sheetClassId, name: 'فصل كشف الاختبار', branchId, branchName: 'فرع كشف الاختبار' },
  month: sheetMonth,
  days: 31,
  rows: [
    {
      studentId: '00000000-0000-4000-8000-00000000ea03',
      studentName: 'طالب كشف الاختبار',
      days: ['present', 'absent', 'late', ...Array<null>(28).fill(null)],
      present: 1,
      absent: 1,
      late: 1,
      unrecorded: 28,
    },
    {
      studentId: '00000000-0000-4000-8000-00000000ea04',
      studentName: 'طالب بلا تسجيل',
      days: Array<null>(31).fill(null),
      present: 0,
      absent: 0,
      late: 0,
      unrecorded: 31,
    },
  ],
  totals: { students: 2, present: 1, absent: 1, late: 1, unrecorded: 59 },
}

export const sheetUrl = `/app/attendance/sheet?classId=${sheetClassId}&month=${sheetMonth}`

/** Real teacher sign-in; synthetic scoped report DTOs exercise presentation only. */
export async function fixtureMonthlySheet(
  page: Page,
  options: {
    actor?: 'teacher' | 'custom-read-only' | 'custom-no-reports'
    reportRead?: (route: Route, url: URL) => Promise<void>
    pdfRead?: (route: Route, pdf: Buffer) => Promise<void>
  } = {},
) {
  const reads: URL[] = []
  const privateReads: string[] = []
  const writes: string[] = []
  const pdf = await renderAttendanceSheetPdf(monthlySheet)
  // Sign-in/refresh are real; presentation checks must never mutate domain data.
  await page.route(/\/api\//, async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'GET' || url.pathname.startsWith('/api/auth/')) return route.fallback()
    writes.push(url.pathname)
    return route.fulfill({ status: 500, json: { error: { code: 'INTERNAL' } } })
  })
  await page.route('**/api/auth/me', async (route) => {
    const response = await route.fetch()
    const me = (await response.json()) as { role: string; permissions: string[] }
    expect(me.role).toBe('teacher')
    await route.fulfill({
      json: {
        ...me,
        name: 'معلم كشف الاختبار',
        ...(options.actor?.startsWith('custom')
          ? {
              role: 'custom_staff',
              customRoleId: '00000000-0000-4000-8000-00000000ea05',
              scopeMode: 'classes',
              classIds: [sheetClassId],
              branchIds: [branchId],
              permissions: [
                'dashboard',
                'classes',
                'classes.read',
                'attendance',
                'attendance.read',
                ...(options.actor === 'custom-read-only' ? ['reports', 'reports.read'] : []),
              ],
            }
          : {}),
      },
    })
  })
  await page.route(/\/api\/branches(?:\?|$)/, (route) =>
    route.fulfill({
      json: { items: [{ id: branchId, name: monthlySheet.class.branchName, status: 'active' }] },
    }),
  )
  await page.route(
    /\/api\/(?:reports|attendance|classes|students|finance)(?:\/|\?|$)/,
    async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (request.method() !== 'GET') {
        writes.push(url.pathname)
        return route.fulfill({ status: 500, json: { error: { code: 'INTERNAL' } } })
      }
      reads.push(url)
      if (url.pathname.startsWith('/api/reports/attendance-sheet/')) {
        if (options.reportRead) return options.reportRead(route, url)
        if (url.pathname.endsWith('.pdf') && options.pdfRead) return options.pdfRead(route, pdf)
        if (url.pathname.endsWith('.pdf'))
          return route.fulfill({
            contentType: 'application/pdf',
            headers: { 'Content-Disposition': 'attachment; filename="attendance-2026-10.pdf"' },
            body: pdf,
          })
        if (url.pathname.endsWith('.xlsx'))
          return route.fulfill({
            contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            body: Buffer.from('Synthetic explicitly chosen Excel response'),
          })
        return route.fulfill({ json: monthlySheet })
      }
      if (url.pathname === '/api/classes')
        return route.fulfill({
          json: {
            items: [
              { id: sheetClassId, name: monthlySheet.class.name, branchId, status: 'active' },
            ],
          },
        })
      privateReads.push(url.pathname)
      return route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
    },
  )
  await signIn(page, accounts.teacher, /\/app$/)
  return { reads, privateReads, writes }
}

export async function monthlyScreenshot(page: Page, name: string) {
  const directory = path.resolve(import.meta.dirname, '../../../.data/qa/attendance-sheet')
  mkdirSync(directory, { recursive: true })
  await page.screenshot({ path: path.join(directory, name), fullPage: true })
}

export async function noMonthlyPageOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
}
