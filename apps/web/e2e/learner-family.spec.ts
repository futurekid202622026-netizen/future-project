import { randomUUID } from 'node:crypto'
import { test, expect } from './fixtures'
import { accounts, enterPassword, totp, signIn } from './helpers'
import { CSRF_HEADER, CSRF_VALUE, type FamilyGuardian, type LearnerFamilyDetail } from '@fk/shared'

test('an administrator configures an external family link, recovers a concurrent draft and revokes it without nursery enrollment', async ({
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
  const branches = (await (await page.request.get('/api/branches', { headers })).json()) as {
    items: { id: string }[]
  }
  const branchId = branches.items[0]!.id
  const serviceResponse = await page.request.post('/api/services', {
    headers,
    data: { name: 'كورس حقوق الأسرة' },
  })
  expect(serviceResponse.status()).toBe(201)
  const service = (await serviceResponse.json()) as { id: string }
  const learnerResponse = await page.request.post('/api/learners', {
    headers: { ...headers, 'Idempotency-Key': randomUUID() },
    data: { name: 'متعلم تجربة الأسرة', dob: '2019-01-01', registrationBranchId: branchId },
  })
  expect(learnerResponse.status()).toBe(201)
  const learner = (await learnerResponse.json()) as { id: string }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/app/learners/${learner.id}`)
  await page.getByRole('link', { name: 'إدارة روابط الأسرة', exact: true }).click()
  await page.getByRole('button', { name: 'إضافة بيانات ولي أمر', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'إضافة بيانات ولي أمر', exact: true })
  const name = 'والدة متعلم تجربة الأسرة'
  await dialog.getByLabel(/^الاسم/).fill(name)
  await dialog.getByLabel(/^الهاتف/).fill('01011223344')
  await dialog.getByLabel(/^سبب إضافة البيانات/).fill('تسجيل بيانات بعد المراجعة')
  const creating = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/family/guardians' && r.request().method() === 'POST',
  )
  await dialog.getByRole('button', { name: 'إضافة بيانات الاتصال', exact: true }).click()
  const guardian = (await (await creating).json()) as FamilyGuardian
  expect(guardian.hasAccount).toBe(false)
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('heading', { name: `حقوق ${name}`, exact: true })).toBeVisible()
  const base = `/api/learners/${learner.id}/family/${guardian.id}`
  const initial = (await (await page.request.get(base, { headers })).json()) as LearnerFamilyDetail
  expect(initial.current).toBeNull()
  await page.getByLabel(/^صلة القرابة/).selectOption('mother')
  await page.getByLabel(/^بداية السريان/).fill(initial.today)
  await page.getByRole('button', { name: 'إضافة نطاق خدمة', exact: true }).click()
  await page.getByLabel(/^الخدمة 1/).selectOption(service.id)
  await page.getByLabel(/^الفرع 1/).selectOption(branchId)
  await expect(page.getByLabel('التعليم والتقارير المنشورة', { exact: true })).not.toBeChecked()
  await page.getByLabel('التعليم والتقارير المنشورة', { exact: true }).check()
  await page.getByLabel(/^سبب التغيير والتحقق من العلاقة/).fill('إثبات الرابطة وإعداد نطاق الكورس')
  await page.getByRole('button', { name: 'حفظ حقوق الخدمات', exact: true }).click()
  await expect(page.getByRole('heading', { name: `حقوق ${name}`, exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: `إدارة حقوق ${name}`, exact: true }).click()
  await page.getByLabel('الحضور', { exact: true }).check()
  await page.getByLabel(/^سبب التغيير والتحقق من العلاقة/).fill('مسودة محلية لا تضيع عند التعارض')
  const before = (await (await page.request.get(base, { headers })).json()) as LearnerFamilyDetail
  const v = before.current!
  const remote = await page.request.put(base, {
    headers,
    data: {
      expectedRevision: before.revision,
      relation: v.relation,
      active: v.active,
      validFrom: v.validFrom,
      validUntil: v.validUntil,
      reason: 'محرر آخر',
      scopes: v.scopes.map((s) => ({ ...s, education: false })),
    },
  })
  expect(remote.status()).toBe(200)
  await page.getByRole('button', { name: 'حفظ حقوق الخدمات', exact: true }).click()
  await page.getByRole('button', { name: 'تحميل أحدث مراجعة مع حفظ المسودة', exact: true }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'حُمّلت أحدث مراجعة' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'حفظ حقوق الخدمات', exact: true })).toBeEnabled()
  await expect(page.getByLabel('الحضور', { exact: true })).toBeChecked()
  await expect(page.getByLabel('التعليم والتقارير المنشورة', { exact: true })).toBeChecked()
  await page.getByRole('button', { name: 'حفظ حقوق الخدمات', exact: true }).click()
  await expect(page.getByRole('heading', { name: `حقوق ${name}`, exact: true })).toHaveCount(0)
  const after = (await (await page.request.get(base, { headers })).json()) as LearnerFamilyDetail
  expect(after.revision).toBe('3')
  expect(after.current!.scopes[0]).toMatchObject({ education: true, attendance: true })
  expect(after.history.find((v) => v.revision === '1')!.scopes[0]!.education).toBe(true)
  await page.getByRole('button', { name: `إدارة حقوق ${name}`, exact: true }).click()
  await page.getByRole('button', { name: 'إزالة النطاق 1', exact: true }).click()
  await page.getByLabel('تفعيل الرابطة', { exact: true }).uncheck()
  await page.getByLabel(/^سبب التغيير والتحقق من العلاقة/).fill('سحب الرابطة مع حفظ تاريخها')
  await page.getByRole('button', { name: 'حفظ حقوق الخدمات', exact: true }).click()
  await expect(page.getByRole('heading', { name: `حقوق ${name}`, exact: true })).toHaveCount(0)
  const revoked = (await (await page.request.get(base, { headers })).json()) as LearnerFamilyDetail
  expect(revoked).toMatchObject({
    revision: '4',
    linkInEffect: false,
    current: { active: false, scopes: [] },
  })
  const identity = (await (
    await page.request.get(`/api/learners/${learner.id}`, { headers })
  ).json()) as { nurseryEnrollment: unknown }
  expect(identity.nurseryEnrollment).toBeNull()
  await page.setViewportSize({ width: 320, height: 740 })
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
  await page.screenshot({ path: testInfo.outputPath('family-320.png'), fullPage: true })
})
test('a teacher cannot request the independent family directory or learner links', async ({
  page,
}) => {
  await signIn(page, accounts.teacher, /\/app$/)
  const calls: string[] = []
  page.on('request', (r) => {
    if (
      new URL(r.url()).pathname.startsWith('/api/family/') ||
      /\/api\/learners\/.+\/family/.test(new URL(r.url()).pathname)
    )
      calls.push(r.url())
  })
  await page.goto('/app/learners/00000000-0000-4000-8000-000000000001/family')
  await expect(
    page.getByRole('alert').filter({ hasText: 'إدارة روابط الأسرة متاحة لمدير النظام فقط' }),
  ).toBeVisible()
  expect(calls).toEqual([])
})
