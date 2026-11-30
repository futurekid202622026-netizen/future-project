import { test, expect } from './fixtures'
import { accounts, enterPassword, totp } from './helpers'
import { CSRF_HEADER, CSRF_VALUE } from '@fk/shared'

test('real branch contract permits creating online group 1 without policy setup', async ({
  page,
}, testInfo) => {
  test.setTimeout(120000)
  await enterPassword(page, accounts.admin)
  await expect(page.getByRole('heading', { name: 'تفعيل التحقق بخطوتين' })).toBeVisible()
  const secret = (await page.locator('details code').textContent())!.trim()
  await page.getByLabel('الرمز من التطبيق').fill(totp(secret))
  const authenticated = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/auth/mfa/setup/confirm' && r.ok(),
  )
  await page.getByRole('button', { name: 'تفعيل', exact: true }).click()
  const session = (await (await authenticated).json()) as { accessToken: string }
  await page.getByLabel('حفظت الرموز في مكان آمن').check()
  await page.getByRole('button', { name: 'متابعة', exact: true }).click()
  await expect(page).toHaveURL(/\/app$/)
  const headers = { Authorization: `Bearer ${session.accessToken}`, [CSRF_HEADER]: CSRF_VALUE }
  // Demonstrate the old request is rejected by the real API, not a permissive fixture.
  expect((await page.request.get('/api/branches?limit=100', { headers })).status()).toBe(400)
  const branchesResponse = await page.request.get('/api/branches', { headers })
  expect(branchesResponse.status()).toBe(200)
  const branches = (await branchesResponse.json()).items as {
    id: string
    name: string
    status: string
  }[]
  const branch = branches.find((b) => b.name.includes('المعادي'))!
  expect(branch).toBeTruthy()
  const branchReads: URL[] = []
  page.on('request', (r) => {
    const url = new URL(r.url())
    if (url.pathname === '/api/branches') branchReads.push(url)
  })
  await page.goto('/app/services')
  await page.getByText('ما الفرق بين الخدمة والمجموعة والسياسات؟', { exact: true }).click()
  await expect(page.getByText(/يمكن إنشاؤها قبل تجهيز السياسة والسعر/)).toBeVisible()
  const serviceName = `العربية للفروع ${Date.now()}`
  await page.getByRole('button', { name: 'إضافة خدمة', exact: true }).click()
  let dialog = page.getByRole('dialog', { name: 'إضافة خدمة', exact: true })
  await dialog.getByLabel(/^اسم الخدمة/).fill(serviceName)
  const serviceSaved = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/services' && r.request().method() === 'POST',
  )
  await dialog.getByRole('button', { name: 'حفظ الإعداد', exact: true }).click()
  const serviceResponse = await serviceSaved
  expect(serviceResponse.status()).toBe(201)
  const service = (await serviceResponse.json()) as { id: string }
  await expect(dialog).toHaveCount(0)
  await page.getByRole('button', { name: `عرض مجموعات ${serviceName}`, exact: true }).click()
  await page.getByRole('button', { name: 'إضافة مجموعة', exact: true }).click()
  dialog = page.getByRole('dialog', { name: 'إضافة مجموعة', exact: true })
  await dialog.getByLabel(/^اسم المجموعة/).fill('1')
  await dialog.getByLabel('طريقة تقديم المجموعة', { exact: true }).selectOption('online')
  await expect(dialog.getByRole('button', { name: 'حفظ الإعداد', exact: true })).toBeDisabled()
  await dialog.getByLabel(/^فرع المجموعة/).selectOption(branch.id)
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'حفظ الإعداد', exact: true })).toBeEnabled()
  await page.setViewportSize({ width: 320, height: 740 })
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
  await dialog.screenshot({ path: testInfo.outputPath('group-create-320.png') })
  const groupSaved = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === `/api/services/${service.id}/groups` &&
      r.request().method() === 'POST',
  )
  await dialog.getByRole('button', { name: 'حفظ الإعداد', exact: true }).click()
  const groupResponse = await groupSaved
  expect(groupResponse.status()).toBe(201)
  const group = (await groupResponse.json()) as {
    id: string
    name: string
    branchId: string
    deliveryMode: string
  }
  expect(group).toMatchObject({ name: '1', branchId: branch.id, deliveryMode: 'online' })
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('heading', { name: '1', exact: true })).toBeVisible()
  expect(branchReads.length).toBeGreaterThan(0)
  expect(branchReads.every((url) => url.search === '')).toBe(true)
  const savedGroups = await page.request.get(`/api/services/${service.id}/groups`, { headers })
  expect((await savedGroups.json()).items.some((g: { id: string }) => g.id === group.id)).toBe(true)
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 10000 })
  await page.screenshot({ path: testInfo.outputPath('group-created-320.png'), fullPage: true })
  await page.locator(`a[href='/app/services/${service.id}/policies']`).click()
  await page.getByText('كيفية إعداد قواعد الاشتراك', { exact: true }).click()
  await expect(page.getByText(/يحفظ النظام النسخة والمسؤول وتاريخ التفعيل تلقائيًا/)).toBeVisible()
  await expect(page.getByText(/يمكنك إنشاء المجموعة أولًا/)).toBeVisible()
  await page.getByRole('button', { name: 'ضبط قواعد الاشتراك', exact: true }).click()
  const rules = page.getByRole('dialog', { name: 'قواعد الاشتراك', exact: true })
  await expect(rules.getByRole('combobox', { name: 'اختيار المجموعة', exact: true })).toHaveValue(
    '',
  )
  await expect(rules.getByRole('button', { name: 'حفظ وتفعيل', exact: true })).toBeDisabled()
  await rules
    .getByRole('combobox', { name: 'اختيار المجموعة', exact: true })
    .selectOption('family_choice')
  await rules
    .getByRole('combobox', { name: 'تأكيد المقعد', exact: true })
    .selectOption('after_payment')
  await rules
    .getByRole('combobox', { name: 'دخول المتعلم', exact: true })
    .selectOption('family_only')
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
  await rules.screenshot({ path: testInfo.outputPath('quick-registration-320.png') })
  const activated = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === `/api/services/${service.id}/policies/quick-registration` &&
      r.request().method() === 'POST',
  )
  await rules.getByRole('button', { name: 'حفظ وتفعيل', exact: true }).click()
  const first = await activated
  expect(first.status()).toBe(201)
  const original = (await first.json()) as {
    policy: { id: string }
    version: { id: string; status: string; registrationRules: { seatConfirmation: string } }
  }
  expect(original.version.status).toBe('approved')
  await expect(rules).toHaveCount(0)
  await page.getByRole('button', { name: 'ضبط قواعد الاشتراك', exact: true }).click()
  await expect(rules.getByRole('combobox', { name: 'تأكيد المقعد', exact: true })).toHaveValue(
    'after_payment',
  )
  await rules
    .getByRole('combobox', { name: 'تأكيد المقعد', exact: true })
    .selectOption('before_payment')
  await rules.getByRole('button', { name: 'حفظ وتفعيل', exact: true }).click()
  await expect(rules).toHaveCount(0)
  const history = (
    await (
      await page.request.get(`/api/services/${service.id}/policies/${original.policy.id}`, {
        headers,
      })
    ).json()
  ).versions as { id: string; status: string; registrationRules: { seatConfirmation: string } }[]
  expect(history).toHaveLength(2)
  expect(history[0]!.registrationRules.seatConfirmation).toBe('before_payment')
  expect(
    history.find((v) => v.id === original.version.id)?.registrationRules.seatConfirmation,
  ).toBe('after_payment')
})
