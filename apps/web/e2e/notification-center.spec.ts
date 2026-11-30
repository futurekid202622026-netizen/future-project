import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { CSRF_HEADER, CSRF_VALUE } from '@fk/shared'
import { createDatabase, requireTestTargets, withTenant } from '../../../packages/db/src'
import { createFsStorage, processFileScan, systemContext } from '../../../packages/files/src'
import { createLogger } from '../../../packages/node/src/logger'
import { dispatchInAppNotifications } from '../../worker/src/in-app-notifications'
import { test, expect, type Page } from './fixtures'
import { accounts, enterPassword, signIn, totp } from './helpers'
import { weeklyTimetableCases } from './weekly-timetable-cases'
import { evaluationReportCases } from './evaluation-report-cases'
import { attendanceNotificationCases } from './attendance-notification-cases'

async function administrator(page: Page) {
  await enterPassword(page, accounts.admin)
  await expect(page.getByRole('heading', { name: 'تفعيل التحقق بخطوتين' })).toBeVisible()
  const secret = (await page.locator('details code').textContent())!.trim()
  await page.getByLabel('الرمز من التطبيق').fill(totp(secret))
  const done = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/auth/mfa/setup/confirm' && r.ok(),
  )
  await page.getByRole('button', { name: 'تفعيل', exact: true }).click()
  const session = (await (await done).json()) as { accessToken: string }
  await page.getByLabel('حفظت الرموز في مكان آمن').check()
  await page.getByRole('button', { name: 'متابعة', exact: true }).click()
  await expect(page).toHaveURL(/\/app$/)
  return { Authorization: `Bearer ${session.accessToken}`, [CSRF_HEADER]: CSRF_VALUE }
}
const noOverflow = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)

const homeworkImage = {
  name: 'exercise.png',
  mimeType: 'image/png',
  buffer: Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAGCAYAAADkOT91AAAAJUlEQVR4AWP8UODwnwEJMDGgASYGNMCitvk/AzJgYkADTAxoAABhjASFIbCdQgAAAABJRU5ErkJggg==',
    'base64',
  ),
}

async function checkScheduleSettings(page: Page) {
  const previousViewport = page.viewportSize()
  await page.setViewportSize({ width: 320, height: 900 })
  await page.goto('/app/notifications')
  const openSettings = () => page.getByText('مواعيد التذكير — مدير النظام', { exact: true }).click()
  await openSettings()
  await expect(page.getByLabel('تفعيل تذكيرات السداد')).not.toBeChecked()
  await expect(page.getByLabel('تفعيل تذكير قرب موعد الواجب')).not.toBeChecked()
  await page.getByLabel('تفعيل تذكيرات السداد').check()
  await page.getByLabel('قبل الاستحقاق بعدد أيام').fill('2')
  const lessonToggle = page.getByLabel('تفعيل تذكير الحصة')
  const meetingToggle = page.getByLabel('تفعيل تذكير الاجتماع')
  const lessonHours = page.getByLabel('عدد الساعات قبل الحصة')
  const meetingHours = page.getByLabel('عدد الساعات قبل الاجتماع')
  await expect(lessonHours).toBeDisabled()
  await expect(meetingHours).toBeDisabled()
  await lessonToggle.check()
  await meetingToggle.check()
  await lessonHours.fill('2')
  await meetingHours.fill('4')
  await page.getByRole('button', { name: 'حفظ المواعيد', exact: true }).click()
  await expect(page.getByText('تم حفظ إعدادات التذكير')).toBeVisible()
  await page.reload()
  await openSettings()
  await expect(lessonToggle).toBeChecked()
  await expect(meetingToggle).toBeChecked()
  await expect(lessonHours).toHaveValue('2')
  await expect(meetingHours).toHaveValue('4')
  await noOverflow(page)
  if (previousViewport) await page.setViewportSize(previousViewport)
}

test('real requests, published homework and explicitly consented invoice alerts reach only their current recipients', async ({
  page,
  browser,
  isMobile,
}, info) => {
  test.setTimeout(480000)
  const environment = {
    ...parseEnv(readFileSync(new URL('../../api/.env.local', import.meta.url), 'utf8')),
    ...process.env,
  }
  const target = requireTestTargets(environment, 'e2e')
  const db = createDatabase({
    connectionString: target.database,
    max: 2,
    applicationName: 'notification-e2e-dispatch',
  })
  // Invoke the real dispatcher against only the disposable E2E organization.
  // The worker lifecycle/timer has its own integration test; this is not a mock.
  const distribute = () => dispatchInAppNotifications({ db, orgIds: [accounts.organizationId] })
  const scanHomeworkFiles = async (purpose: 'lms_lesson' | 'homework_answer') => {
    const orgId = accounts.organizationId
    const pending = await withTenant(db, systemContext(orgId), (tx) =>
      tx.query<{ id: string }>(
        "SELECT id FROM files WHERE purpose=$1 AND scan_status='pending' AND deleted_at IS NULL",
        [purpose],
      ),
    )
    expect(pending.rows).toHaveLength(1)
    const storage = createFsStorage(
      fileURLToPath(new URL('../../api/.data/e2e-files/', import.meta.url)),
    )
    expect(
      await processFileScan(
        { db, storage, logger: createLogger('silent', 'homework-e2e') },
        { orgId, fileId: pending.rows[0]!.id },
      ),
    ).toBe('clean')
  }
  const parentContext = await browser.newContext({
    viewport: { width: 320, height: 900 },
    isMobile,
    hasTouch: isMobile,
    locale: 'ar-EG',
    timezoneId: 'Africa/Cairo',
  })
  const parent = await parentContext.newPage()
  const homeworkViewport = isMobile ? { width: 320, height: 900 } : { width: 1366, height: 900 }
  const teacherContext = await browser.newContext({
    viewport: homeworkViewport,
    isMobile,
    hasTouch: isMobile,
    locale: 'ar-EG',
    timezoneId: 'Africa/Cairo',
  })
  const teacher = await teacherContext.newPage()
  page.setDefaultTimeout(20000)
  parent.setDefaultTimeout(20000)
  try {
    const headers = await administrator(page)
    await distribute()
    const baselineInbox = (await (
      await page.request.get('/api/notifications', { headers })
    ).json()) as { unreadCount: number }
    const login = parent.waitForResponse(
      (r) => new URL(r.url()).pathname === '/api/auth/login' && r.ok(),
    )
    await signIn(parent, accounts.parent, /\/portal$/)
    const parentSession = (await (await login).json()) as { accessToken: string }
    const parentHeaders = {
      Authorization: `Bearer ${parentSession.accessToken}`,
      [CSRF_HEADER]: CSRF_VALUE,
    }
    const childrenResponse = await parent.request.get('/api/portal/children', {
      headers: parentHeaders,
    })
    expect(childrenResponse.ok()).toBe(true)
    const children = (await childrenResponse.json()) as { items: { id: string }[] }
    const childId = children.items[0]!.id
    const profileResponse = await page.request.get(`/api/students/${childId}`, { headers })
    expect(profileResponse.ok()).toBe(true)
    const child = (await profileResponse.json()) as {
      branchId: string
      classId: string
      guardians: { id: string; phone: string; name: string }[]
    }
    const guardian = child.guardians.find((g) => g.phone.endsWith(accounts.parent.slice(1)))!
    expect(guardian).toBeDefined()
    await page.goto('/app/notifications')
    await expect(page.getByRole('heading', { name: 'مركز الإشعارات' })).toBeVisible()
    await page.goto('/app/enquiries')
    await page.getByLabel('الحالة', { exact: true }).selectOption('closed')
    const request = await page.request.post('/api/public/enquiries', {
      headers: { [CSRF_HEADER]: CSRF_VALUE },
      data: {
        kind: 'contact',
        name: 'Browser request',
        phone: '01012223344',
        message: 'Browser enquiry details',
        consent: true,
      },
    })
    expect(request.status()).toBe(202)
    await distribute()
    await expect(
      page.getByRole('button', { name: `الإشعارات، ${baselineInbox.unreadCount + 1} غير مقروءة` }),
    ).toBeVisible({
      timeout: 12000,
    })
    await page.setViewportSize({ width: 320, height: 900 })
    await page.getByRole('button', { name: /الإشعارات/ }).click()
    const dialog = page.getByRole('dialog', { name: 'الإشعارات' })
    await expect(dialog.getByText('طلب تواصل جديد')).toBeVisible()
    await expect(dialog.getByText('Browser enquiry details')).toHaveCount(0)
    await noOverflow(page)
    await page.screenshot({ path: info.outputPath('notification-bell-320.png'), fullPage: true })
    await dialog.getByRole('button', { name: 'فتح الطلب' }).click()
    await expect(page).toHaveURL(/\/app\/enquiries\?requestId=/)
    await expect(page.getByText('Browser enquiry details')).toBeVisible()
    await page.getByRole('button', { name: 'عرض كل الطلبات', exact: true }).click()
    await expect(page).toHaveURL(/\/app\/enquiries$/)
    const subjects = await page.request.get(`/api/lms/classes/${child.classId}/subjects`, {
      headers,
    })
    expect(subjects.ok()).toBe(true)
    let subjectId = ((await subjects.json()) as { items: { id: string }[] }).items[0]?.id
    if (!subjectId) {
      const sub = await page.request.post(`/api/lms/classes/${child.classId}/subjects`, {
        headers,
        data: { name: 'Browser notification subject' },
      })
      expect(sub.status()).toBe(201)
      subjectId = ((await sub.json()) as { id: string }).id
    }
    const teacherId = await withTenant(
      db,
      systemContext(accounts.organizationId),
      async (tx) =>
        (await tx.query<{ id: string }>('SELECT id FROM users WHERE email=$1', [accounts.teacher]))
          .rows[0]!.id,
    )
    expect(
      (
        await page.request.put(`/api/users/${teacherId}/permissions`, {
          headers,
          data: { permissions: { lms: true, 'lms.read': true, 'lms.write': true } },
        })
      ).status(),
    ).toBe(200)
    await signIn(teacher, accounts.teacher, /\/app$/)
    await teacher.goto('/app/lms')
    const classSelect = teacher.getByLabel('الفصل', { exact: true })
    await expect(classSelect).toHaveValue(child.classId)
    await expect(classSelect.locator('option')).toHaveCount(1)
    await parent.setViewportSize(homeworkViewport)
    await teacher.getByRole('button', { name: 'واجب جديد', exact: true }).click()
    const editor = teacher.getByRole('dialog', { name: 'واجب جديد', exact: true })
    await expect(editor.getByLabel('رابط الفيديو')).toHaveCount(0)
    await editor.getByLabel('عنوان الواجب').fill('واجب جديد من تجربة الإشعارات')
    await editor.getByLabel('المطلوب من الطفل').fill('تدريب منزلي مسودة')
    const deadline = await teacher.evaluate(() => {
      const future = new Date(Date.now() + 2 * 86400_000)
      future.setHours(0, 25, 0, 0)
      const local = new Date(future.getTime() - future.getTimezoneOffset() * 60_000)
      return { input: local.toISOString().slice(0, 16), stored: future.toISOString() }
    })
    await editor.getByLabel('موعد تسليم الواجب').fill(deadline.input)
    await editor.locator('input[type="file"]').setInputFiles(homeworkImage)
    await expect(editor.getByText('تم إرفاق ملف', { exact: true })).toBeVisible()
    await scanHomeworkFiles('lms_lesson')
    await noOverflow(teacher)
    await editor.screenshot({ path: info.outputPath('homework-composer.png') })
    const creating = teacher.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === `/api/lms/subjects/${subjectId}/lessons`,
    )
    await editor.getByRole('button', { name: 'حفظ مسودة', exact: true }).click()
    const draftResponse = await creating
    expect(draftResponse.status()).toBe(201)
    const draft = (await draftResponse.json()) as {
      id: string
      homeworkDueAt: string
      published: boolean
      pdfFileId: string
    }
    const lessonId = draft.id
    expect(draft.published).toBe(false)
    expect(draft.pdfFileId).toBeTruthy()
    expect(new Date(draft.homeworkDueAt).toISOString()).toBe(deadline.stored)
    await parent.goto('/portal/notifications')
    await distribute()
    await expect(parent.getByText('واجب جديد من تجربة الإشعارات')).toHaveCount(0)
    const homeworkRow = teacher
      .getByRole('listitem')
      .filter({ hasText: 'واجب جديد من تجربة الإشعارات' })
    await homeworkRow.getByRole('button', { name: 'تعديل الواجب', exact: true }).click()
    const edit = teacher.getByRole('dialog', { name: 'تعديل الواجب', exact: true })
    await expect(edit.getByLabel('موعد تسليم الواجب')).toHaveValue(deadline.input)
    await expect(edit.getByText('تم إرفاق ملف', { exact: true })).toBeVisible()
    await edit.getByLabel('المطلوب من الطفل').fill('تدريب منزلي واضح للطفل')
    const publishing = teacher.waitForResponse(
      (response) =>
        response.request().method() === 'PATCH' &&
        new URL(response.url()).pathname === `/api/lms/lessons/${lessonId}`,
    )
    await edit.getByRole('button', { name: 'نشر للأهل', exact: true }).click()
    const published = await publishing
    expect(published.status()).toBe(200)
    expect(published.request().postDataJSON()).not.toHaveProperty('homeworkDueAt')
    const saved = (await published.json()) as { published: boolean; homeworkDueAt: string }
    expect(saved.published).toBe(true)
    expect(new Date(saved.homeworkDueAt).toISOString()).toBe(deadline.stored)
    await distribute()
    await expect(parent.getByText('واجب جديد من تجربة الإشعارات')).toBeVisible({ timeout: 12000 })
    await noOverflow(parent)
    await parent.screenshot({
      path: info.outputPath('notification-homework.png'),
      fullPage: true,
    })
    await parent
      .locator('li')
      .filter({ has: parent.getByText('واجب جديد من تجربة الإشعارات', { exact: true }) })
      .getByRole('button', { name: 'عرض الواجب', exact: true })
      .click()
    await expect(parent).toHaveURL(
      `http://localhost:3300/portal/children/${childId}?tab=lessons&lesson=${lessonId}`,
    )
    await expect(parent.getByRole('dialog').getByText('تدريب منزلي واضح للطفل')).toBeVisible()
    const worksheet = parent.waitForEvent('download', { timeout: 15000 })
    await parent.getByRole('button', { name: 'فتح مرفق الواجب' }).click()
    expect((await worksheet).suggestedFilename()).toMatch(/\.png$/)
    await parent.bringToFront()
    await expect(parent.getByRole('button', { name: 'تسليم الإجابة', exact: true })).toHaveCount(0)
    const rightsPath = `/api/students/${childId}/guardians/${guardian.id}/nursery-rights`
    const rightsResponse = await page.request.get(rightsPath, { headers })
    expect(rightsResponse.ok()).toBe(true)
    const rights = await rightsResponse.json()
    expect(
      (
        await page.request.put(rightsPath, {
          headers,
          data: {
            expectedRevision: rights.revision,
            validFrom: rights.today,
            validUntil: null,
            rights: { ...rights.effectiveRights, education: true, submitWork: true },
            reason: 'تجربة حق تسليم الواجب',
          },
        })
      ).status(),
    ).toBe(200)
    await parent.getByLabel('اكتب الإجابة').fill('إجابة الطفل التجريبية')
    await parent.getByLabel('رفع مرفق الإجابة').setInputFiles(homeworkImage)
    await expect(parent.getByText(homeworkImage.name, { exact: true })).toBeVisible()
    await parent.getByRole('button', { name: 'تسليم الإجابة', exact: true }).click()
    await expect(parent.getByText('بانتظار المراجعة', { exact: true })).toBeVisible()
    await expect(parent.getByText('جاري فحص المرفق', { exact: true })).toBeVisible()
    await scanHomeworkFiles('homework_answer')
    await distribute()
    await teacher.goto('/app/notifications')
    const submittedNotice = teacher.locator('li').filter({
      has: teacher.getByText('تسليم واجب', { exact: true }),
    })
    await expect(submittedNotice).toHaveCount(1)
    await submittedNotice.getByRole('button', { name: 'عرض الإجابة', exact: true }).click()
    await expect(teacher).toHaveURL(`http://localhost:3300/app/lms/homework/${lessonId}/${childId}`)
    await expect(teacher.getByText('إجابة الطفل التجريبية', { exact: true })).toBeVisible()
    await noOverflow(teacher)
    await teacher.goto('/app/lms')
    await expect(classSelect).toHaveValue(child.classId)
    await homeworkRow.getByRole('button', { name: 'متابعة الواجب', exact: true }).click()
    const submissions = teacher.getByRole('dialog', { name: 'متابعة الواجب', exact: true })
    await expect(submissions.getByText(/^سلّم 1 من/)).toBeVisible()
    await submissions.screenshot({ path: info.outputPath('homework-roster.png') })
    const deliveryFilter = submissions.getByLabel('حالة التسليم')
    await deliveryFilter.selectOption('not_submitted')
    await expect(submissions.getByRole('button', { name: /^عرض إجابة/ })).toHaveCount(0)
    await deliveryFilter.selectOption('submitted')
    await submissions.getByRole('button', { name: /^عرض إجابة/ }).click()
    await expect(submissions.getByText('إجابة الطفل التجريبية')).toBeVisible()
    const download = teacher.waitForEvent('download')
    await submissions.getByRole('button', { name: 'تنزيل مرفق الإجابة' }).click()
    expect((await download).suggestedFilename()).toBe('homework-answer.png')
    await submissions.getByLabel('ملاحظات للطفل وولي الأمر').fill('أضف مثالًا جديدًا')
    await submissions.getByRole('button', { name: 'إرجاع للتعديل', exact: true }).click()
    await expect(submissions.getByText('مطلوب تعديل', { exact: true })).toBeVisible()
    await distribute()
    await parent.goto('/portal/notifications')
    const returnedNotice = parent.locator('li').filter({
      has: parent.getByText('مطلوب تعديل الواجب', { exact: true }),
    })
    await expect(returnedNotice).toHaveCount(1)
    await returnedNotice.getByRole('button', { name: 'عرض الواجب', exact: true }).click()
    await expect(parent.getByText('أضف مثالًا جديدًا', { exact: true })).toBeVisible()
    await noOverflow(parent)
    await parent.getByLabel('اكتب الإجابة').fill('إجابة الطفل بعد إضافة المثال')
    await parent
      .getByLabel('رفع مرفق الإجابة')
      .setInputFiles({ ...homeworkImage, name: 'correction.png' })
    await parent.getByRole('button', { name: 'إعادة التسليم', exact: true }).click()
    await expect(parent.getByText('جاري فحص المرفق', { exact: true })).toBeVisible()
    await scanHomeworkFiles('homework_answer')
    await distribute()
    await teacher.bringToFront()
    await expect(
      submissions.getByText('إجابة الطفل بعد إضافة المثال', { exact: true }),
    ).toBeVisible()
    await expect(
      submissions.getByRole('button', { name: 'تنزيل مرفق الإجابة', exact: true }),
    ).toBeVisible()
    await submissions.getByLabel('ملاحظات للطفل وولي الأمر').fill('المثال واضح، أحسنت')
    await submissions.getByRole('button', { name: 'حفظ المراجعة', exact: true }).click()
    await expect(submissions.getByText('تمت المراجعة', { exact: true })).toBeVisible()
    await parent.bringToFront()
    await expect(parent.getByText('المثال واضح، أحسنت', { exact: true })).toBeVisible({
      timeout: 15000,
    })
    await noOverflow(parent)
    await parent.screenshot({ path: info.outputPath('homework-reviewed.png'), fullPage: true })
    await distribute()
    await parent.goto('/portal/notifications')
    const reviewedNotice = parent.locator('li').filter({
      has: parent.getByText('تمت مراجعة الواجب', { exact: true }),
    })
    await reviewedNotice.getByRole('button', { name: 'عرض الواجب', exact: true }).click()
    await expect(parent.getByText('المثال واضح، أحسنت', { exact: true })).toBeVisible()
    await submissions.getByRole('button', { name: 'إغلاق', exact: true }).click()
    await parent.setViewportSize({ width: 320, height: 900 })
    await page.goto(`/app/students/${childId}`)
    await page.getByRole('tab', { name: 'أولياء الأمور' }).click()
    await page.getByLabel('ولي الأمر المسؤول', { exact: true }).selectOption(guardian.id)
    await page.getByRole('button', { name: 'حفظ المسؤول' }).click()
    await expect(page.getByText('تم حفظ مسؤول تنبيهات السداد')).toBeVisible()
    await noOverflow(page)
    await page.screenshot({
      path: info.outputPath('notification-billing-contact-320.png'),
      fullPage: true,
    })
    const due = new Date(Date.now() + 604800000).toISOString().slice(0, 10)
    const issued = await page.request.post('/api/finance/invoices', {
      headers,
      data: { studentId: childId, feeType: 'tuition', amountMinor: 175000, dueOn: due },
    })
    expect(issued.status()).toBe(201)
    const invoiceId = ((await issued.json()) as { id: string }).id
    await distribute()
    await parent.goto('/portal/notifications')
    await parent.getByLabel('النوع', { exact: true }).selectOption('billing')
    await expect(parent.getByText(/المتبقي للسداد:/)).toBeVisible()
    await noOverflow(parent)
    await parent.screenshot({
      path: info.outputPath('notification-billing-320.png'),
      fullPage: true,
    })
    const parentFinance = await parent.request.get('/api/finance/invoices', {
      headers: parentHeaders,
    })
    expect(parentFinance.status()).toBe(403)
    const credit = await page.request.post(`/api/finance/invoices/${invoiceId}/credit-notes`, {
      headers,
      data: { amountMinor: 175000, reason: 'Browser test correction' },
    })
    expect(credit.status()).toBe(201)
    await expect(parent.getByText('لا توجد إشعارات متاحة.')).toBeVisible({ timeout: 12000 })
    expect(
      (
        await page.request.patch(`/api/lms/lessons/${lessonId}`, {
          headers,
          data: { published: false },
        })
      ).ok(),
    ).toBe(true)
    await parent.getByLabel('النوع', { exact: true }).selectOption('')
    await expect(parent.getByText('واجب جديد من تجربة الإشعارات')).toHaveCount(0, {
      timeout: 12000,
    })
    const collection = await page.request.post('/api/finance/payments', {
      headers: { ...headers, 'Idempotency-Key': 'browser-notification-payment' },
      data: {
        studentId: childId,
        incomeType: 'tuition',
        method: 'cash',
        amountMinor: 10000,
        autoAllocate: false,
        note: 'PRIVATE-CASHIER-NOTE',
        reference: 'PRIVATE-REFERENCE',
      },
    })
    expect(collection.status()).toBe(201)
    const paymentId = ((await collection.json()) as { id: string }).id
    await distribute()
    await expect(parent.getByText('تم تسجيل دفعة سداد', { exact: true })).toBeVisible({
      timeout: 12000,
    })
    await parent.getByRole('button', { name: 'عرض إيصال السداد', exact: true }).click()
    await expect(parent).toHaveURL(/\/portal\/notifications\/receipts\//)
    const paper = parent.locator('[data-parent-receipt]')
    await expect(paper.getByText('صافي الدفعة الحالي', { exact: true })).toBeVisible()
    await expect(paper).toContainText(paymentId)
    await expect(paper).not.toContainText('PRIVATE')
    await noOverflow(parent)
    await parent.screenshot({ path: info.outputPath('payment-receipt-320.png'), fullPage: true })
    await parent.evaluate(() => {
      window.print = () => {
        document.body.dataset.printed = 'yes'
      }
    })
    await parent.getByRole('button', { name: 'طباعة أو حفظ PDF' }).click()
    await expect(parent.locator('body')).toHaveAttribute('data-printed', 'yes')
    await parent.emulateMedia({ media: 'print' })
    await expect(parent.getByRole('banner')).toBeHidden()
    await expect(paper).toBeVisible()
    await parent.pdf({
      path: info.outputPath('guardian-payment-receipt.pdf'),
      format: 'A4',
      printBackground: true,
    })
    await parent.emulateMedia({ media: 'screen' })
    const corrected = await page.request.post(`/api/finance/payments/${paymentId}/reverse`, {
      headers,
      data: { amountMinor: 10000, reason: 'Private reversal reason' },
    })
    expect(corrected.status()).toBe(201)
    await distribute()
    await expect(paper.getByRole('status')).toContainText('تم عكس الدفعة بالكامل', {
      timeout: 12000,
    })
    await parent.screenshot({ path: info.outputPath('payment-reversed-320.png'), fullPage: true })
    await parent.getByRole('link', { name: 'العودة للإشعارات' }).click()
    await expect(parent.getByText('تم تصحيح دفعة سداد', { exact: true })).toBeVisible()
    await parent
      .locator('li')
      .filter({ has: parent.getByText('تم تصحيح دفعة سداد', { exact: true }) })
      .getByRole('button', { name: 'عرض إيصال السداد' })
      .click()
    await expect(parent.locator('[data-parent-receipt]').getByRole('status')).toBeVisible()
    const revoke = await page.request.put(`/api/notifications/billing-contacts/${childId}`, {
      headers,
      data: { guardianId: null, expectedRevision: '1' },
    })
    expect(revoke.ok()).toBe(true)
    await expect(parent.locator('[data-parent-receipt]')).toHaveCount(0, { timeout: 12000 })
    await expect(parent.getByRole('button', { name: 'طباعة أو حفظ PDF' })).toBeDisabled()
    const meeting = await page.request.post('/api/meetings', {
      headers,
      data: {
        branchId: (await (await page.request.get(`/api/students/${childId}`, { headers })).json())
          .branchId,
        title: 'اجتماع تجربة الإشعارات',
        audience: 'both',
        startsAt: new Date(Date.now() + 172800000).toISOString(),
        meetingUrl: 'https://example.test/first-room',
        notes: 'تعليمات الاجتماع المسموح بها',
      },
    })
    expect(meeting.status()).toBe(201)
    const meetingId = ((await meeting.json()) as { id: string }).id
    await distribute()
    await parent.goto('/portal/notifications')
    await parent.getByLabel('النوع', { exact: true }).selectOption('meetings')
    await parent
      .locator('li')
      .filter({ has: parent.getByText('اجتماع تجربة الإشعارات', { exact: true }) })
      .getByRole('button', { name: 'تفاصيل الاجتماع', exact: true })
      .click()
    const details = parent.locator('[data-notification-meeting]')
    await expect(details.getByRole('link', { name: 'الانضمام للاجتماع' })).toHaveAttribute(
      'href',
      'https://example.test/first-room',
    )
    await noOverflow(parent)
    await parent.screenshot({ path: info.outputPath('meeting-scheduled-320.png'), fullPage: true })
    const adminMeetingFeed = await page.request.get('/api/notifications?kind=meetings', { headers })
    const adminMeetingItem = (
      (await adminMeetingFeed.json()) as { items: { id: string; entityId: string }[] }
    ).items.find((n) => n.entityId === meetingId)!
    await page.goto(`/app/notifications/meetings/${adminMeetingItem.id}`)
    await expect(
      page
        .locator('[data-notification-meeting]')
        .getByText('اجتماع تجربة الإشعارات', { exact: true }),
    ).toBeVisible()
    expect(
      (
        await page.request.patch(`/api/meetings/${meetingId}`, {
          headers,
          data: {
            startsAt: new Date(Date.now() + 259200000).toISOString(),
            meetingUrl: 'https://example.test/changed-room',
          },
        })
      ).ok(),
    ).toBe(true)
    await distribute()
    await expect(details).toHaveCount(0, { timeout: 12000 })
    await expect(parent.getByRole('link', { name: 'الانضمام للاجتماع' })).toHaveCount(0)
    await parent.getByRole('link', { name: 'العودة للإشعارات' }).click()
    await parent.getByLabel('النوع', { exact: true }).selectOption('meetings')
    await parent
      .locator('li')
      .filter({ has: parent.getByText('اجتماع تجربة الإشعارات', { exact: true }) })
      .getByRole('button', { name: 'تفاصيل الاجتماع' })
      .click()
    await expect(details.getByRole('link', { name: 'الانضمام للاجتماع' })).toHaveAttribute(
      'href',
      'https://example.test/changed-room',
    )
    expect((await page.request.delete(`/api/meetings/${meetingId}`, { headers })).status()).toBe(
      204,
    )
    await distribute()
    await expect(details).toHaveCount(0, { timeout: 12000 })
    await parent.getByRole('link', { name: 'العودة للإشعارات' }).click()
    await parent.getByLabel('النوع', { exact: true }).selectOption('meetings')
    await expect(parent.getByText('إلغاء اجتماع', { exact: true })).toBeVisible()
    await parent
      .locator('li')
      .filter({ has: parent.getByText('اجتماع تجربة الإشعارات', { exact: true }) })
      .getByRole('button', { name: 'تفاصيل الاجتماع' })
      .click()
    await expect(details.getByRole('status')).toContainText('تم إلغاء هذا الاجتماع')
    await expect(details.getByRole('link', { name: 'الانضمام للاجتماع' })).toHaveCount(0)
    await expect(details).not.toContainText('تعليمات الاجتماع المسموح بها')
    await noOverflow(parent)
    await parent.screenshot({ path: info.outputPath('meeting-cancelled-320.png'), fullPage: true })
    expect(
      (
        await parent.request.put('/api/notifications/preferences', {
          headers: parentHeaders,
          data: { siteRequests: true, homework: true, billing: true, meetings: false },
        })
      ).ok(),
    ).toBe(true)
    await expect(details).toHaveCount(0, { timeout: 12000 })
    // Real draft/review/publish UI and own-inbox reader, with no HTTP fixtures.
    await page.goto('/app/announcements')
    await page.getByRole('button', { name: 'إعلان جديد', exact: true }).click()
    await page
      .getByRole('textbox', { name: 'عنوان الإعلان', exact: true })
      .fill('إعلان تجربة النشر', { timeout: 15000 })
    await page
      .getByRole('textbox', { name: 'نص الإعلان', exact: true })
      .fill('تعليمات الفصل بعد مراجعة الإدارة', { timeout: 15000 })
    await page
      .getByRole('combobox', { name: 'فرع الإعلان', exact: true })
      .selectOption(child.branchId, { timeout: 15000 })
    await page.getByLabel('نطاق الإعلان', { exact: true }).selectOption('class')
    await page
      .getByRole('combobox', { name: 'الفصل المستهدف', exact: true })
      .selectOption(child.classId, { timeout: 15000 })
    await page.getByRole('button', { name: 'حفظ المسودة ومراجعتها', exact: true }).click()
    const review = page.getByRole('dialog', { name: 'مراجعة الإعلان', exact: true })
    await expect(
      review.getByText('تعليمات الفصل بعد مراجعة الإدارة', { exact: true }),
    ).toBeVisible()
    await distribute()
    expect(
      (
        await (
          await parent.request.get('/api/notifications?kind=announcements', {
            headers: parentHeaders,
          })
        ).json()
      ).items,
    ).toEqual([])
    await noOverflow(page)
    await page.screenshot({ path: info.outputPath('announcement-review-320.png'), fullPage: true })
    await review.getByRole('button', { name: 'نشر الإعلان الآن', exact: true }).click()
    await expect(review).not.toBeVisible()
    await distribute()
    await parent.goto('/portal/notifications')
    await parent.getByLabel('النوع', { exact: true }).selectOption('announcements')
    await parent
      .locator('li')
      .filter({ has: parent.getByText('إعلان تجربة النشر', { exact: true }) })
      .getByRole('button', { name: 'قراءة الإعلان', exact: true })
      .click()
    const announcement = parent.locator('[data-notification-announcement]')
    await expect(announcement).toContainText('تعليمات الفصل بعد مراجعة الإدارة')
    await noOverflow(parent)
    await parent.screenshot({
      path: info.outputPath('announcement-parent-320.png'),
      fullPage: true,
    })
    // The portal has no theme switch: apply the existing CSS theme for visual QA only.
    await parent.evaluate(() => {
      document.documentElement.dataset.theme = 'dark'
    })
    await expect(parent.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect(announcement).toContainText('تعليمات الفصل بعد مراجعة الإدارة')
    await noOverflow(parent)
    await parent.screenshot({
      path: info.outputPath('announcement-parent-dark-320.png'),
      fullPage: true,
    })
    await page
      .locator('[data-announcement]')
      .filter({ has: page.getByText('إعلان تجربة النشر', { exact: true }) })
      .getByRole('button', { name: 'سحب الإعلان', exact: true })
      .click()
    const withdrawn = page.waitForResponse(
      (r) => new URL(r.url()).pathname.endsWith('/withdraw') && r.request().method() === 'POST',
    )
    await page
      .getByRole('dialog', { name: 'سحب الإعلان؟' })
      .getByRole('button', { name: 'سحب الإعلان', exact: true })
      .click()
    expect((await withdrawn).ok()).toBe(true)
    await parent.bringToFront()
    await expect(announcement).toHaveCount(0, { timeout: 12000 })
    // The actual dated timetable is independent of a plain announcement.
    await page.goto('/app/timetable')
    await page.getByRole('button', { name: 'حصة جديدة', exact: true }).click()
    await page.getByRole('textbox', { name: 'عنوان الحصة', exact: true }).fill('حصة تجربة الجدول')
    await page
      .getByRole('combobox', { name: 'فرع الحصة', exact: true })
      .selectOption(child.branchId)
    await page
      .getByRole('combobox', { name: 'الفصل أو المجموعة', exact: true })
      .selectOption(child.classId)
    await page.getByRole('combobox', { name: 'مدرس الحصة', exact: true }).selectOption({ index: 1 })
    const createdResponse = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === '/api/timetable/manage' && r.request().method() === 'POST',
    )
    await page.getByRole('button', { name: 'حفظ المسودة ومراجعتها', exact: true }).click()
    const created = (await (await createdResponse).json()) as {
      id: string
      startsAt: string
      endsAt: string
    }
    const reviewSession = page.getByRole('dialog', {
      name: 'مراجعة الحصة قبل الاعتماد',
      exact: true,
    })
    await expect(reviewSession.getByText('حصة تجربة الجدول', { exact: true })).toBeVisible()
    await distribute()
    expect(
      (
        await (
          await parent.request.get('/api/notifications?kind=timetable', { headers: parentHeaders })
        ).json()
      ).items,
    ).toEqual([])
    await noOverflow(page)
    await page.screenshot({ path: info.outputPath('timetable-review-320.png'), fullPage: true })
    await reviewSession
      .getByRole('button', { name: 'اعتماد الحصة وإرسال التنبيه', exact: true })
      .click()
    await expect(reviewSession).not.toBeVisible()
    await distribute()
    await parent.goto('/portal/notifications')
    await parent.getByLabel('النوع', { exact: true }).selectOption('timetable')
    await parent
      .locator('li')
      .filter({ has: parent.getByText('حصة تجربة الجدول', { exact: true }) })
      .getByRole('button', { name: 'تفاصيل الحصة', exact: true })
      .click()
    const sessionDetails = parent.locator('[data-notification-session]')
    await expect(sessionDetails).toContainText('حصة تجربة الجدول')
    const firstSessionNotice = new URL(parent.url()).pathname.split('/').at(-1)!
    await noOverflow(parent)
    await parent.screenshot({ path: info.outputPath('timetable-parent-320.png'), fullPage: true })
    const sessionCard = page.locator(`[data-timetable-session="${created.id}"]`)
    await sessionCard.click()
    await page
      .getByRole('dialog', { name: 'تفاصيل الحصة', exact: true })
      .getByRole('button', { name: 'تعديل الحصة', exact: true })
      .click()
    const editSession = page.getByRole('dialog', { name: 'تعديل الحصة', exact: true })
    const changedStart = new Date(Date.parse(created.startsAt) + 7200000).toISOString(),
      changedEnd = new Date(Date.parse(created.endsAt) + 7200000).toISOString()
    const datetime = async (iso: string) =>
      page.evaluate((value) => {
        const d = new Date(value)
        return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
      }, iso)
    await editSession.getByLabel(/بداية الحصة/).fill(await datetime(changedStart))
    await editSession.getByLabel(/نهاية الحصة/).fill(await datetime(changedEnd))
    await editSession.getByRole('button', { name: 'مراجعة التعديل', exact: true }).click()
    const reviewChange = page.getByRole('dialog', {
      name: 'مراجعة التعديل قبل تأكيده',
      exact: true,
    })
    await expect(reviewChange.getByText('قبل التعديل', { exact: true })).toBeVisible()
    const uncommitted = await parent.request.get(
      `/api/notifications/${firstSessionNotice}/session`,
      { headers: parentHeaders },
    )
    expect(Date.parse((await uncommitted.json()).startsAt)).toBe(Date.parse(created.startsAt))
    await reviewChange
      .getByRole('button', { name: 'تأكيد تعديل الحصة وإشعار المعنيين', exact: true })
      .click()
    await expect(reviewChange).not.toBeVisible()
    await distribute()
    await parent.bringToFront()
    await expect(sessionDetails).toHaveCount(0, { timeout: 12000 })
    await parent.goto('/portal/notifications')
    await parent.getByLabel('النوع', { exact: true }).selectOption('timetable')
    await expect(parent.getByText('تعديل حصة', { exact: true })).toBeVisible()
    await parent
      .locator('li')
      .filter({ has: parent.getByText('حصة تجربة الجدول', { exact: true }) })
      .getByRole('button', { name: 'تفاصيل الحصة', exact: true })
      .click()
    await expect(sessionDetails).toContainText('الموعد السابق:')
    await page.locator(`[data-timetable-session="${created.id}"]`).click()
    await page
      .getByRole('dialog', { name: 'تفاصيل الحصة', exact: true })
      .getByRole('button', { name: 'إلغاء الحصة', exact: true })
      .click()
    const cancellation = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/timetable/manage/${created.id}/cancel` &&
        r.request().method() === 'POST',
    )
    await page
      .getByRole('dialog', { name: 'إلغاء الحصة؟', exact: true })
      .getByRole('button', { name: 'تأكيد إلغاء الحصة', exact: true })
      .click()
    expect((await cancellation).ok()).toBe(true)
    await distribute()
    await parent.bringToFront()
    await expect(sessionDetails).toHaveCount(0, { timeout: 12000 })
    await parent.goto('/portal/notifications')
    await parent.getByLabel('النوع', { exact: true }).selectOption('timetable')
    await expect(parent.getByText('إلغاء حصة', { exact: true })).toBeVisible()
    await parent
      .locator('li')
      .filter({ has: parent.getByText('حصة تجربة الجدول', { exact: true }) })
      .getByRole('button', { name: 'تفاصيل الحصة', exact: true })
      .click()
    await expect(sessionDetails).toContainText('الحصة ملغاة')
    await noOverflow(parent)
    await parent.screenshot({
      path: info.outputPath('timetable-cancelled-320.png'),
      fullPage: true,
    })
    await weeklyTimetableCases(page, parent, headers, parentHeaders, child, distribute, info)
    await attendanceNotificationCases(
      page,
      parent,
      headers,
      parentHeaders,
      { id: childId, classId: child.classId },
      distribute,
      info,
    )
    await evaluationReportCases(
      page,
      parent,
      headers,
      parentHeaders,
      { id: childId, classId: child.classId },
      distribute,
      info,
    )
    await checkScheduleSettings(page)
  } finally {
    await teacherContext.close()
    await parentContext.close()
    await db.close()
  }
})
