import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { CSRF_HEADER, CSRF_VALUE } from '@fk/shared'
import { createDatabase, requireTestTargets, withTenant } from '../../../packages/db/src'
import { systemContext } from '../../../packages/files/src'
import { dispatchInAppNotifications } from '../../worker/src/in-app-notifications'
import { test, expect } from './fixtures'
import { accounts, enterPassword, signIn, totp } from './helpers'

test('a real parent requests dated pickup authority, administration approves, and staff verifies a recipient before custody is recorded', async ({
  page,
  browser,
  baseURL,
  isMobile,
}, info) => {
  test.setTimeout(240000)
  const viewport = isMobile ? { width: 320, height: 900 } : { width: 1366, height: 900 }
  const contextOptions = {
    baseURL,
    viewport,
    isMobile,
    hasTouch: isMobile,
    locale: 'ar-EG',
    timezoneId: 'Africa/Cairo',
  }
  const parentContext = await browser.newContext({
      ...contextOptions,
    }),
    parent = await parentContext.newPage(),
    staffContext = await browser.newContext(contextOptions),
    staff = await staffContext.newPage()
  await page.setViewportSize(viewport)
  const target = requireTestTargets(
      {
        ...parseEnv(readFileSync(new URL('../../api/.env.local', import.meta.url), 'utf8')),
        ...process.env,
      },
      'e2e',
    ),
    db = createDatabase({
      connectionString: target.database,
      max: 1,
      applicationName: 'pickup-e2e-dispatch',
    })
  try {
    await enterPassword(page, accounts.admin)
    await expect(page.getByRole('heading', { name: 'تفعيل التحقق بخطوتين' })).toBeVisible()
    const secret = (await page.locator('details code').textContent())!.trim()
    await page.getByLabel('الرمز من التطبيق').fill(totp(secret))
    const sessionResponse = page.waitForResponse(
      (r) => new URL(r.url()).pathname === '/api/auth/mfa/setup/confirm' && r.ok(),
    )
    await page.getByRole('button', { name: 'تفعيل', exact: true }).click()
    const session = await (await sessionResponse).json()
    await page.getByLabel('حفظت الرموز في مكان آمن').check()
    await page.getByRole('button', { name: 'متابعة', exact: true }).click()
    await expect(page).toHaveURL(/\/app$/)
    const headers = { Authorization: `Bearer ${session.accessToken}`, [CSRF_HEADER]: CSRF_VALUE }
    const parentLogin = parent.waitForResponse(
      (r) => new URL(r.url()).pathname === '/api/auth/login' && r.ok(),
    )
    await signIn(parent, accounts.parent, /\/portal$/)
    const parentSession = await (await parentLogin).json(),
      parentHeaders = {
        Authorization: `Bearer ${parentSession.accessToken}`,
        [CSRF_HEADER]: CSRF_VALUE,
      }
    const children = await (
        await parent.request.get('/api/portal/children', { headers: parentHeaders })
      ).json(),
      childId = children.items[0].id as string
    const profile = await (await page.request.get(`/api/students/${childId}`, { headers })).json(),
      classId = profile.classId as string
    const roster = await (
        await page.request.get(`/api/attendance/roster?classId=${classId}`, { headers })
      ).json(),
      day = roster.date as string
    const missingArrival = roster.roster.find(
      (row: { studentId: string }) => row.studentId !== childId,
    ) as { studentId: string; studentName: string }
    expect(missingArrival).toBeDefined()
    // Reproduce an existing daily mark imported without a movement timestamp.
    await withTenant(db, systemContext(accounts.organizationId), (tx) =>
      tx.query(
        `INSERT INTO student_attendance (organization_id,branch_id,class_id,student_id,date,status,note)
         VALUES(app.org_id(),$1,$2,$3,$4,'present','existing attendance note')
         ON CONFLICT (organization_id,student_id,date) DO UPDATE
         SET status='present',check_in=NULL,check_out=NULL,note=EXCLUDED.note`,
        [profile.branchId, classId, missingArrival.studentId, day],
      ),
    )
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
          data: { permissions: { 'attendance.pickup': true } },
        })
      ).status(),
    ).toBe(200)
    await signIn(staff, accounts.teacher, /\/app$/)
    await staff.goto('/app/attendance')
    const classSelect = staff.getByLabel('الفصل', { exact: true })
    await expect(classSelect).toHaveValue(classId)
    await expect(classSelect.locator('option')).toHaveCount(1)
    const dayRegister = staff.getByRole('list', { name: 'كشف حضور الأطفال' })
    const status = dayRegister.getByRole('group', { name: profile.name, exact: true })
    await status.getByRole('button', { name: 'متأخر', exact: true }).click()
    await dayRegister.getByLabel(`ملاحظة ${profile.name}`).fill('private custody test note')
    const missingArrivalRow = dayRegister.getByRole('listitem').filter({
      hasText: missingArrival.studentName,
    })
    await missingArrivalRow.getByRole('button', { name: 'تسجيل الوصول', exact: true }).click()
    await expect(missingArrivalRow.getByText('الوصول بعد الحفظ', { exact: true })).toBeVisible()
    const savedAttendance = staff.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname === `/api/attendance/classes/${classId}/days/${day}`,
    )
    await staff.getByRole('button', { name: 'حفظ الحضور', exact: true }).click()
    const arrival = await savedAttendance
    expect(arrival.ok()).toBe(true)
    const savedRoster = (await arrival.json()).roster
    expect(
      savedRoster.find((row: { studentId: string }) => row.studentId === childId).attendance,
    ).toMatchObject({ status: 'late', checkIn: expect.any(String) })
    expect(
      savedRoster.find((row: { studentId: string }) => row.studentId === missingArrival.studentId)
        .attendance,
    ).toMatchObject({
      status: 'present',
      checkIn: expect.any(String),
      note: 'existing attendance note',
    })
    await parent.goto(`/portal/children/${childId}/pickup`)
    await expect(
      parent.getByRole('heading', { name: 'استلام الطفل والتفويضات', exact: true }),
    ).toBeVisible()
    await parent.getByRole('button', { name: 'طلب تفويض استلام', exact: true }).click()
    const request = parent.getByRole('dialog', { name: 'طلب تفويض استلام', exact: true })
    await request.getByLabel('الاسم كما في الهوية').fill('مستلم مفوض لاختبار المتصفح')
    await request.getByLabel('صلة القرابة').fill('خال')
    await request.getByLabel('من تاريخ').fill(day)
    await request.getByLabel('إلى تاريخ').fill(day)
    await request.getByLabel('سبب التفويض').fill('طلب ولي الأمر ليوم واحد')
    await request.getByRole('button', { name: 'إرسال للإدارة', exact: true }).click()
    await expect(request).not.toBeVisible()
    await expect(parent.getByText('بانتظار اعتماد الإدارة', { exact: true })).toBeVisible()
    const pendingReview = await (
      await page.request.get(`/api/pickup/children/${childId}/review`, { headers })
    ).json()
    expect(
      pendingReview.recipients.some(
        (p: { name: string }) => p.name === 'مستلم مفوض لاختبار المتصفح',
      ),
    ).toBe(false)
    await page.goto('/app/attendance/guardian-cards')
    await expect(
      page.getByRole('heading', { name: 'كروت أولياء الأمور وتفويضات الاستلام', exact: true }),
    ).toBeVisible()
    await page.getByRole('button', { name: 'مراجعة الطلب', exact: true }).first().click()
    const decision = page.getByRole('dialog', { name: 'مراجعة تفويض الاستلام', exact: true })
    await expect(decision).toContainText('مستلم مفوض لاختبار المتصفح')
    await decision.getByLabel('سبب القرار').fill('راجعت طلب ولي الأمر والاسم والمدة')
    await expect(
      decision.getByRole('button', { name: 'اعتماد التفويض', exact: true }),
    ).toBeDisabled()
    await decision.getByLabel('راجعت الطلب والاسم وفترة التفويض').check()
    await decision.getByRole('button', { name: 'اعتماد التفويض', exact: true }).click()
    await expect(decision).not.toBeVisible()
    await expect(parent.getByText('معتمد وسارٍ الآن', { exact: true })).toBeVisible({
      timeout: 15000,
    })
    const suffix = Date.now().toString(36)
    const pickupRole = await page.request.post('/api/roles', {
      headers,
      data: {
        name: `مسؤول استلام ${suffix}`,
        permissions: ['dashboard', 'transport', 'transport.pickup'],
        scopeMode: 'branches',
        requireMfa: false,
        status: 'active',
      },
    })
    expect(pickupRole.status()).toBe(201)
    const operatorName = `مسؤول خط التجربة ${suffix}`
    const operatorEmail = `transport-pickup-${suffix}@example.test`
    const temporary = 'river stone lantern 71 orchard'
    const password = 'cloud forest copper 82 meadow'
    const operator = await page.request.post('/api/users', {
      headers,
      data: {
        name: operatorName,
        email: operatorEmail,
        role: 'custom_staff',
        customRoleId: (await pickupRole.json()).id,
        branchIds: [profile.branchId],
        temporaryPassword: temporary,
      },
    })
    expect(operator.status()).toBe(201)
    const routeName = `خط الاستلام ${suffix}`
    const route = await page.request.post('/api/transport/routes', {
      headers,
      data: { branchId: profile.branchId, name: routeName },
    })
    expect(route.status()).toBe(201)
    const routeId = (await route.json()).id as string
    const riders = await page.request.put(`/api/transport/routes/${routeId}/students`, {
      headers,
      data: { studentIds: [childId] },
    })
    expect(riders.status()).toBe(200)
    const otherRouteName = `خط غير مكلّف به ${suffix}`
    const otherRoute = await page.request.post('/api/transport/routes', {
      headers,
      data: { branchId: profile.branchId, name: otherRouteName },
    })
    expect(otherRoute.status()).toBe(201)
    await page.goto('/app/transport')
    await page
      .getByRole('heading', { name: routeName, exact: true })
      .locator('../..')
      .getByRole('button', { name: 'تعديل', exact: true })
      .click()
    const routeEditor = page.getByRole('dialog', { name: 'تعديل الخط', exact: true })
    await routeEditor.getByLabel('مسؤول الاستلام على الخط').selectOption({ label: operatorName })
    await routeEditor.getByRole('button', { name: 'حفظ', exact: true }).click()
    await expect(routeEditor).not.toBeVisible()

    const operatorContext = await browser.newContext(contextOptions)
    try {
      const transport = await operatorContext.newPage()
      await transport.goto('/login')
      await transport.getByLabel('البريد الإلكتروني أو رقم الهاتف').fill(operatorEmail)
      await transport.locator('input[autocomplete="current-password"]').fill(temporary)
      await transport.getByRole('button', { name: 'دخول', exact: true }).click()
      await expect(transport).toHaveURL(/\/change-password$/)
      await transport.getByLabel(/^كلمة المرور الحالية/).fill(temporary)
      await transport.getByLabel(/^كلمة المرور الجديدة/).fill(password)
      await transport.getByLabel(/^تأكيد كلمة المرور الجديدة/).fill(password)
      await transport.getByRole('button', { name: 'تغيير كلمة المرور', exact: true }).click()
      await expect(transport).toHaveURL(/\/app$/)
      if (!isMobile) {
        await expect(
          transport.getByRole('navigation').getByRole('link', { name: 'الحافلات', exact: true }),
        ).toBeVisible()
      }
      await transport.goto('/app/transport')
      await expect(transport.getByRole('heading', { name: routeName, exact: true })).toBeVisible()
      await expect(
        transport.getByRole('heading', { name: otherRouteName, exact: true }),
      ).toHaveCount(0)
      await transport.getByRole('button', { name: 'أطفال الخط', exact: true }).click()
      const routeChildren = transport.getByRole('dialog', { name: `أطفال خط ${routeName}` })
      await expect(routeChildren.getByText(profile.name, { exact: true })).toBeVisible()
      await routeChildren.getByRole('button', { name: 'عرض المستلمين', exact: true }).click()
      await expect(
        routeChildren.getByText('مستلم مفوض لاختبار المتصفح', { exact: true }),
      ).toBeVisible()
      await expect(routeChildren.getByText('تفويض معتمد · خال', { exact: true })).toBeVisible()
      await transport.screenshot({
        path: info.outputPath('transport-pickup-recipients.png'),
        fullPage: true,
      })
    } finally {
      await operatorContext.close()
    }

    await dispatchInAppNotifications({ db, orgIds: [accounts.organizationId] })
    const feed = await (
      await parent.request.get('/api/notifications?kind=pickup', { headers: parentHeaders })
    ).json()
    const notice = feed.items.find((n: { kind: string }) => n.kind === 'pickup_delegation_approved')
    expect(notice).toBeDefined()
    await parent.goto(`/portal/notifications/pickup/${notice.id}`)
    await expect(
      parent.getByText('المفوّض: مستلم مفوض لاختبار المتصفح · خال', { exact: true }),
    ).toBeVisible()
    await parent.goto(`/portal/children/${childId}/pickup`)
    const issueResponse = parent.waitForResponse(
      (r) =>
        r.request().method() === 'POST' &&
        new URL(r.url()).pathname.endsWith('/pickup/card') &&
        r.ok(),
    )
    await parent.getByRole('button', { name: 'إصدار كارت ولي الأمر', exact: true }).click()
    const issued = await (await issueResponse).json()
    await expect(parent.getByAltText('QR كارت ولي الأمر')).toBeVisible()
    await parent.screenshot({ path: info.outputPath('guardian-card.png'), fullPage: true })
    expect(
      await parent.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1)
    const cameraPage = await page.goto('/app/attendance/pickup')
    expect(cameraPage!.headers()['permissions-policy']).toContain('camera=(self)')
    await page.getByLabel('كود كارت ولي الأمر').fill(issued.payload)
    await page.getByRole('button', { name: 'قراءة الكارت', exact: true }).click()
    await expect(
      page.getByRole('button', { name: `تسليم ${profile.name}`, exact: true }),
    ).toBeVisible()
    await expect(dayRegister.getByText(profile.name, { exact: true })).toBeVisible()
    await expect(staff.getByRole('link', { name: 'التحضير بالمسح', exact: true })).toBeHidden()
    await staff.getByText('أدوات الحضور', { exact: true }).click()
    await expect(staff.getByRole('link', { name: 'التحضير بالمسح', exact: true })).toBeVisible()
    await staff.getByText('أدوات الحضور', { exact: true }).click()
    await staff.getByText(profile.name, { exact: true }).first().scrollIntoViewIfNeeded()
    await expect(dayRegister.getByText(profile.name, { exact: true })).toBeInViewport()
    await staff.screenshot({ path: info.outputPath('day-register.png'), fullPage: true })
    const pickupTab = staff.getByRole('tab', { name: 'التسليم اليدوي', exact: true })
    const present = dayRegister
      .getByRole('group', { name: profile.name, exact: true })
      .getByRole('button', { name: 'حاضر', exact: true })
    await present.click()
    await pickupTab.click()
    await staff.getByRole('dialog').getByRole('button', { name: 'البقاء', exact: true }).click()
    await expect(present).toHaveAttribute('aria-pressed', 'true')
    await pickupTab.click()
    await staff
      .getByRole('dialog')
      .getByRole('button', { name: 'تجاهل التغييرات', exact: true })
      .click()
    await expect(staff.getByLabel('الفصل', { exact: true })).toHaveValue(classId)
    const queue = staff.getByRole('list', { name: 'قائمة التسليم اليدوي' })
    await expect(queue.getByText(missingArrival.studentName, { exact: true })).toBeVisible()
    await staff.getByLabel('بحث عن طفل للتسليم').fill(profile.name)
    await expect(queue.getByRole('listitem')).toHaveCount(1)
    await queue.getByRole('button', { name: `تسليم ${profile.name}`, exact: true }).click()
    const handover = staff.getByRole('dialog')
    await expect(
      handover.getByRole('heading', { name: `تسليم ${profile.name}`, exact: true }),
    ).toBeVisible()
    await handover
      .getByLabel('المستلم المصرح له')
      .selectOption({ label: 'مستلم مفوض لاختبار المتصفح · خال · تفويض معتمد' })
    await handover.getByLabel('ملاحظة التسليم').fill('طابقت الهوية الأصلية قبل التسليم')
    await expect(
      handover.getByRole('button', { name: 'تأكيد التسليم وتسجيل الانصراف', exact: true }),
    ).toBeDisabled()
    await handover.getByLabel('طابقت المستلم مع هويته الأصلية وتحققت من الاسم').check()
    await staff.screenshot({ path: info.outputPath('manual-pickup.png'), fullPage: true })
    await handover
      .getByRole('button', { name: 'تأكيد التسليم وتسجيل الانصراف', exact: true })
      .click()
    await expect(
      handover.getByRole('heading', { name: 'إيصال تسليم اليوم', exact: true }),
    ).toBeVisible()
    await expect(handover).toContainText('مستلم مفوض لاختبار المتصفح')
    await handover.getByRole('button', { name: 'إغلاق', exact: true }).click()
    await expect(
      queue.getByRole('button', { name: `تسليم ${profile.name}`, exact: true }),
    ).toHaveCount(0)
    await staff.getByRole('button', { name: /^انصرفوا/ }).click()
    await queue.getByRole('button', { name: `عرض سجل تسليم ${profile.name}`, exact: true }).click()
    await expect(
      handover.getByRole('heading', { name: 'إيصال تسليم اليوم', exact: true }),
    ).toBeVisible()
    expect(
      await staff.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1)
    await parent.bringToFront()
    await expect(parent.getByText(/المستلم: مستلم مفوض لاختبار المتصفح/)).toBeVisible({
      timeout: 15000,
    })
    await expect(parent.locator('body')).not.toContainText('private custody test note')
    await parent.screenshot({ path: info.outputPath('pickup-receipt.png'), fullPage: true })
    await parent
      .getByRole('button', { name: 'إلغاء تفويض مستلم مفوض لاختبار المتصفح', exact: true })
      .click()
    await expect(parent.getByText('ملغى', { exact: true })).toBeVisible()
    const oldNotice = await parent.request.get(
      `/api/notifications/${notice.id}/pickup-delegation`,
      { headers: parentHeaders },
    )
    expect(oldNotice.status()).toBe(404)
  } finally {
    await staffContext.close()
    await parentContext.close()
    await db.close()
  }
})
