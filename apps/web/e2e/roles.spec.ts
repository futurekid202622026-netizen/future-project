import { expect, test } from './fixtures'
import { accounts, expectToast, signIn } from './helpers'

test.describe('teacher', () => {
  test('takes attendance and cannot open finance', async ({ page }) => {
    await signIn(page, accounts.teacher, /\/app$/)
    const nav = page.getByRole('navigation').first()
    await expect(nav.getByRole('link', { name: 'الحضور' })).toBeVisible()
    await expect(nav.getByRole('link', { name: 'الحسابات' })).toHaveCount(0)

    await page.goto('/app/attendance')
    const firstRow = page.getByRole('list', { name: 'كشف حضور الأطفال' }).getByRole('group').first()
    // Change the first child to any status other than the saved one.
    await firstRow.locator('button[aria-pressed="false"]').first().click()
    await page.getByRole('button', { name: 'حفظ الحضور' }).click()
    await expectToast(page, 'تم حفظ الحضور')

    await page.goto('/app/finance')
    await expect(page.getByText(/ليست لديك صلاحية|ليس ضمن صلاحياتك/).first()).toBeVisible()
  })
})

test.describe('accountant', () => {
  test('sees the finance summary', async ({ page }) => {
    await signIn(page, accounts.accountant, /\/app$/)
    await page.goto('/app/finance')
    await expect(
      page.getByRole('heading', { name: 'الحسابات', level: 1, exact: true }),
    ).toBeVisible()
    await expect(page.getByRole('tab', { name: 'الفواتير' })).toBeVisible()
  })
})

test.describe('parent', () => {
  test('lands on the portal and only sees their own child', async ({ page }) => {
    await signIn(page, accounts.parent, /\/portal$/)
    const children = page.locator('main a[href^="/portal/children/"]')
    await expect(children).toHaveCount(1)
    await children.first().click()
    await expect(page.getByRole('tab', { name: 'الحضور' })).toBeVisible()
    await expect(page.getByText('آخر 30 يوماً')).toBeVisible()
    // No fees for parents (ADR-038).
    await expect(page.getByRole('tab', { name: 'الرسوم' })).toHaveCount(0)

    await page.goto('/app/students')
    await expect(page).toHaveURL(/\/portal$/)
    await page.goto('/portal/children/00000000-0000-7000-8000-000000000000')
    await expect(page.getByText('غير موجود أو ليس ضمن صلاحياتك')).toBeVisible()
  })
})

test('wrong password shows one generic message', async ({ page }) => {
  await page.goto('/login')
  await page.getByLabel('البريد الإلكتروني أو رقم الهاتف').fill(accounts.teacher)
  await page.locator('input[autocomplete="current-password"]').fill('not-the-password-123')
  await page.getByRole('button', { name: 'دخول' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page).toHaveURL(/\/login/)
})

test('changing parent accounts clears the previous family from the client cache', async ({
  page,
}) => {
  await signIn(page, accounts.parent, /\/portal$/)
  const children = page.locator('main a[href^="/portal/children/"]')
  await expect(children).toHaveCount(1)
  const firstChild = await children.first().getAttribute('href')
  await page.getByRole('button', { name: 'تسجيل الخروج' }).click()
  await expect(page).toHaveURL(/\/login/)
  // Remain inside the same document so the QueryClient is retained.
  await page.getByLabel('البريد الإلكتروني أو رقم الهاتف').fill(accounts.parent2)
  await page.locator('input[autocomplete="current-password"]').fill(accounts.password)
  await page.getByRole('button', { name: 'دخول' }).click()
  await expect(page).toHaveURL(/\/portal$/)
  await expect(children).toHaveCount(1)
  await expect(children.first()).not.toHaveAttribute('href', firstChild!)
})
