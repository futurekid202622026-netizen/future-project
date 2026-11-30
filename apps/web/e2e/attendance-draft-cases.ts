import { expect, test, type Page, type Route } from '@playwright/test'
import { expectToast } from './helpers'

type Mark = { studentId: string; status: 'present' | 'late' | 'absent'; note: string }
type Transition = 'date' | 'class' | 'branch' | 'link'

const id = (value: number) => `00000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`
const branchA = id(0xad01)
const branchB = id(0xad02)
const classA = id(0xad11)
const otherClassA = id(0xad12)
const classB = id(0xad13)
const originalDate = '2026-09-01'
const nextDate = '2026-09-02'
const branches = [
  { id: branchA, name: 'فرع فحص المسودة أ', status: 'active' },
  { id: branchB, name: 'فرع فحص المسودة ب', status: 'active' },
]
const classes = [
  { id: classA, branchId: branchA, name: 'فصل المسودة أ١', status: 'active' },
  { id: otherClassA, branchId: branchA, name: 'فصل المسودة أ٢', status: 'active' },
  { id: classB, branchId: branchB, name: 'فصل المسودة ب١', status: 'active' },
]
const childName = (index: number) => `طفل فحص المسودة ${index + 1}`
const students = (classId: string) => {
  const base = classId === classA ? 0xae00 : classId === otherClassA ? 0xaf00 : 0xb000
  return Array.from({ length: 10 }, (_, index) => ({
    studentId: id(base + index),
    studentName: childName(index),
  }))
}

/** Existing signed-in administrator journey; every attendance write is an HTTP fixture. */
export async function attendanceDraftCases(page: Page) {
  const stored = new Map<string, Mark[]>()
  const attempts: { path: string; records: Mark[] }[] = []
  let failure: 'server' | 'network' | null = null
  let failedClassReads = false
  const branchesMatcher = /\/api\/branches(?:\?|$)/
  const classesMatcher = /\/api\/classes(?:\?|$)/
  const rosterMatcher = /\/api\/attendance\/roster(?:\?|$)/
  const writesMatcher = /\/api\/attendance\/classes\/[^/]+\/days\/[^/?]+(?:\?|$)/
  const branchSelect = () =>
    page
      .getByRole('banner', { includeHidden: true })
      .getByRole('combobox', { name: 'الفرع', exact: true, includeHidden: true })
  const classSelect = () => page.getByLabel('الفصل', { exact: true })
  const dateInput = () => page.getByLabel('اليوم', { exact: true })
  const dialog = () => page.getByRole('dialog', { name: 'تغييرات غير محفوظة', exact: true })
  const expected = students(classA).map((student, index) => ({
    studentId: student.studentId,
    status: 'absent' as const,
    note: `مسودة فحص ${index + 1}`,
    expectedAttendance: { status: 'present' as const, checkIn: null, checkOut: null, note: '' },
  }))
  const handlers: [RegExp, (route: Route) => Promise<void>][] = [
    [
      branchesMatcher,
      async (route) => {
        await route.fulfill({ json: { items: branches } })
      },
    ],
    [
      classesMatcher,
      async (route) => {
        if (failedClassReads)
          return route.fulfill({
            status: 503,
            json: {
              error: { code: 'UNAVAILABLE', message: 'Synthetic reconnect class read failure' },
            },
          })
        const branch = new URL(route.request().url()).searchParams.get('branchId')
        await route.fulfill({
          json: { items: classes.filter((row) => !branch || row.branchId === branch) },
        })
      },
    ],
    [
      rosterMatcher,
      async (route) => {
        const url = new URL(route.request().url())
        const classId = url.searchParams.get('classId')!
        const date = url.searchParams.get('date')!
        const saved = stored.get(`${classId}:${date}`)
        await route.fulfill({
          json: {
            roster: students(classId).map((student) => ({
              ...student,
              attendance: {
                status: 'present',
                checkIn: null,
                note: '',
                ...saved?.find((mark) => mark.studentId === student.studentId),
              },
            })),
          },
        })
      },
    ],
    [
      writesMatcher,
      async (route) => {
        const request = route.request()
        if (request.method() !== 'PUT') return route.abort('blockedbyclient')
        const path = new URL(request.url()).pathname
        const records = (request.postDataJSON() as { records: Mark[] }).records
        attempts.push({ path, records })
        if (failure === 'network') return route.abort('internetdisconnected')
        if (failure === 'server')
          return route.fulfill({
            status: 503,
            json: { error: { code: 'UNAVAILABLE', message: 'Synthetic attendance save failure' } },
          })
        const parts = path.split('/')
        stored.set(`${parts[4]}:${parts[6]}`, records)
        await route.fulfill({ status: 204 })
      },
    ],
  ]

  async function originalScope() {
    await page.goto('/app/attendance')
    await expect(branchSelect().locator('option')).toHaveCount(3)
    await branchSelect().selectOption(branchA)
    await expect(classSelect()).toHaveValue(classA)
    if ((await dateInput().inputValue()) !== originalDate) {
      const loaded = page.waitForResponse((response) => {
        const url = new URL(response.url())
        return (
          url.pathname === '/api/attendance/roster' &&
          url.searchParams.get('classId') === classA &&
          url.searchParams.get('date') === originalDate
        )
      })
      await dateInput().fill(originalDate)
      await loaded
    }
    await expect(page.getByRole('group', { name: childName(9), exact: true })).toBeVisible()
  }

  async function markTen() {
    for (let index = 0; index < 10; index++) {
      await page
        .getByRole('group', { name: childName(index), exact: true })
        .getByRole('button', { name: 'غائب', exact: true })
        .click()
      await page
        .getByRole('textbox', { name: `ملاحظة ${childName(index)}`, exact: true })
        .fill(expected[index]!.note)
    }
    await expect(page.getByText('10 تغيير غير محفوظ', { exact: true })).toBeVisible()
  }

  async function expectTen(includeHidden = false) {
    for (let index = 0; index < 10; index++) {
      await expect(
        page
          .getByRole('group', { name: childName(index), exact: true, includeHidden })
          .getByRole('button', { name: 'غائب', exact: true, includeHidden }),
      ).toHaveAttribute('aria-pressed', 'true')
      await expect(
        page.getByRole('textbox', {
          name: `ملاحظة ${childName(index)}`,
          exact: true,
          includeHidden,
        }),
      ).toHaveValue(expected[index]!.note)
    }
  }

  async function changeScope(transition: Transition) {
    if (transition === 'date') await dateInput().fill(nextDate)
    else if (transition === 'class') await classSelect().selectOption(otherClassA)
    else if (transition === 'branch') await branchSelect().selectOption(branchB)
    else await page.getByRole('link', { name: 'الرئيسية', exact: true }).first().click()
    await expect(dialog()).toBeVisible()
  }

  async function expectOriginal() {
    await expect(page).toHaveURL(/\/app\/attendance$/)
    await expect(branchSelect()).toHaveValue(branchA)
    await expect(classSelect()).toHaveValue(classA)
    await expect(dateInput()).toHaveValue(originalDate)
  }

  async function expectDestination(transition: Transition) {
    await expect(dialog()).not.toBeVisible()
    if (transition === 'link') return expect(page).toHaveURL(/\/app$/)
    await expect(page).toHaveURL(/\/app\/attendance$/)
    await expect(dateInput()).toHaveValue(transition === 'date' ? nextDate : originalDate)
    await expect(branchSelect()).toHaveValue(transition === 'branch' ? branchB : branchA)
    await expect(classSelect()).toHaveValue(
      transition === 'class' ? otherClassA : transition === 'branch' ? classB : classA,
    )
    await expect(page.getByRole('group', { name: childName(9), exact: true })).toBeVisible()
  }

  for (const [matcher, handler] of handlers) await page.route(matcher, handler)
  try {
    for (const transition of ['date', 'class', 'branch', 'link'] as const) {
      await test.step(`ten attendance marks: ${transition} Stay / Discard / failed Save / recovered Save`, async () => {
        stored.clear()
        attempts.length = 0
        failure = null
        await originalScope()
        await markTen()
        await changeScope(transition)
        await dialog().getByRole('button', { name: 'البقاء', exact: true }).click()
        await expectOriginal()
        await expectTen()
        expect(attempts).toEqual([])

        await changeScope(transition)
        await dialog().getByRole('button', { name: 'تجاهل التغييرات', exact: true }).click()
        await expectDestination(transition)
        expect(attempts).toEqual([])
        await originalScope()
        await expect(page.getByRole('button', { name: 'حاضر', exact: true })).toHaveCount(10)
        for (let index = 0; index < 10; index++)
          await expect(
            page
              .getByRole('group', { name: childName(index), exact: true })
              .getByRole('button', { name: 'حاضر', exact: true }),
          ).toHaveAttribute('aria-pressed', 'true')
        await expect(page.getByRole('textbox', { name: /^ملاحظة طفل فحص المسودة/ })).toHaveCount(0)

        await markTen()
        await changeScope(transition)
        for (const rejected of ['server', 'network'] as const) {
          failure = rejected
          await dialog().getByRole('button', { name: 'حفظ ثم الانتقال', exact: true }).click()
          await expectToast(
            page,
            rejected === 'server'
              ? 'الخدمة غير متاحة الآن. حاول بعد قليل'
              : 'تعذر الاتصال بالخادم. تحقق من الإنترنت',
          )
          await expect(dialog()).toBeVisible()
          await expectOriginal()
          await expectTen(true)
          await expect(
            dialog().getByRole('button', { name: 'حفظ ثم الانتقال', exact: true }),
          ).toBeEnabled()
        }
        failure = null
        await dialog().getByRole('button', { name: 'حفظ ثم الانتقال', exact: true }).click()
        await expectDestination(transition)
        expect(attempts).toHaveLength(3)
        for (const attempt of attempts) {
          expect(attempt.path).toBe(`/api/attendance/classes/${classA}/days/${originalDate}`)
          expect(attempt.records).toEqual(expected)
        }
        await originalScope()
        await expectTen()
        await expect(page.getByRole('button', { name: 'حفظ الحضور', exact: true })).toBeDisabled()
      })
    }
    await test.step('a failed class refresh after actual reconnect retains ten draft marks until Retry succeeds', async () => {
      stored.clear()
      attempts.length = 0
      failure = null
      await originalScope()
      await markTen()
      await page.context().setOffline(true)
      await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false)
      failedClassReads = true
      await page.context().setOffline(false)
      const warning = page
        .getByRole('alert')
        .filter({ hasText: 'قائمة الفصول المعروضة من آخر قراءة ناجحة' })
      await expect(warning).toBeVisible()
      await expectOriginal()
      await expectTen()
      await expect(classSelect()).toBeDisabled()
      await expect(page.getByRole('button', { name: 'حفظ الحضور', exact: true })).toBeDisabled()
      expect(attempts).toEqual([])
      failedClassReads = false
      await warning.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click()
      await expect(warning).toHaveCount(0)
      await expect(classSelect()).toBeEnabled()
      await expectTen()
      await expect(page.getByRole('button', { name: 'حفظ الحضور', exact: true })).toBeEnabled()
      await page.getByRole('button', { name: 'حفظ الحضور', exact: true }).click()
      await expect.poll(() => attempts.length).toBe(1)
      expect(attempts[0]).toEqual({
        path: `/api/attendance/classes/${classA}/days/${originalDate}`,
        records: expected,
      })
      await expect(page.getByText('10 تغيير غير محفوظ', { exact: true })).toHaveCount(0)
    })
    await test.step('an actual offline paused attendance write retains all ten marks until reconnect', async () => {
      stored.clear()
      attempts.length = 0
      failure = null
      await originalScope()
      await markTen()
      await page.context().setOffline(true)
      await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false)
      await page.getByRole('button', { name: 'حفظ الحضور', exact: true }).click()
      await expect(page.getByRole('button', { name: 'حفظ الحضور', exact: true })).toBeDisabled()
      await expectOriginal()
      await expectTen()
      expect(attempts).toEqual([])
      await page.context().setOffline(false)
      await expectToast(page, 'تم حفظ الحضور')
      await expect.poll(() => attempts.length).toBe(1)
      expect(attempts[0]).toEqual({
        path: `/api/attendance/classes/${classA}/days/${originalDate}`,
        records: expected,
      })
      await expectTen()
      await expect(page.getByText('10 تغيير غير محفوظ', { exact: true })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'حفظ الحضور', exact: true })).toBeDisabled()
    })
  } finally {
    failedClassReads = false
    await page.context().setOffline(false)
    for (const [matcher, handler] of handlers) await page.unroute(matcher, handler)
    if (!page.isClosed()) await page.evaluate(() => localStorage.removeItem('fk.branch'))
  }
}
