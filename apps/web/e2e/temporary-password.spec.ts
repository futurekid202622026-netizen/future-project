import { test, expect } from './fixtures'
import { accounts, enterPassword, expectToast, totp } from './helpers'

test('an administrator creates and resets a real staff password, with a forced change on each first login', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000)
  const initial = 'river stone cloud lantern 71'
  const chosen = 'sunset garden copper forest 82'
  const replacement = 'marble delta pine silver 93'
  const final = 'plum valley amber ocean 94'
  const suffix = Date.now().toString(36)
  const email = `temporary-staff-${suffix}@example.test`

  await enterPassword(page, accounts.admin)
  await expect(page.getByRole('heading', { name: 'تفعيل التحقق بخطوتين' })).toBeVisible()
  const secret = (await page.locator('details code').textContent())!.trim()
  await page.getByLabel('الرمز من التطبيق').fill(totp(secret))
  await page.getByRole('button', { name: 'تفعيل', exact: true }).click()
  await page.getByLabel('حفظت الرموز في مكان آمن').check()
  await page.getByRole('button', { name: 'متابعة', exact: true }).click()
  await expect(page).toHaveURL(/\/app$/)

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/app/users')
  await page.getByRole('button', { name: 'موظف جديد', exact: true }).click()
  const create = page.getByRole('dialog', { name: 'موظف جديد', exact: true })
  await expect(
    create.getByRole('combobox', { name: 'طريقة إعداد الدخول', exact: true }),
  ).toHaveValue('temporary_password')
  const setupMode = create.getByRole('combobox', { name: 'طريقة إعداد الدخول', exact: true })
  await setupMode.selectOption('activation_link')
  await expect(create.getByLabel(/^كلمة المرور المؤقتة/)).toHaveCount(0)
  await setupMode.selectOption('temporary_password')
  await expect(create.getByLabel(/^كلمة المرور المؤقتة/)).toHaveValue('')
  await create.getByLabel(/^كلمة المرور المؤقتة/).fill(initial)
  await create.getByLabel(/^تأكيد كلمة المرور المؤقتة/).fill('a mismatched long phrase')
  await create.getByRole('button', { name: 'إضافة', exact: true }).click()
  await expect(create.getByText('كلمتا المرور غير متطابقتين', { exact: true })).toBeVisible()
  await create.getByLabel(/^تأكيد كلمة المرور المؤقتة/).fill(initial)
  await create.getByRole('textbox', { name: /^الاسم/ }).fill(`موظف اختبار ${suffix}`)
  await create.getByRole('textbox', { name: /^البريد الإلكتروني/ }).fill(email)
  await create
    .getByRole('group', { name: /^الفروع/ })
    .getByRole('checkbox')
    .first()
    .check()
  const createdResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/users' && response.request().method() === 'POST',
  )
  await create.getByRole('button', { name: 'إضافة', exact: true }).click()
  const created = await createdResponse
  expect(created.status()).toBe(201)
  const staff = (await created.json()) as {
    id: string
    mustChangePassword: boolean
    delivery: string
  }
  expect(staff.mustChangePassword).toBe(true)
  expect(staff.delivery).toBe('temporary_password')
  await expect(page).toHaveURL(new RegExp(`/app/users/${staff.id}$`))
  await expect(page.getByText('يلزم تغيير كلمة المرور', { exact: true })).toBeVisible()

  const context = await browser.newContext({
    baseURL: 'http://localhost:3300',
    viewport: { width: 390, height: 844 },
  })
  try {
    const employee = await context.newPage()
    const signIn = async (password: string) => {
      await employee.goto('/login')
      await employee.getByLabel('البريد الإلكتروني أو رقم الهاتف').fill(email)
      await employee.locator('input[autocomplete="current-password"]').fill(password)
      await employee.getByRole('button', { name: 'دخول', exact: true }).click()
      await expect(employee).toHaveURL(/\/change-password$/)
    }
    const change = async (current: string, password: string) => {
      await employee.getByLabel(/^كلمة المرور الحالية/).fill(current)
      await employee.getByLabel(/^كلمة المرور الجديدة/).fill(password)
      await employee.getByLabel(/^تأكيد كلمة المرور الجديدة/).fill(password)
      await employee.getByRole('button', { name: 'تغيير كلمة المرور', exact: true }).click()
      await expect(employee).toHaveURL(/\/app$/)
    }
    await signIn(initial)
    await employee.goto('/app/users')
    await expect(employee).toHaveURL(/\/change-password$/)
    await change(initial, chosen)

    await page.setViewportSize({ width: 320, height: 740 })
    await page.getByRole('button', { name: 'تعيين كلمة مرور مؤقتة', exact: true }).click()
    const reset = page.getByRole('dialog', { name: 'تعيين كلمة مرور مؤقتة', exact: true })
    await expect(reset).toBeVisible()
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1)
    await reset.getByLabel(/^كلمة المرور المؤقتة/).fill('password123')
    await reset.getByLabel(/^تأكيد كلمة المرور المؤقتة/).fill('password123')
    await reset.getByRole('button', { name: 'تعيين كلمة المرور', exact: true }).click()
    await expect(reset.getByText('شائعة جداً وسهلة التخمين', { exact: true })).toBeVisible()
    await reset.getByLabel(/^كلمة المرور المؤقتة/).fill(replacement)
    await reset.getByLabel(/^تأكيد كلمة المرور المؤقتة/).fill(replacement)
    const resetResponse = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === `/api/users/${staff.id}/temporary-password` &&
        response.request().method() === 'PUT',
    )
    await reset.getByRole('button', { name: 'تعيين كلمة المرور', exact: true }).click()
    expect((await resetResponse).status()).toBe(200)
    await expectToast(page, 'تم تعيين كلمة مرور مؤقتة؛ يجب تغييرها عند أول دخول')
    await expect(reset).toHaveCount(0)
    await employee.goto('/app')
    await expect(employee).toHaveURL(/\/login(?:\?|$)/)
    await signIn(replacement)
    await change(replacement, final)
  } finally {
    await context.close()
  }
})
