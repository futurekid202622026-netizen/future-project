import { expect, test } from './fixtures'
import {
  familyChild,
  familyGuardianId,
  familyLessonId,
  familyStudentId,
  fillFamilyRights,
  fixtureFamilyRights,
  legacyFamilyRights,
  noFamilyRights,
  openFamilyRights,
} from './family-rights-ui-fixtures'

test.use({ viewport: { width: 1440, height: 1000 }, colorScheme: 'light' })
test.afterEach(async ({ page }) => page.unrouteAll({ behavior: 'wait' }))

for (const actor of ['manager', 'teacher', 'custom'] as const) {
  test(`${actor} cannot open nursery family rights management`, async ({ page }) => {
    const audit = await fixtureFamilyRights(page, { actor })
    await page.goto(`/app/students/${familyStudentId}`)
    await page.getByRole('tab', { name: 'أولياء الأمور', exact: true }).click()
    await expect(page.getByRole('button', { name: 'حقوق الأسرة', exact: true })).toHaveCount(0)
    expect(audit.reads.filter((url) => url.pathname.endsWith('/nursery-rights'))).toEqual([])
    expect(audit.writes).toEqual([])
  })
}

test('legacy family rights require explicit selections and reserve unfinished capabilities', async ({
  page,
}) => {
  const audit = await fixtureFamilyRights(page)
  const dialog = await openFamilyRights(page)
  await expect(dialog.getByRole('checkbox')).toHaveCount(4)
  for (const checkbox of await dialog.getByRole('checkbox').all())
    await expect(checkbox).not.toBeChecked()
  await expect(
    dialog.getByText('الحسابات والمعلومات الصحية: غير متاحة لمنحها في هذه المرحلة.', {
      exact: true,
    }),
  ).toBeVisible()
  await expect(dialog.getByText(/اختيار بداية مستقبلية يوقف الوصول الآن/)).toBeVisible()
  await expect(page.getByText('غير مسموح بالاستلام', { exact: true })).toBeVisible()
  expect(audit.writes).toEqual([])
})

test('an unreadable pickup status is unknown rather than a denial or legacy fallback', async ({
  page,
}) => {
  const audit = await fixtureFamilyRights(page, { actor: 'teacher', effectiveCanPickup: null })
  await page.goto(`/app/students/${familyStudentId}`)
  await page.getByRole('tab', { name: 'أولياء الأمور', exact: true }).click()
  await expect(
    page.getByText('حالة تصريح الاستلام غير متاحة لحسابك', { exact: true }),
  ).toBeVisible()
  await expect(page.getByText('غير مسموح بالاستلام', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'حقوق الأسرة', exact: true })).toHaveCount(0)
  expect(audit.reads.filter((url) => url.pathname.endsWith('/nursery-rights'))).toEqual([])
  expect(audit.writes).toEqual([])
})

test('family rights submit one explicit dated snapshot and preserve bigint revision', async ({
  page,
}) => {
  let release: (() => void) | undefined
  const response = new Promise<void>((resolve) => {
    release = resolve
  })
  const current = {
    ...legacyFamilyRights,
    mode: 'explicit' as const,
    revision: '9007199254740993',
    current: {
      revision: '9007199254740993',
      validFrom: '2026-10-14',
      validUntil: null,
      rights: { ...noFamilyRights },
      reason: 'سبب سابق',
      createdAt: '2026-10-14T07:00:00Z',
      createdBy: familyGuardianId,
    },
  }
  const audit = await fixtureFamilyRights(page, {
    rights: (route) => route.fulfill({ json: current }),
    write: async (route) => {
      await response
      await route.fulfill({ json: current })
    },
  })
  const dialog = await openFamilyRights(page)
  await fillFamilyRights(page)
  await dialog.locator('form').evaluate((form) => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  await expect.poll(() => audit.writes.length).toBe(1)
  expect(audit.writes[0]?.method()).toBe('PUT')
  expect(audit.writes[0]?.postDataJSON()).toEqual({
    expectedRevision: '9007199254740993',
    validFrom: '2026-10-20',
    validUntil: '2026-12-31',
    rights: { ...noFamilyRights, attendance: true },
    reason: 'تفويض مصطنع لمتابعة الحضور فقط',
  })
  release?.()
  await expect(dialog).toHaveCount(0)
})

test('family rights validate reason and date range before sending a command', async ({ page }) => {
  const audit = await fixtureFamilyRights(page)
  const dialog = await openFamilyRights(page)
  await dialog.getByLabel(/^بداية سريان الحقوق/).fill('2026-10-20')
  await dialog.getByLabel('نهاية سريان الحقوق', { exact: true }).fill('2026-10-19')
  await dialog
    .locator('form')
    .evaluate((form) =>
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
    )
  await expect(
    dialog.getByText('تاريخ النهاية لا يمكن أن يسبق البداية', { exact: true }),
  ).toBeVisible()
  await expect(dialog.getByText('اكتب سبب تحديد الحقوق', { exact: true })).toBeVisible()
  expect(audit.writes).toEqual([])
})

test('conflict refresh changes only the revision baseline while preserving the entire rights draft', async ({
  page,
}) => {
  let current = legacyFamilyRights
  const audit = await fixtureFamilyRights(page, {
    rights: (route) => route.fulfill({ json: current }),
    write: (route) =>
      audit.writes.length === 1
        ? route.fulfill({
            status: 409,
            json: { error: { code: 'CONFLICT', message: 'Concurrent modification' } },
          })
        : route.fulfill({ json: current }),
  })
  const dialog = await openFamilyRights(page)
  await fillFamilyRights(page)
  await dialog.getByRole('button', { name: 'حفظ حقوق الأسرة', exact: true }).click()
  await expect(dialog.getByText(/عدّل شخص آخر الحقوق/)).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'حفظ حقوق الأسرة', exact: true })).toBeDisabled()
  current = {
    ...legacyFamilyRights,
    revision: '9007199254740994',
    mode: 'explicit',
    effectiveRights: { ...noFamilyRights, education: true },
    current: {
      revision: '9007199254740994',
      validFrom: '2026-10-14',
      validUntil: null,
      rights: { ...noFamilyRights, education: true },
      reason: 'تعديل شخص آخر',
      createdAt: '2026-10-14T08:00:00Z',
      createdBy: familyGuardianId,
    },
  }
  await dialog.getByRole('button', { name: 'تحديث النسخة الحالية', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'حفظ حقوق الأسرة', exact: true })).toBeEnabled()
  await expect(
    dialog.getByRole('checkbox', { name: 'التعليم وبيانات الطفل', exact: true }),
  ).not.toBeChecked()
  await expect(dialog.getByRole('checkbox', { name: 'متابعة الحضور', exact: true })).toBeChecked()
  await expect(dialog.getByLabel(/^بداية سريان الحقوق/)).toHaveValue('2026-10-20')
  await expect(dialog.getByLabel('نهاية سريان الحقوق', { exact: true })).toHaveValue('2026-12-31')
  await expect(dialog.getByLabel(/^سبب تحديد أو تعديل الحقوق/)).toHaveValue(
    'تفويض مصطنع لمتابعة الحضور فقط',
  )
  await dialog.getByRole('button', { name: 'حفظ حقوق الأسرة', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(audit.writes).toHaveLength(2)
  expect(audit.writes[1]?.postDataJSON()).toEqual({
    ...audit.writes[0]?.postDataJSON(),
    expectedRevision: '9007199254740994',
  })
})

test('a permission denial hides the cached rights and draft instead of allowing a retry write', async ({
  page,
}) => {
  const audit = await fixtureFamilyRights(page, {
    write: (route) =>
      route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN', message: 'Forbidden' } } }),
  })
  const dialog = await openFamilyRights(page)
  await fillFamilyRights(page)
  await dialog.getByRole('button', { name: 'حفظ حقوق الأسرة', exact: true }).click()
  await expect(
    dialog.getByText('لم تعد لديك صلاحية إدارة حقوق الأسرة.', { exact: true }),
  ).toBeVisible()
  await expect(dialog.getByRole('checkbox')).toHaveCount(0)
  await expect(dialog.locator('form')).toHaveCount(0)
  expect(audit.writes).toHaveLength(1)
})

test('an ended guardian link can be inspected but cannot grant new rights', async ({ page }) => {
  const audit = await fixtureFamilyRights(page, {
    rights: (route) =>
      route.fulfill({
        json: { ...legacyFamilyRights, linkActive: false, effectiveRights: noFamilyRights },
      }),
  })
  const dialog = await openFamilyRights(page)
  await expect(
    dialog.getByText('انتهى ارتباط هذا الشخص بالطفل؛ لا يمكن حفظ حقوق جديدة.', { exact: true }),
  ).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'حفظ حقوق الأسرة', exact: true })).toBeDisabled()
  expect(audit.writes).toEqual([])
})

test('pickup-only parent has minimal metadata and own entitlement without educational or attendance reads', async ({
  page,
}) => {
  const minimal = {
    ...familyChild,
    dob: undefined,
    gender: undefined,
    enrollmentDate: undefined,
    pickups: [],
    capabilities: { ...noFamilyRights, pickup: true },
  }
  const audit = await fixtureFamilyRights(page, {
    actor: 'parent',
    children: (route) => route.fulfill({ json: { items: [minimal] } }),
    child: (route) => route.fulfill({ json: minimal }),
  })
  await page.goto(`/portal/children/${familyStudentId}`)
  await expect(page.getByRole('heading', { name: familyChild.name, exact: true })).toBeVisible()
  await expect(
    page.getByText('مسموح لك باستلام هذا الطفل وفق الحقوق السارية.', { exact: true }),
  ).toBeVisible()
  await expect(page.getByRole('tab')).toHaveCount(0)
  await expect(page.getByText('مستلم آخر مصطنع', { exact: false })).toHaveCount(0)
  expect(
    audit.reads.filter((url) =>
      /\/(attendance|evaluations|behavior|curriculum|meetings)$/.test(url.pathname),
    ),
  ).toEqual([])
})

test('attendance-only parent sees attendance independently without education or meetings', async ({
  page,
}) => {
  const limited = {
    ...familyChild,
    capabilities: { ...noFamilyRights, attendance: true },
    canPickup: false,
  }
  const audit = await fixtureFamilyRights(page, {
    actor: 'parent',
    children: (route) => route.fulfill({ json: { items: [limited] } }),
    child: (route) => route.fulfill({ json: limited }),
  })
  await page.goto(`/portal/children/${familyStudentId}`)
  await expect(page.getByRole('tab', { name: 'الحضور', exact: true })).toBeVisible()
  await expect(page.getByRole('tab')).toHaveCount(1)
  await expect(page.getByText('حضور مصطنع', { exact: true })).toBeVisible()
  expect(
    audit.reads.filter((url) => /\/(evaluations|behavior|curriculum|meetings)$/.test(url.pathname)),
  ).toEqual([])
})

test('education-only parent does not query attendance and sees educational child info', async ({
  page,
}) => {
  const limited = {
    ...familyChild,
    capabilities: { ...noFamilyRights, education: true },
    canPickup: false,
  }
  const audit = await fixtureFamilyRights(page, {
    actor: 'parent',
    children: (route) => route.fulfill({ json: { items: [limited] } }),
    child: (route) => route.fulfill({ json: limited }),
  })
  await page.goto(`/portal/children/${familyStudentId}`)
  await expect(page.getByRole('tab', { name: 'الحضور', exact: true })).toHaveCount(0)
  await page.getByRole('tab', { name: 'بيانات', exact: true }).click()
  await expect(page.getByText('تاريخ الميلاد', { exact: true })).toBeVisible()
  await expect(page.getByText('مستلم آخر مصطنع (الخالة)', { exact: true })).toBeVisible()
  expect(audit.reads.filter((url) => /\/(attendance|meetings)$/.test(url.pathname))).toEqual([])
})

test('five-second rights refresh removes an open lesson dialog and reloads uncached lessons after a regrant', async ({
  page,
}) => {
  let current = familyChild
  let lessonReads = 0
  const audit = await fixtureFamilyRights(page, {
    actor: 'parent',
    child: (route) => route.fulfill({ json: current }),
    feature: (route, url) => {
      if (url.pathname.endsWith('/attendance'))
        return route.fulfill({
          json: { summary: { present: 0, absent: 0, late: 0, total: 0 }, days: [] },
        })
      if (url.pathname.endsWith('/curriculum'))
        return route.fulfill({
          json: {
            items: [
              {
                id: familyGuardianId,
                name: 'مادة مصطنعة',
                lessons: [
                  {
                    id: familyLessonId,
                    title: `درس مصطنع ${++lessonReads}`,
                    homeworkText: '',
                    homeworkDueAt: null,
                    hasPdf: false,
                    videoUrl: null,
                  },
                ],
              },
            ],
          },
        })
      if (url.pathname.endsWith(`/lessons/${familyLessonId}`))
        return route.fulfill({
          json: {
            id: familyLessonId,
            title: 'تفاصيل درس سري مصطنع',
            homeworkText: '',
            homeworkDueAt: null,
            pdfFileId: null,
            videoUrl: null,
            quizUrl: null,
            meetingUrl: null,
            textbookTitle: null,
            pageFrom: null,
            pageTo: null,
          },
        })
      return route.fulfill({ json: { items: [] } })
    },
  })
  await page.clock.install()
  await page.goto(`/portal/children/${familyStudentId}`)
  await page.getByRole('tab', { name: 'الدروس', exact: true }).click()
  await page.getByRole('button', { name: 'درس مصطنع 1', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  current = { ...familyChild, capabilities: { ...noFamilyRights, meetings: true, pickup: true } }
  await page.clock.fastForward(6000)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('tab', { name: 'الدروس', exact: true })).toHaveCount(0)
  await expect(page.getByText('تفاصيل درس سري مصطنع', { exact: true })).toHaveCount(0)
  current = familyChild
  await page.clock.fastForward(6000)
  await expect(page.getByRole('tab', { name: 'الدروس', exact: true })).toBeVisible()
  await page.getByRole('tab', { name: 'الدروس', exact: true }).click()
  await expect(page.getByRole('button', { name: 'درس مصطنع 2', exact: true })).toBeVisible()
  expect(lessonReads).toBe(2)
  expect(audit.writes).toEqual([])
})

test('home rights refresh removes meetings when the last meeting entitlement is revoked', async ({
  page,
}) => {
  let current = familyChild
  const audit = await fixtureFamilyRights(page, {
    actor: 'parent',
    children: (route) => route.fulfill({ json: { items: [current] } }),
    feature: (route) =>
      route.fulfill({
        json: {
          items: [
            {
              id: familyLessonId,
              title: 'اجتماع مصطنع خاص',
              startsAt: '2026-10-20T08:00:00Z',
              meetingUrl: null,
              notes: 'تفاصيل اجتماع',
              branchName: familyChild.branchName,
            },
          ],
        },
      }),
  })
  await expect(page.getByText('اجتماع مصطنع خاص', { exact: true })).toBeVisible()
  await page.clock.install()
  current = { ...familyChild, capabilities: { ...noFamilyRights, pickup: true } }
  await page.clock.fastForward(6000)
  await expect(page.getByText('اجتماع مصطنع خاص', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'الاجتماعات القادمة', exact: true })).toHaveCount(
    0,
  )
  expect(audit.writes).toEqual([])
})

test('a forbidden child refresh hides cached metadata and attendance', async ({ page }) => {
  let forbidden = false
  const audit = await fixtureFamilyRights(page, {
    actor: 'parent',
    child: (route) =>
      forbidden
        ? route.fulfill({
            status: 404,
            json: { error: { code: 'NOT_FOUND', message: 'Child not found' } },
          })
        : route.fulfill({ json: familyChild }),
  })
  await page.goto(`/portal/children/${familyStudentId}`)
  await expect(page.getByText('حضور مصطنع', { exact: true })).toBeVisible()
  await page.clock.install()
  forbidden = true
  await page.clock.fastForward(6000)
  await expect(page.getByRole('heading', { name: familyChild.name, exact: true })).toHaveCount(0)
  await expect(page.getByText('حضور مصطنع', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('tab')).toHaveCount(0)
  expect(audit.writes).toEqual([])
})

test('a paused child rights refresh hides cached panels until access can be rechecked', async ({
  page,
}) => {
  await fixtureFamilyRights(page, { actor: 'parent' })
  await page.goto(`/portal/children/${familyStudentId}`)
  await expect(page.getByText('حضور مصطنع', { exact: true })).toBeVisible()
  await page.clock.install()
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await page.clock.fastForward(6000)
  await expect(
    page.getByRole('alert').filter({ hasText: 'تعذر الاتصال بالخادم. تحقق من الإنترنت' }),
  ).toBeVisible()
  await expect(page.getByRole('heading', { name: familyChild.name, exact: true })).toHaveCount(0)
  await expect(page.getByText('حضور مصطنع', { exact: true })).toHaveCount(0)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(page.getByRole('heading', { name: familyChild.name, exact: true })).toBeVisible()
})
