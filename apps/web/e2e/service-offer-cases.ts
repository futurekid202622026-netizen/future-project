import { expect, type Page, type TestInfo } from '@playwright/test'
import type { ServiceOfferDetail, ServiceRequestDetail } from '@fk/shared'
export async function exerciseCommercialOffer(
  page: Page,
  testInfo: TestInfo,
  p: {
    serviceId: string
    groupId: string
    policyId: string
    policyVersionId: string
    learnerId: string
    requestPath: string
    today: string
    tomorrow: string
    headers: Record<string, string>
  },
) {
  const base = `/api/services/${p.serviceId}/groups/${p.groupId}/offer`
  await page.goto(`/app/services/${p.serviceId}/groups/${p.groupId}/offer`)
  await page.getByRole('button', { name: 'إنشاء خطة المجموعة', exact: true }).click()
  let action = page.getByRole('dialog', { name: 'إنشاء خطة المجموعة', exact: true })
  await action.getByLabel(/^سبب الإجراء/).fill('تجهيز الخطة')
  await action.getByRole('button', { name: 'إنشاء خطة المجموعة', exact: true }).click()
  await expect(action).toHaveCount(0)
  const first = page.getByRole('region', { name: 'الإصدار 1', exact: true })
  await first.getByRole('button', { name: 'إرسال الخطة للاعتماد', exact: true }).click()
  action = page.getByRole('dialog', { name: 'إرسال الخطة للاعتماد', exact: true })
  await action.getByLabel(/^سبب الإجراء/).fill('فحص النواقص')
  await action.getByRole('button', { name: 'إرسال الخطة للاعتماد', exact: true }).click()
  await expect(action.getByRole('alert')).toContainText('أكمل السعر')
  await page.keyboard.press('Escape')
  await first.getByRole('button', { name: 'تعديل مسودة الخطة', exact: true }).click()
  let editor = page.getByRole('dialog', { name: 'تعديل مسودة الخطة', exact: true })
  await expect(editor.getByLabel('سعة المجموعة', { exact: true })).toHaveValue('')
  await editor.getByLabel('المستوى', { exact: true }).fill('المستوى المعتمد')
  for (const label of [
    'بداية تشغيل المجموعة',
    'نهاية تشغيل المجموعة',
    'تاريخ قياس السن',
    'تاريخ سريان الخطة',
  ])
    await editor.getByLabel(label, { exact: true }).fill(p.today)
  await editor.getByLabel('الحد الأدنى للسن بالشهور', { exact: true }).fill('0')
  await editor.getByLabel('نوع الحد الأعلى للسن', { exact: true }).selectOption('unbounded')
  await editor.getByLabel('سعة المجموعة', { exact: true }).fill('12')
  await editor
    .getByLabel('خيارات السداد المتاحة', { exact: true })
    .selectOption('full_or_installments')
  await editor.getByLabel('نمط الرسوم', { exact: true }).selectOption('fixed_total')
  await editor.getByLabel('عملة الاتفاق', { exact: true }).fill('EGP')
  await editor.getByLabel('المبلغ المقترح', { exact: true }).fill('100.00')
  await editor.getByLabel('طريقة سداد الاتفاق', { exact: true }).selectOption('installments')
  for (const [index, amount] of ['30.00', '70.00'].entries()) {
    await editor.getByRole('button', { name: 'إضافة دفعة', exact: true }).click()
    await editor.getByLabel(`قيمة الدفعة ${index + 1}`, { exact: true }).fill(amount)
    await editor.getByLabel(`موعد الدفعة ${index + 1}`, { exact: true }).fill(p.today)
  }
  await editor.getByLabel('سياسة تسجيل الخطة', { exact: true }).selectOption(p.policyId)
  await editor.getByLabel('نسخة سياسة الخطة', { exact: true }).selectOption(p.policyVersionId)
  await editor.getByLabel(/^سبب الإجراء/).fill('اعتماد السعر والشروط')
  // A real competing write; the browser must preserve all unsaved price fields.
  const before = (await (
    await page.request.get(base, { headers: p.headers })
  ).json()) as ServiceOfferDetail
  const v = before.versions[0]!
  const competing = await page.request.put(`${base}/versions/${v.id}`, {
    headers: p.headers,
    data: {
      expectedRevision: v.revision,
      definition: { ...v.definition, capacity: 10 },
      policyId: null,
      policyVersionId: null,
      effectiveFrom: null,
      reason: 'حفظ متزامن',
    },
  })
  expect(competing.status()).toBe(200)
  await editor.getByRole('button', { name: 'حفظ مسودة الخطة', exact: true }).click()
  await expect(editor.getByRole('alert')).toContainText('تغيرت نسخة الخطة')
  await editor.getByRole('button', { name: 'تحميل أحدث حالة مع حفظ المسودة', exact: true }).click()
  await expect(editor.getByLabel('سعة المجموعة', { exact: true })).toHaveValue('12')
  await expect(editor.getByLabel('المبلغ المقترح', { exact: true })).toHaveValue('100.00')
  await editor.getByRole('button', { name: 'حفظ مسودة الخطة', exact: true }).click()
  await expect(editor).toHaveCount(0)
  const doAction = async (name: string) => {
    await page.getByRole('button', { name, exact: true }).click()
    const dialog = page.getByRole('dialog', { name, exact: true })
    await dialog.getByLabel(/^سبب الإجراء/).fill('مراجعة معتمدة')
    await dialog.getByRole('button', { name, exact: true }).click()
    await expect(dialog).toHaveCount(0)
  }
  await doAction('إرسال الخطة للاعتماد')
  await doAction('اعتماد الخطة')
  await expect(first.getByRole('button', { name: 'تعديل مسودة الخطة', exact: true })).toHaveCount(0)
  await expect(first.getByText('سارية', { exact: true })).toBeVisible()
  await page.setViewportSize({ width: 320, height: 740 })
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 10000 })
  await page.screenshot({ path: testInfo.outputPath('service-offer-320.png'), fullPage: true })
  await page.goto(`/app/learners/${p.learnerId}/service-requests`)
  await page.getByRole('button', { name: 'عرض الطلب والاتفاق', exact: true }).click()
  await page.getByRole('button', { name: 'استكمال طلب الخدمة', exact: true }).click()
  editor = page.getByRole('dialog', { name: 'استكمال طلب الخدمة', exact: true })
  await editor.getByLabel('السداد من الخطة', { exact: true }).selectOption('full')
  await editor.getByRole('button', { name: 'استخدام خطة المجموعة المعتمدة', exact: true }).click()
  await expect(editor.getByLabel('المبلغ المقترح', { exact: true })).toBeDisabled()
  await expect(editor.getByLabel('المبلغ المقترح', { exact: true })).toHaveValue('100.00')
  await editor.getByLabel(/^سبب التغيير/).fill('ربط بالخطة المعتمدة')
  await editor.getByRole('button', { name: 'حفظ الطلب والاتفاق المقترح', exact: true }).click()
  await expect(editor).toHaveCount(0)
  const linked = (await (
    await page.request.get(p.requestPath, { headers: p.headers })
  ).json()) as ServiceRequestDetail
  expect(linked.current.offerSnapshot?.versionId).toBe(v.id)
  expect(linked.current.agreement.installments).toEqual([])
  expect(linked.offerEvaluation).toMatchObject({
    current: true,
    ageEligible: true,
    periodEligible: true,
    capacity: 12,
    capacityAllocated: false,
  })
  await expect(page.getByText(/مطابق لشروط السن/)).toBeVisible()
  await expect(page.getByText('المقعد: غير محجوز', { exact: true })).toBeVisible()
  await expect(
    page.getByText(
      'الحقول مكتملة ومرجع الخطة محفوظ؛ تأكيد التسجيل والمقعد والسداد ما زال مستقلًا.',
    ),
  ).toBeVisible()
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 10000 })
  await page.screenshot({
    path: testInfo.outputPath('service-offer-request-320.png'),
    fullPage: true,
  })
  await page.goto(`/app/services/${p.serviceId}/groups/${p.groupId}/offer`)
  await doAction('إصدار خطة جديد')
  await page
    .getByRole('region', { name: 'الإصدار 2', exact: true })
    .getByRole('button', { name: 'تعديل مسودة الخطة', exact: true })
    .click()
  editor = page.getByRole('dialog', { name: 'تعديل مسودة الخطة', exact: true })
  await expect(editor.getByLabel('تاريخ سريان الخطة', { exact: true })).toHaveValue('')
  await editor.getByLabel('تاريخ سريان الخطة', { exact: true }).fill(p.tomorrow)
  await editor.getByLabel('سعة المجموعة', { exact: true }).fill('6')
  await editor.getByLabel(/^سبب الإجراء/).fill('خطة مستقبلية')
  await editor.getByRole('button', { name: 'حفظ مسودة الخطة', exact: true }).click()
  await expect(editor).toHaveCount(0)
  await doAction('إرسال الخطة للاعتماد')
  await doAction('اعتماد الخطة')
  const current = (await (
    await page.request.get(`${base}?limit=1`, { headers: p.headers })
  ).json()) as ServiceOfferDetail
  expect(current.effectiveVersion?.id).toBe(v.id)
  expect(current.versions[0]!.versionNumber).toBe(2)
  const unchanged = (await (
    await page.request.get(p.requestPath, { headers: p.headers })
  ).json()) as ServiceRequestDetail
  expect(unchanged.current).toEqual(linked.current)
  expect(unchanged.states).toEqual({
    registration: 'draft',
    seat: 'unreserved',
    payment: 'not_issued',
  })
}
