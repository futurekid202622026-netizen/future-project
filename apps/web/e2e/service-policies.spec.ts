import { test, expect } from './fixtures'
import { accounts, enterPassword, totp, signIn } from './helpers'
import { CSRF_HEADER, CSRF_VALUE } from '@fk/shared'
import type { ServicePolicyDetail, ServicePolicyVersion } from '@fk/shared'

test('policies preserve approved versions and recover a real conflicting draft before scheduling approval', async ({
  page,
}, testInfo) => {
  test.setTimeout(120000)
  await enterPassword(page, accounts.admin)
  await expect(page.getByRole('heading', { name: 'تفعيل التحقق بخطوتين' })).toBeVisible()
  const secret = (await page.locator('details code').textContent())!.trim()
  await page.getByLabel('الرمز من التطبيق').fill(totp(secret))
  const authenticated = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/auth/mfa/setup/confirm' && response.ok(),
  )
  await page.getByRole('button', { name: 'تفعيل', exact: true }).click()
  const session = (await (await authenticated).json()) as {
    accessToken: string
    user: { id: string }
  }
  await page.getByLabel('حفظت الرموز في مكان آمن').check()
  await page.getByRole('button', { name: 'متابعة', exact: true }).click()
  await expect(page).toHaveURL(/\/app$/)
  const headers = { Authorization: `Bearer ${session.accessToken}`, [CSRF_HEADER]: CSRF_VALUE }
  const response = await page.request.post('/api/services', {
    headers,
    data: { name: `خدمة سياسة ${Date.now()}` },
  })
  expect(response.status()).toBe(201)
  const service = (await response.json()) as { id: string }
  const base = `/api/services/${service.id}/policies`
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/app/services/${service.id}/policies`)
  await page.getByText('سياسات متقدمة', { exact: true }).click()
  await page.getByRole('button', { name: 'إضافة سياسة', exact: true }).click()
  const create = page.getByRole('dialog', { name: 'إضافة سياسة', exact: true })
  await create.getByLabel(/^اسم السياسة/).fill('سياسة تجريبية')
  await create.getByLabel(/^نوع السياسة/).selectOption('registration')
  await create.getByLabel(/^سبب الإجراء/).fill('إعداد السياسة')
  const createdResponse = page.waitForResponse(
    (result) => new URL(result.url()).pathname === base && result.request().method() === 'POST',
  )
  await create.getByRole('button', { name: 'إنشاء المسودة', exact: true }).click()
  const created = (await (await createdResponse).json()) as {
    policy: { id: string }
    version: ServicePolicyVersion
  }
  const path = `${base}/${created.policy.id}`
  const first = page.getByRole('region', { name: 'الإصدار 1', exact: true })
  await expect(first).toBeVisible()
  const detail = (await (await page.request.get(path, { headers })).json()) as ServicePolicyDetail
  const today = detail.today
  const tomorrow = new Date(Date.parse(`${today}T12:00:00Z`) + 86400000).toISOString().slice(0, 10)
  await first.getByRole('button', { name: 'إرسال للاعتماد', exact: true }).click()
  const incomplete = page.getByRole('dialog', { name: 'إرسال للاعتماد', exact: true })
  await incomplete.getByLabel(/^سبب الإجراء/).fill('مراجعة')
  await incomplete.getByRole('button', { name: 'إرسال للاعتماد', exact: true }).click()
  await expect(incomplete.getByRole('alert')).toContainText('أكمل محتوى السياسة')
  await page.keyboard.press('Escape')
  await first.getByRole('button', { name: 'تعديل المسودة', exact: true }).click()
  let editor = page.getByRole('dialog', { name: 'تعديل مسودة السياسة', exact: true })
  await editor.getByLabel('محتوى السياسة', { exact: true }).fill('المحتوى الأول المحفوظ للاختبار')
  await editor.getByLabel('مسؤول السياسة', { exact: true }).selectOption(session.user.id)
  await editor.getByLabel('تاريخ السريان', { exact: true }).fill(today)
  await editor.getByRole('button', { name: 'إعداد قواعد تسجيل الكورس', exact: true }).click()
  for (const label of ['اختيار المجموعة', 'تأكيد المقعد', 'حساب المتعلم في الخدمة'])
    await expect(editor.getByLabel(label, { exact: true })).toHaveValue('')
  await editor.getByLabel('اختيار المجموعة', { exact: true }).selectOption('family_choice')
  await editor.getByLabel(/^سبب الإجراء/).fill('اكتمال المسودة')
  await editor.getByRole('button', { name: 'حفظ المسودة', exact: true }).click()
  await expect(editor).toHaveCount(0)
  await first.getByRole('button', { name: 'إرسال للاعتماد', exact: true }).click()
  const incompleteRules = page.getByRole('dialog', { name: 'إرسال للاعتماد', exact: true })
  await incompleteRules.getByLabel(/^سبب الإجراء/).fill('اختبار قرارات ناقصة')
  await incompleteRules.getByRole('button', { name: 'إرسال للاعتماد', exact: true }).click()
  await expect(incompleteRules.getByRole('alert')).toContainText(
    'حدد اختيار المجموعة وتأكيد المقعد',
  )
  await page.keyboard.press('Escape')
  await first.getByRole('button', { name: 'تعديل المسودة', exact: true }).click()
  editor = page.getByRole('dialog', { name: 'تعديل مسودة السياسة', exact: true })
  await expect(editor.getByLabel('اختيار المجموعة', { exact: true })).toHaveValue('family_choice')
  await editor.getByLabel('تأكيد المقعد', { exact: true }).selectOption('after_payment')
  await editor.getByLabel('حساب المتعلم في الخدمة', { exact: true }).selectOption('learner_allowed')
  await editor.getByLabel(/^سبب الإجراء/).fill('استكمال قرارات التسجيل')
  await editor.getByRole('button', { name: 'حفظ المسودة', exact: true }).click()
  await expect(editor).toHaveCount(0)
  const takeAction = async (version: number, title: string) => {
    await page
      .getByRole('region', { name: `الإصدار ${version}`, exact: true })
      .getByRole('button', { name: title, exact: true })
      .click()
    const dialog = page.getByRole('dialog', { name: title, exact: true })
    await dialog.getByLabel(/^سبب الإجراء/).fill(`سبب ${title}`)
    await dialog.getByRole('button', { name: title, exact: true }).click()
    await expect(dialog).toHaveCount(0)
  }
  await takeAction(1, 'إرسال للاعتماد')
  await takeAction(1, 'إعادة للتعديل')
  await expect(first.getByText('معادة للتعديل', { exact: true })).toBeVisible()
  await takeAction(1, 'إرسال للاعتماد')
  await takeAction(1, 'اعتماد الإصدار')
  await expect(first.getByText('ساري الآن', { exact: true })).toBeVisible()
  await expect(first.getByRole('button', { name: 'تعديل المسودة' })).toHaveCount(0)
  const original = (await (await page.request.get(path, { headers })).json()) as ServicePolicyDetail
  await page.getByRole('button', { name: 'إصدار جديد', exact: true }).click()
  const newVersion = page.getByRole('dialog', { name: 'إصدار جديد', exact: true })
  await newVersion.getByLabel(/^سبب الإجراء/).fill('نسخة لاحقة')
  await newVersion.getByRole('button', { name: 'إصدار جديد', exact: true }).click()
  await expect(newVersion).toHaveCount(0)
  const second = page.getByRole('region', { name: 'الإصدار 2', exact: true })
  await second.getByRole('button', { name: 'تعديل المسودة', exact: true }).click()
  editor = page.getByRole('dialog', { name: 'تعديل مسودة السياسة', exact: true })
  await expect(editor.getByLabel('تاريخ السريان', { exact: true })).toHaveValue('')
  await expect(editor.getByLabel('اختيار المجموعة', { exact: true })).toHaveValue('family_choice')
  await expect(editor.getByLabel('حساب المتعلم في الخدمة', { exact: true })).toHaveValue(
    'learner_allowed',
  )
  await editor.getByLabel('حساب المتعلم في الخدمة', { exact: true }).selectOption('family_only')
  const localText = 'مسودة محلية محفوظة أثناء التعارض'
  await editor.getByLabel('محتوى السياسة', { exact: true }).fill(localText)
  await editor.getByLabel('تاريخ السريان', { exact: true }).fill(tomorrow)
  await editor.getByLabel(/^سبب الإجراء/).fill('حفظ المسودة المحلية')
  const concurrent = (await (
    await page.request.get(path, { headers })
  ).json()) as ServicePolicyDetail
  const latest = concurrent.versions[0]!
  const changed = await page.request.put(`${path}/versions/${latest.id}`, {
    headers,
    data: {
      content: 'تعديل متزامن على الخادم',
      ownerUserId: session.user.id,
      effectiveFrom: tomorrow,
      expectedRevision: latest.revision,
      reason: 'كاتب آخر',
    },
  })
  expect(changed.status()).toBe(200)
  await editor.getByRole('button', { name: 'حفظ المسودة', exact: true }).click()
  await expect(
    editor.getByRole('button', { name: 'تحميل أحدث حالة مع حفظ المسودة', exact: true }),
  ).toBeVisible()
  await expect(editor.getByLabel('محتوى السياسة', { exact: true })).toHaveValue(localText)
  await editor.getByRole('button', { name: 'تحميل أحدث حالة مع حفظ المسودة', exact: true }).click()
  await expect(editor.getByRole('alert')).toContainText('حُمّلت أحدث حالة')
  await expect(editor.getByRole('button', { name: 'حفظ المسودة', exact: true })).toBeEnabled()
  await expect(editor.getByLabel('حساب المتعلم في الخدمة', { exact: true })).toHaveValue(
    'family_only',
  )
  await expect(editor.getByLabel('محتوى السياسة', { exact: true })).toHaveValue(localText)
  await editor.getByRole('button', { name: 'حفظ المسودة', exact: true }).click()
  await expect(editor).toHaveCount(0)
  await takeAction(2, 'إرسال للاعتماد')
  await takeAction(2, 'اعتماد الإصدار')
  await expect(first.getByText('ساري الآن', { exact: true })).toBeVisible()
  const after = (await (await page.request.get(path, { headers })).json()) as ServicePolicyDetail
  expect(after.versions.find((version) => version.id === original.effectiveVersionId)).toEqual(
    original.versions[0],
  )
  expect(after.effectiveRegistrationRulesVersionId).toBe(original.effectiveVersionId)
  expect(after.versions[0]!.registrationRules?.learnerAccess).toBe('family_only')
  await page.setViewportSize({ width: 320, height: 740 })
  await page.evaluate(() => window.scrollTo(0, 0))
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
  await page.screenshot({ path: testInfo.outputPath('policy-320.png'), fullPage: true })
})

test('a teacher cannot render policy administration or request private drafts', async ({
  page,
}) => {
  await signIn(page, accounts.teacher, /\/app$/)
  let calls = 0
  page.on('request', (request) => {
    if (
      new URL(request.url()).pathname.startsWith('/api/services/') &&
      request.url().includes('/policies')
    )
      calls++
  })
  await page.goto('/app/services/00000000-0000-4000-8000-000000000001/policies')
  await expect(page.getByRole('alert').filter({ hasText: 'متاحة لمدير النظام فقط' })).toBeVisible()
  expect(calls).toBe(0)
})
