import { expect, test } from './fixtures'
import { expectFinancialAccessibility } from './finance-accessibility'
import {
  fixtureStaffUi,
  noStaffUiOverflow,
  refreshStaffUiReads,
  staffUiBranch,
  staffUiBranchName,
  staffUiScreenshot,
  staffUiUser,
  staffUiUserId,
} from './staff-ui-redesign-fixtures'

test.use({ viewport: { width: 1440, height: 1000 }, colorScheme: 'light' })
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' })
})

test('employee filters survive reload and keyboard profile navigation preserves the exact return URL and scroll', async ({
  page,
}) => {
  const rows = Array.from({ length: 30 }, (_, index) => ({
    ...staffUiUser,
    id: `00000000-0000-4000-8000-00000000${(0xfc00 + index).toString(16)}`,
    name: `موظف واجهة ${String(index + 1).padStart(2, '0')}`,
    status: 'inactive',
  }))
  const audit = await fixtureStaffUi(page, { rows })
  await page.goto('/app/users')
  await page.getByLabel('بحث الموظفين', { exact: true }).fill('موظف واجهة')
  await page.getByLabel('الدور', { exact: true }).selectOption('teacher')
  await page.getByLabel('حالة الموظف', { exact: true }).selectOption('inactive')
  await page.getByRole('combobox', { name: 'الفرع', exact: true }).selectOption(staffUiBranch)
  await expect
    .poll(() =>
      audit.reads.some(
        (url) =>
          url.pathname === '/api/users' &&
          url.searchParams.get('q') === 'موظف واجهة' &&
          url.searchParams.get('role') === 'teacher' &&
          url.searchParams.get('status') === 'inactive' &&
          url.searchParams.get('branchId') === staffUiBranch,
      ),
    )
    .toBe(true)
  const context = new URL(page.url()).pathname + new URL(page.url()).search
  await page.reload()
  await expect(page.getByLabel('بحث الموظفين', { exact: true })).toHaveValue('موظف واجهة')
  await expect(page.getByLabel('الدور', { exact: true })).toHaveValue('teacher')
  await expect(page.getByLabel('حالة الموظف', { exact: true })).toHaveValue('inactive')
  const link = page.getByRole('link', { name: `عرض ملف ${rows[20]!.name}`, exact: true })
  await link.focus()
  const position = await page.evaluate(() => window.scrollY)
  expect(position).toBeGreaterThan(300)
  await link.press('Enter')
  await expect(page.getByLabel('ملخص الموظف', { exact: true })).toBeVisible()
  const back = page.getByRole('link', { name: /العودة/ }).filter({ hasText: /المستخدمين|الموظفين/ })
  await expect(back).toHaveAttribute('href', context)
  await back.click()
  await expect(page).toHaveURL((url) => url.pathname + url.search === context)
  await expect(link).toBeVisible()
  await expect
    .poll(async () => Math.abs((await page.evaluate(() => window.scrollY)) - position))
    .toBeLessThanOrEqual(8)
  expect(audit.writes).toEqual([])
  expect(audit.privateReads).toEqual([])
})

for (const failure of [503, 403] as const) {
  test(`an initial ${failure} employee read offers retry without reporting an empty directory`, async ({
    page,
  }) => {
    let failing = true
    const audit = await fixtureStaffUi(page, {
      usersRead: (route) =>
        failing
          ? route.fulfill({
              status: failure,
              json: { error: { code: failure === 403 ? 'FORBIDDEN' : 'INTERNAL' } },
            })
          : route.fulfill({ json: { items: [staffUiUser], nextCursor: null } }),
    })
    await page.goto('/app/users')
    await expect(page.getByRole('button', { name: 'إعادة المحاولة', exact: true })).toBeVisible()
    await expect(page.getByRole('table', { name: 'قائمة الموظفين', exact: true })).toHaveCount(0)
    await expect(page.getByText(/لا يوجد .*مطابق/)).toHaveCount(0)
    failing = false
    await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click()
    await expect(
      page.getByRole('link', { name: `عرض ملف ${staffUiUser.name}`, exact: true }),
    ).toBeVisible()
    expect(audit.writes).toEqual([])
  })
}

test('a forbidden employee refresh removes cached directory rows and their contacts', async ({
  page,
}) => {
  let forbidden = false
  const audit = await fixtureStaffUi(page, {
    usersRead: (route) =>
      forbidden
        ? route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
        : route.fulfill({ json: { items: [staffUiUser], nextCursor: null } }),
  })
  await page.clock.install()
  await page.goto('/app/users')
  await expect(
    page.getByRole('link', { name: `عرض ملف ${staffUiUser.name}`, exact: true }),
  ).toBeVisible()
  forbidden = true
  await refreshStaffUiReads(page)
  await expect(page.getByRole('button', { name: 'إعادة المحاولة', exact: true })).toBeVisible()
  await expect(page.getByRole('table', { name: 'قائمة الموظفين', exact: true })).toHaveCount(0)
  await expect(page.getByText(staffUiUser.email, { exact: true })).toHaveCount(0)
  expect(audit.writes).toEqual([])
})

test('teacher assignments are a separate scoped read and do not request students or payroll', async ({
  page,
}) => {
  const audit = await fixtureStaffUi(page)
  await page.goto(`/app/users/${staffUiUserId}`)
  await expect(page.getByLabel('ملخص الموظف', { exact: true })).toContainText(staffUiBranchName)
  await expect(page.getByRole('heading', { name: 'الفصول الحالية', exact: true })).toBeVisible()
  await expect(page.getByText('فصل اختبار تعيين المعلم', { exact: true })).toBeVisible()
  await expect
    .poll(() => audit.reads.some((url) => url.pathname === `/api/teachers/${staffUiUserId}`))
    .toBe(true)
  await noStaffUiOverflow(page)
  await expectFinancialAccessibility(page)
  await staffUiScreenshot(page, 'employee-profile-desktop.png')
  expect(audit.privateReads).toEqual([])
  expect(audit.writes).toEqual([])
})

test('without teacher permission the employee profile does not fetch or display class assignments', async ({
  page,
}) => {
  const audit = await fixtureStaffUi(page, { actor: 'manager-no-teachers' })
  await page.goto(`/app/users/${staffUiUserId}`)
  await expect(page.getByLabel('ملخص الموظف', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'الفصول الحالية', exact: true })).toHaveCount(0)
  expect(audit.reads.some((url) => url.pathname.startsWith('/api/teachers'))).toBe(false)
  expect(audit.privateReads).toEqual([])
})

test('revoked teacher access hides cached class names while retaining the separately authorized employee profile', async ({
  page,
}) => {
  let forbidden = false
  const audit = await fixtureStaffUi(page, {
    teacherRead: (route) =>
      forbidden
        ? route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
        : route.fulfill({
            json: {
              id: staffUiUserId,
              classes: [
                { id: '00000000-0000-4000-8000-00000000fb04', name: 'فصل اختبار تعيين المعلم' },
              ],
            },
          }),
  })
  await page.clock.install()
  await page.goto(`/app/users/${staffUiUserId}`)
  await expect(page.getByText('فصل اختبار تعيين المعلم', { exact: true })).toBeVisible()
  forbidden = true
  await refreshStaffUiReads(page)
  await expect(page.getByRole('button', { name: 'إعادة المحاولة', exact: true })).toBeVisible()
  await expect(page.getByText('فصل اختبار تعيين المعلم', { exact: true })).toHaveCount(0)
  await expect(page.getByLabel('ملخص الموظف', { exact: true })).toBeVisible()
  expect(audit.writes).toEqual([])
})

test('revoked employee read hides the whole cached profile and action controls', async ({
  page,
}) => {
  let forbidden = false
  const audit = await fixtureStaffUi(page, {
    userRead: (route) =>
      forbidden
        ? route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
        : route.fulfill({ json: staffUiUser }),
  })
  await page.clock.install()
  await page.goto(`/app/users/${staffUiUserId}`)
  await expect(page.getByLabel('ملخص الموظف', { exact: true })).toBeVisible()
  forbidden = true
  await refreshStaffUiReads(page)
  await expect(page.getByText('ليست لديك صلاحية للقيام بذلك', { exact: true })).toBeVisible()
  await expect(page.getByLabel('ملخص الموظف', { exact: true })).toHaveCount(0)
  await expect(page.getByText(staffUiUser.email, { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /حذف|تعديل الموظف/ })).toHaveCount(0)
  expect(audit.writes).toEqual([])
})

test('a teacher without user-directory permission cannot fetch employee accounts or open creation controls', async ({
  page,
}) => {
  const audit = await fixtureStaffUi(page, { actor: 'teacher' })
  await page.goto('/app/users')
  await expect(page.getByRole('button', { name: 'موظف جديد', exact: true })).toHaveCount(0)
  await expect(page.getByRole('table', { name: 'قائمة الموظفين', exact: true })).toHaveCount(0)
  await page.goto(`/app/users/${staffUiUserId}`)
  await expect(page.getByLabel('ملخص الموظف', { exact: true })).toHaveCount(0)
  expect(audit.reads.filter((url) => url.pathname.startsWith('/api/users'))).toEqual([])
  expect(audit.writes).toEqual([])
})
