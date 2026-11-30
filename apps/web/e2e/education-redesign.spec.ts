import { expect, test } from './fixtures'
import { expectFinancialAccessibility } from './finance-accessibility'
import { accounts, signIn } from './helpers'
import {
  classId,
  educationClasses,
  educationProfile,
  educationScreenshot,
  educationStudents,
  fixtureEducation,
  inactiveClassId,
  noEducationOverflow,
  studentId,
} from './education-redesign-fixtures'

test.use({ viewport: { width: 1440, height: 1000 }, colorScheme: 'light' })

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' })
})

test('student filters survive reload, keyboard profile navigation and the exact list return with scroll', async ({
  page,
}) => {
  const rows = Array.from({ length: 30 }, (_, index) => ({
    ...educationStudents[0]!,
    id: `00000000-0000-4000-8000-00000000${(0xee00 + index).toString(16)}`,
    name: `طفل واجهة ${String(index + 1).padStart(2, '0')}`,
    status: 'inactive',
    className: educationClasses[1]!.name,
  }))
  const audit = await fixtureEducation(page, {
    studentsRead: (route) => route.fulfill({ json: { items: rows, nextCursor: 'another-page' } }),
  })
  await page.goto('/app/students')
  await page.getByLabel('بحث الطلاب', { exact: true }).fill('طفل واجهة')
  await page.getByLabel('الفصل', { exact: true }).selectOption(inactiveClassId)
  await page.getByLabel('الحالة', { exact: true }).selectOption('inactive')
  await expect
    .poll(() =>
      audit.reads.some(
        (url) =>
          url.pathname === '/api/students' &&
          url.searchParams.get('q') === 'طفل واجهة' &&
          url.searchParams.get('classId') === inactiveClassId &&
          url.searchParams.get('status') === 'inactive',
      ),
    )
    .toBe(true)
  const context = new URL(page.url()).pathname + new URL(page.url()).search
  await page.reload()
  await expect(page.getByLabel('بحث الطلاب', { exact: true })).toHaveValue('طفل واجهة')
  await expect(page.getByLabel('الفصل', { exact: true })).toHaveValue(inactiveClassId)
  await expect(page.getByLabel('الحالة', { exact: true })).toHaveValue('inactive')
  await expect(
    page.getByText('30 طالب معروض · افتح الصف لعرض الملف', { exact: true }),
  ).toBeVisible()
  const row = page
    .getByRole('table', { name: 'قائمة الطلاب', exact: true })
    .getByRole('row')
    .filter({ hasText: rows[20]!.name })
  await row.focus()
  const position = await page.evaluate(() => window.scrollY)
  expect(position).toBeGreaterThan(300)
  await row.press('Enter')
  await expect(page.getByRole('region', { name: 'ملخص ملف الطالب', exact: true })).toBeVisible()
  const back = page.getByRole('link', { name: 'العودة للطلاب', exact: true })
  await expect(back).toHaveAttribute('href', context)
  await back.click()
  await expect(page).toHaveURL((url) => url.pathname + url.search === context)
  await expect(row).toBeVisible()
  await expect
    .poll(async () => Math.abs((await page.evaluate(() => window.scrollY)) - position))
    .toBeLessThanOrEqual(8)
  expect(audit.writes).toEqual([])
  expect(audit.financialReads).toEqual([])
})

test('an inactive class filter retains its raw id and student request when class metadata fails', async ({
  page,
}) => {
  let unavailable = false
  const audit = await fixtureEducation(page, {
    classesRead: (route) =>
      unavailable
        ? route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE' } } })
        : route.fulfill({ json: { items: educationClasses } }),
  })
  await page.goto(`/app/students?classId=${inactiveClassId}&status=inactive`)
  const selectedClass = page.getByLabel('الفصل', { exact: true })
  await expect(selectedClass).toHaveValue(inactiveClassId)
  await expect(
    selectedClass.getByRole('option', { name: /فصل اختبار غير نشط · غير نشط/ }),
  ).toHaveCount(1)
  expect(
    audit.reads
      .filter((url) => url.pathname === '/api/classes')
      .every((url) => !url.searchParams.has('status')),
  ).toBe(true)
  unavailable = true
  await page.reload()
  await expect(
    page.getByRole('status').filter({ hasText: 'فلتر الفصل المحدد ما زال مطبقًا' }),
  ).toBeVisible()
  await expect(selectedClass).toHaveValue(inactiveClassId)
  await expect(selectedClass).toBeDisabled()
  expect(new URL(page.url()).searchParams.get('classId')).toBe(inactiveClassId)
  await expect
    .poll(
      () =>
        audit.reads.filter(
          (url) =>
            url.pathname === '/api/students' && url.searchParams.get('classId') === inactiveClassId,
        ).length,
    )
    .toBeGreaterThanOrEqual(2)
  await expect(page.getByRole('table', { name: 'قائمة الطلاب', exact: true })).toBeVisible()
  unavailable = false
  await page.getByRole('button', { name: 'إعادة تحميل الفصول', exact: true }).click()
  await expect(selectedClass).toBeEnabled()
  await expect(selectedClass).toHaveValue(inactiveClassId)
  expect(audit.writes).toEqual([])
})

test('a forbidden class-metadata refresh removes cached class options while preserving the selected raw id', async ({
  page,
}) => {
  let forbidden = false
  const audit = await fixtureEducation(page, {
    classesRead: (route) =>
      forbidden
        ? route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
        : route.fulfill({ json: { items: educationClasses } }),
  })
  await page.clock.install()
  await page.goto(`/app/students?classId=${classId}`)
  const selectedClass = page.getByLabel('الفصل', { exact: true })
  await expect(
    selectedClass.getByRole('option', { name: educationClasses[0]!.name, exact: true }),
  ).toHaveCount(1)
  await expect(selectedClass).toHaveValue(classId)
  const initialClassReads = audit.reads.filter((url) => url.pathname === '/api/classes').length
  forbidden = true
  await page.clock.fastForward(31_000)
  // Exercise the existing reconnect query flow without reloading away the cached options.
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(
    page.getByRole('status').filter({ hasText: 'ليست لديك صلاحية للقيام بذلك' }),
  ).toBeVisible()
  expect(audit.reads.filter((url) => url.pathname === '/api/classes').length).toBeGreaterThan(
    initialClassReads,
  )
  for (const row of educationClasses)
    await expect(selectedClass.getByRole('option').filter({ hasText: row.name })).toHaveCount(0)
  await expect(selectedClass).toHaveValue(classId)
  await expect(selectedClass).toBeDisabled()
  await expect(
    selectedClass.getByRole('option', { name: 'الفصل المحدد', exact: true }),
  ).toHaveAttribute('value', classId)
  expect(new URL(page.url()).searchParams.get('classId')).toBe(classId)
  await expect(page.getByRole('table', { name: 'قائمة الطلاب', exact: true })).toBeVisible()
  expect(audit.writes).toEqual([])
})

for (const failure of [503, 403] as const) {
  test(`an initial ${failure} student read offers retry without a fake empty directory`, async ({
    page,
  }) => {
    let failing = true
    const audit = await fixtureEducation(page, {
      studentsRead: (route) =>
        failing
          ? route.fulfill({
              status: failure,
              json: { error: { code: failure === 403 ? 'FORBIDDEN' : 'UNAVAILABLE' } },
            })
          : route.fulfill({ json: { items: educationStudents, nextCursor: null } }),
    })
    await page.goto('/app/students')
    const message = failure === 403 ? 'ليست لديك صلاحية للقيام بذلك' : 'الخدمة غير متاحة الآن'
    await expect(page.getByRole('alert').filter({ hasText: message })).toBeVisible()
    await expect(page.getByRole('table', { name: 'قائمة الطلاب', exact: true })).toHaveCount(0)
    await expect(page.getByText('لا يوجد طلاب هنا بعد', { exact: true })).toHaveCount(0)
    await expect(page.getByText(/\d+ طالب معروض/)).toHaveCount(0)
    await expect(page.getByText(educationStudents[0]!.name, { exact: true })).toHaveCount(0)
    failing = false
    await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click()
    await expect(
      page.getByRole('row').filter({ hasText: educationStudents[0]!.name }),
    ).toBeVisible()
    expect(audit.writes).toEqual([])
  })
}

test('a failed student cursor keeps loaded rows and retries only that cursor', async ({ page }) => {
  let failing = true
  const audit = await fixtureEducation(page, {
    studentsRead: (route, url) => {
      const next = url.searchParams.has('cursor')
      if (next && failing)
        return route.fulfill({ status: 500, json: { error: { code: 'INTERNAL' } } })
      return route.fulfill({
        json: {
          items: [educationStudents[next ? 1 : 0]],
          nextCursor: next ? null : 'students-retry-cursor',
        },
      })
    },
  })
  await page.goto('/app/students')
  const first = page.getByRole('row').filter({ hasText: educationStudents[0]!.name })
  await expect(first).toBeVisible()
  await page.getByRole('button', { name: 'عرض المزيد', exact: true }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'آخر بيانات تم تحميلها' })).toBeVisible()
  await expect(first).toBeVisible()
  await expect(page.getByText('1 طالب معروض · افتح الصف لعرض الملف', { exact: true })).toBeVisible()
  const firstReads = audit.reads.filter(
    (url) => url.pathname === '/api/students' && !url.searchParams.has('cursor'),
  ).length
  failing = false
  await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click()
  await expect(page.getByRole('row').filter({ hasText: educationStudents[1]!.name })).toBeVisible()
  expect(
    audit.reads.filter(
      (url) => url.pathname === '/api/students' && !url.searchParams.has('cursor'),
    ),
  ).toHaveLength(firstReads)
  await expect(page.getByText('2 طالب معروض · افتح الصف لعرض الملف', { exact: true })).toBeVisible()
  expect(audit.writes).toEqual([])
})

test('class search normalizes Arabic and preserves status while accurate capacity and teacher facts work in both themes', async ({
  page,
}) => {
  const audit = await fixtureEducation(page)
  await page.goto('/app/classes')
  const summary = page.getByRole('region', { name: 'ملخص الفصول', exact: true })
  for (const [label, value] of [
    ['الفصول المعروضة', '3'],
    ['طلاب الفصول المعروضة', '22'],
    ['أماكن متاحة في الفصول النشطة', '8'],
  ]) {
    await expect(
      summary
        .locator(':scope > div')
        .filter({ has: page.getByText(label!, { exact: true }) })
        .getByText(value!, { exact: true }),
    ).toBeVisible()
  }
  await page.getByLabel('بحث الفصول', { exact: true }).fill('اسرة')
  await page.getByLabel('حالة الفصل', { exact: true }).selectOption('active')
  const card = page.getByRole('article', { name: educationClasses[0]!.name, exact: true })
  await expect(page.getByRole('article')).toHaveCount(1)
  await expect(card).toContainText('12 / 20')
  await expect(card).toContainText('8 أماكن متاحة')
  await expect(card).toContainText('3–5 سنوات')
  await expect(card).toContainText(educationClasses[0]!.teachers[0]!.name)
  await page.reload()
  await expect(page.getByLabel('بحث الفصول', { exact: true })).toHaveValue('اسرة')
  await expect(page.getByLabel('حالة الفصل', { exact: true })).toHaveValue('active')
  await expect(page.getByRole('article')).toHaveCount(1)
  await page.getByLabel('بحث الفصول', { exact: true }).fill('احمد')
  await expect(card).toBeVisible()
  await noEducationOverflow(page)
  await expectFinancialAccessibility(page)
  await educationScreenshot(page, 'classes-desktop.png')
  await page.getByRole('button', { name: 'تفعيل الوضع الداكن', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expectFinancialAccessibility(page)
  await educationScreenshot(page, 'classes-desktop-dark.png')
  await expect(page.getByRole('button', { name: 'فصل جديد', exact: true })).toHaveCount(0)
  await expect(card.getByRole('button', { name: 'تعديل', exact: true })).toHaveCount(0)
  await expect(card.getByRole('button', { name: 'حذف', exact: true })).toHaveCount(0)
  expect(audit.writes).toEqual([])
})

test('synthetic manager class deletion requires a dialog and Cancel issues no delete command', async ({
  page,
}) => {
  const audit = await fixtureEducation(page, { actor: 'manager' })
  await page.goto('/app/classes')
  const card = page.getByRole('article', { name: educationClasses[0]!.name, exact: true })
  await expect(page.getByRole('button', { name: 'فصل جديد', exact: true })).toBeVisible()
  await card.getByRole('button', { name: 'حذف', exact: true }).click()
  const dialog = page.getByRole('dialog', {
    name: `حذف فصل ${educationClasses[0]!.name}؟`,
    exact: true,
  })
  await expect(dialog).toContainText('لا يمكن حذف فصل به أطفال')
  await expect(dialog.getByRole('button', { name: 'حذف', exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: 'إلغاء', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(card).toBeVisible()
  expect(audit.writes).toEqual([])
})

test('a synthetic classes-only role sees capacity facts without treating RLS-hidden student counts as empty classes', async ({
  page,
}) => {
  const audit = await fixtureEducation(page, { actor: 'classes-only' })
  await page.goto('/app/classes')
  const summary = page.getByRole('region', { name: 'ملخص الفصول', exact: true })
  await expect(summary.getByText('الفصول المعروضة', { exact: true })).toBeVisible()
  await expect(summary.getByText('طلاب الفصول المعروضة', { exact: true })).toHaveCount(0)
  await expect(summary.getByText('أماكن متاحة في الفصول النشطة', { exact: true })).toHaveCount(0)
  await expect(summary.getByText('0', { exact: true })).toHaveCount(0)
  for (const row of educationClasses) {
    const card = page.getByRole('article', { name: row.name, exact: true })
    await expect(card.getByText('سعة الفصل', { exact: true })).toBeVisible()
    await expect(card.getByText(`${row.capacity} طفل`, { exact: true })).toBeVisible()
    await expect(card.getByText('عدد الطلاب غير متاح لهذا الدور', { exact: true })).toBeVisible()
    await expect(card.getByText(/أماكن متاحة|الفصل مكتمل|تجاوز السعة/)).toHaveCount(0)
    await expect(card.getByText(/0\s*\/\s*\d+/)).toHaveCount(0)
    await expect(card).toContainText(`${row.ageMin}–${row.ageMax} سنوات`)
  }
  await expect(
    page.getByRole('article', { name: educationClasses[0]!.name, exact: true }),
  ).toContainText(educationClasses[0]!.teachers[0]!.name)
  await expect(page.getByRole('link', { name: 'الطلاب', exact: true })).toHaveCount(0)
  for (const name of ['فصل جديد', 'تعديل', 'حذف'])
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await noEducationOverflow(page)
    await expectFinancialAccessibility(page)
  }
  await educationScreenshot(page, 'classes-only-mobile-320.png')
  await page.getByRole('button', { name: 'تفعيل الوضع الداكن', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await noEducationOverflow(page)
    await expectFinancialAccessibility(page)
  }
  await educationScreenshot(page, 'classes-only-mobile-dark.png')
  expect(audit.reads.filter((url) => url.pathname.startsWith('/api/students'))).toEqual([])
  expect(audit.privateReads).toEqual([])
  expect(audit.financialReads).toEqual([])
  expect(audit.writes).toEqual([])
})

test('synthetic students.read alone displays a read-only profile without private tabs, columns or requests', async ({
  page,
}) => {
  const audit = await fixtureEducation(page, { actor: 'students-only' })
  await page.goto('/app/students')
  const table = page.getByRole('table', { name: 'قائمة الطلاب', exact: true })
  await expect(table.getByRole('columnheader', { name: 'ولي الأمر', exact: true })).toHaveCount(0)
  await expect(table.getByRole('columnheader', { name: 'الهاتف', exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'تسجيل طفل جديد', exact: true })).toHaveCount(0)
  await table.getByRole('row').filter({ hasText: educationStudents[0]!.name }).press('Enter')
  await expect(page.getByRole('region', { name: 'ملخص ملف الطالب', exact: true })).toContainText(
    educationProfile.name,
  )
  await expect(page.getByRole('tab', { name: 'البيانات', exact: true })).toBeVisible()
  for (const label of ['أولياء الأمور', 'الصحة', 'الرسوم', 'الحضور'])
    await expect(page.getByRole('tab', { name: label, exact: true })).toHaveCount(0)
  await expect(
    page.getByRole('heading', { name: 'أشخاص آخرون مسموح لهم بالاستلام', exact: true }),
  ).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'تعديل', exact: true })).toHaveCount(0)
  await expectFinancialAccessibility(page)
  await educationScreenshot(page, 'profile-read-only-desktop.png')
  expect(audit.privateReads).toEqual([])
  expect(audit.financialReads).toEqual([])
  expect(audit.reads.filter((url) => url.pathname === '/api/classes')).toEqual([])
  expect(audit.writes).toEqual([])
})

test('a profile permission failure removes an already cached profile summary', async ({ page }) => {
  let forbidden = false
  const audit = await fixtureEducation(page, {
    profileRead: (route) =>
      forbidden
        ? route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
        : route.fulfill({ json: educationProfile }),
  })
  await page.clock.install()
  await page.goto(`/app/students/${studentId}`)
  const summary = page.getByRole('region', { name: 'ملخص ملف الطالب', exact: true })
  await expect(summary).toContainText(educationProfile.name)
  const initialProfileReads = audit.reads.filter(
    (url) => url.pathname === `/api/students/${studentId}`,
  ).length
  forbidden = true
  await page.clock.fastForward(31_000)
  await page.bringToFront()
  // TanStack listens on window; a document visibility event must bubble there.
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true })),
  )
  await expect
    .poll(() => audit.reads.filter((url) => url.pathname === `/api/students/${studentId}`).length)
    .toBeGreaterThan(initialProfileReads)
  await expect(
    page.getByRole('alert').filter({ hasText: 'ليست لديك صلاحية للقيام بذلك' }),
  ).toBeVisible()
  await expect(summary).toHaveCount(0)
  await expect(page.getByText(educationProfile.name, { exact: true })).toHaveCount(0)
  await expect(page.getByRole('tab', { name: 'البيانات', exact: true })).toHaveCount(0)
  expect(audit.writes).toEqual([])
})

test('an older delayed student search is cancelled and cannot replace the newer result', async ({
  page,
}) => {
  let releaseOlder = () => {}
  const gate = new Promise<void>((resolve) => (releaseOlder = resolve))
  const cancelled: string[] = []
  page.on('requestfailed', (request) => {
    const url = new URL(request.url())
    if (url.pathname === '/api/students' && url.searchParams.get('q') === 'قديم')
      cancelled.push(request.failure()?.errorText ?? '')
  })
  const audit = await fixtureEducation(page, {
    studentsRead: async (route, url) => {
      const q = url.searchParams.get('q')
      if (q === 'قديم') await gate
      await route.fulfill({
        json: {
          items: [
            {
              ...educationStudents[0]!,
              name:
                q === 'قديم'
                  ? 'نتيجة البحث القديمة'
                  : q === 'جديد'
                    ? 'نتيجة البحث الجديدة'
                    : educationStudents[0]!.name,
            },
          ],
          nextCursor: null,
        },
      })
    },
  })
  try {
    await page.goto('/app/students')
    const search = page.getByLabel('بحث الطلاب', { exact: true })
    await search.fill('قديم')
    await expect
      .poll(() => audit.reads.some((url) => url.searchParams.get('q') === 'قديم'))
      .toBe(true)
    await search.fill('جديد')
    await expect(page.getByRole('row').filter({ hasText: 'نتيجة البحث الجديدة' })).toBeVisible()
    await expect.poll(() => cancelled.length).toBe(1)
    releaseOlder()
    await page.unrouteAll({ behavior: 'wait' })
    await expect(page.getByRole('row').filter({ hasText: 'نتيجة البحث الجديدة' })).toBeVisible()
    await expect(page.getByText('نتيجة البحث القديمة', { exact: true })).toHaveCount(0)
    await expect(
      page.getByRole('alert').filter({ hasText: /تعذر الاتصال|خطأ غير متوقع/ }),
    ).toHaveCount(0)
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: /تعذر|خطأ/ })).toHaveCount(0)
    expect(audit.writes).toEqual([])
  } finally {
    releaseOlder()
  }
})

test('a genuine teacher can open an assigned student by keyboard while enrollment and finance remain unavailable', async ({
  page,
}) => {
  let authorization = ''
  const financialReads: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname === '/api/students') authorization = request.headers().authorization ?? ''
    if (url.pathname.startsWith('/api/finance')) financialReads.push(url.pathname)
  })
  await signIn(page, accounts.teacher, /\/app$/)
  const responsePromise = page.waitForResponse(
    (response) => new URL(response.url()).pathname === '/api/students' && response.status() === 200,
  )
  await page.goto('/app/students')
  const data = (await (await responsePromise).json()) as { items: { id: string; name: string }[] }
  expect(data.items.length).toBeGreaterThan(0)
  const student = data.items[0]!
  await page
    .getByRole('table', { name: 'قائمة الطلاب', exact: true })
    .getByRole('row')
    .filter({ hasText: student.name })
    .press('Enter')
  await expect(page.getByRole('region', { name: 'ملخص ملف الطالب', exact: true })).toContainText(
    student.name,
  )
  await expect(page.getByRole('tab', { name: 'التقييمات', exact: true })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'الرسوم', exact: true })).toHaveCount(0)
  expect(financialReads).toEqual([])
  expect(authorization).toMatch(/^Bearer /)
  const forbidden = await page.request.get(`/api/finance/students/${student.id}/statement`, {
    headers: { authorization },
  })
  expect(forbidden.status()).toBe(403)
})
