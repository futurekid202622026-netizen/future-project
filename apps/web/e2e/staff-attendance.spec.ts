import { expect, test } from './fixtures'
import { expectFinancialAccessibility } from './finance-accessibility'
import {
  cameraState,
  expectCardQrDecodes,
  expectCr80PrintSize,
  installNfcShim,
  installQrCamera,
  nfcRead,
  nfcState,
  noIdCardContentOverflow,
  noScanOverflow,
  scanBranchId,
  scanPhoto,
  scanToken,
} from './attendance-scan-fixtures'
import {
  fixtureStaffAttendance,
  openStaffCard,
  openStaffScanner,
  staffAttendanceScreenshot,
  staffIdentity,
  staffResult,
  staffToken,
  staffUsb,
  staffUserId,
  submitStaffCard,
} from './staff-attendance-fixtures'

test.use({ viewport: { width: 1440, height: 1000 }, colorScheme: 'light' })
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' })
})

test('manager prints employee photo ID only after images load, decodes its QR at CR80 size and revokes the card', async ({
  page,
}) => {
  let releasePhoto!: () => void
  const photoReady = new Promise<void>((resolve) => {
    releasePhoto = resolve
  })
  const audit = await fixtureStaffAttendance(page, {
    cardPhotoRead: async (route) => {
      await photoReady
      await route.fulfill({ contentType: 'image/png', body: scanPhoto })
    },
  })
  await page.addInitScript(() => {
    const state = window as unknown as Window & { staffPrintReady: boolean[] }
    state.staffPrintReady = []
    window.print = () => {
      state.staffPrintReady.push(
        [
          ...document.querySelectorAll<HTMLImageElement>('[data-fk-staff-attendance-card] img'),
        ].every((image) => image.complete && image.naturalWidth > 0),
      )
    }
  })
  try {
    await openStaffCard(page)
    await page.getByRole('button', { name: 'إصدار كارت موظف', exact: true }).click()
    const card = page.locator('[data-fk-staff-attendance-card]')
    await expect(
      card.getByRole('img', {
        name: `رمز QR لحضور وانصراف ${staffIdentity.userName}`,
        exact: true,
      }),
    ).toBeVisible()
    await expect(page.getByRole('button', { name: 'طباعة الكارت', exact: true })).toBeDisabled()
    expect(
      await page.evaluate(
        () => (window as unknown as Window & { staffPrintReady: boolean[] }).staffPrintReady,
      ),
    ).toEqual([])
    releasePhoto()
    await expect(
      card.getByRole('img', { name: `صورة ${staffIdentity.userName}`, exact: true }),
    ).toBeVisible()
    await page.getByRole('button', { name: 'طباعة الكارت', exact: true }).click()
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as unknown as Window & { staffPrintReady: boolean[] }).staffPrintReady,
        ),
      )
      .toEqual([true])
    await expect(card).toContainText(staffIdentity.userName)
    await expect(card).toContainText('معلم/ة')
    await expect(card).toContainText(staffIdentity.branchName!)
    await expectCardQrDecodes(page, card, undefined, staffToken)
    await noIdCardContentOverflow(card)
    await expectCr80PrintSize(page, card, staffToken)
    await noScanOverflow(page)
    await expectFinancialAccessibility(page)
    await staffAttendanceScreenshot(page, 'staff-card-desktop.png')
    await page.getByRole('button', { name: 'إلغاء الكارت', exact: true }).click()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'إلغاء الكارت', exact: true })
      .click()
    await expect(
      page.getByText('تم إلغاء الكارت. لن يتمكن من تسجيل حضور أو انصراف جديد.', { exact: true }),
    ).toBeVisible()
    await expect(card).toHaveCount(0)
    expect(audit.staffCardWrites.map((request) => request.method())).toEqual(['POST', 'DELETE'])
    expect(audit.staffReads.every((url) => url.searchParams.get('branchId') === scanBranchId)).toBe(
      true,
    )
    expect(audit.privateReads).toEqual([])
    expect(audit.blockedWrites).toEqual([])
  } finally {
    releasePhoto()
  }
})

test('employee ID without a clean photo keeps its placeholder and blocks printing', async ({
  page,
}) => {
  const audit = await fixtureStaffAttendance(page, { identity: { photoAvailable: false } })
  await openStaffCard(page)
  const preview = page.getByRole('article', {
    name: `كارت الموظف ${staffIdentity.userName}`,
    exact: true,
  })
  await expect(preview.getByText('صورة الموظف', { exact: true })).toBeVisible()
  await expect(preview.getByText('QR بعد إصدار الكارت', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'إصدار كارت موظف', exact: true }).click()
  await expect(page.locator('[data-fk-staff-attendance-card]')).toBeVisible()
  await expect(page.getByRole('button', { name: 'طباعة الكارت', exact: true })).toBeDisabled()
  await expect(preview.locator('[data-staff-photo]')).toHaveCount(0)
  await expectCardQrDecodes(page, preview, undefined, staffToken)
  expect(audit.staffReads.some((url) => url.pathname.endsWith('/photo'))).toBe(false)
  expect(audit.privateReads).toEqual([])
  expect(audit.blockedWrites).toEqual([])
})

test('USB staff scans preserve the first check-in on duplicate and require an explicit direction for check-out', async ({
  page,
}) => {
  const audit = await fixtureStaffAttendance(page)
  await page.clock.install()
  await openStaffScanner(page)
  await staffUsb(page)
  await submitStaffCard(page)
  const receipt = page.getByRole('main').locator('section[aria-live="polite"]')
  await expect(receipt.getByText('تم تسجيل الحضور', { exact: true })).toBeVisible()
  const initialReceipt = await receipt.textContent()
  await page.clock.fastForward(3100)
  await submitStaffCard(page)
  await expect(
    receipt.getByText('الحركة مسجلة بالفعل — تم الاحتفاظ بالتسجيل الأول', { exact: true }),
  ).toBeVisible()
  const firstTime = new Intl.DateTimeFormat('ar-EG', {
    timeZone: staffResult.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(staffResult.checkIn))
  expect(initialReceipt).toContain(firstTime)
  await expect(receipt).toContainText(firstTime)
  expect(audit.staffScans.slice(0, 2).map((request) => request.postDataJSON())).toEqual([
    { token: staffToken, source: 'usb', direction: 'check_in', branchId: scanBranchId },
    { token: staffToken, source: 'usb', direction: 'check_in', branchId: scanBranchId },
  ])
  await page.getByRole('combobox', { name: 'اتجاه الحركة', exact: true }).selectOption('check_out')
  await expect(page.getByText('وضع المسح الحالي: انصراف', { exact: true })).toBeVisible()
  await expect(receipt).toHaveCount(0)
  await submitStaffCard(page, staffToken, 'check_out')
  await expect(receipt.getByText('تم تسجيل الانصراف', { exact: true })).toBeVisible()
  expect(audit.staffScans[2]!.postDataJSON().direction).toBe('check_out')
  await expect(receipt).toContainText(staffResult.workDate)
  await expect(receipt).toContainText(firstTime)
  expect(audit.privateReads).toEqual([])
  expect(audit.blockedWrites).toEqual([])
})

test('student attendance tokens and employee UUIDs cannot submit staff movements', async ({
  page,
}) => {
  const audit = await fixtureStaffAttendance(page)
  await openStaffScanner(page)
  await staffUsb(page)
  for (const value of [scanToken, staffUserId]) {
    await submitStaffCard(page, value)
    await expect(page.getByRole('main').getByRole('alert')).toContainText(
      'استخدم كارت موظف صادرًا من النظام',
    )
  }
  expect(audit.staffScans).toEqual([])
  expect(audit.scans).toEqual([])
  expect(audit.blockedWrites).toEqual([])
})

test('real ZXing camera decoding accepts the staff credential and direction changes release its video track', async ({
  page,
}) => {
  await installQrCamera(page, staffToken)
  const audit = await fixtureStaffAttendance(page)
  await openStaffScanner(page)
  await page.getByRole('button', { name: 'تشغيل الكاميرا', exact: true }).click()
  await expect(page.getByText('تم تسجيل الحضور', { exact: true })).toBeVisible()
  expect(audit.staffScans[0]!.postDataJSON()).toEqual({
    token: staffToken,
    source: 'qr',
    branchId: scanBranchId,
    direction: 'check_in',
  })
  await expect.poll(() => cameraState(page)).toEqual({ requested: 1, states: ['live'] })
  await page.getByRole('combobox', { name: 'اتجاه الحركة', exact: true }).selectOption('check_out')
  await expect.poll(() => cameraState(page)).toEqual({ requested: 1, states: ['ended'] })
  await page.getByRole('button', { name: 'تشغيل الكاميرا', exact: true }).click()
  await expect(page.getByText('تم تسجيل الانصراف', { exact: true })).toBeVisible()
  expect(audit.staffScans.at(-1)!.postDataJSON().direction).toBe('check_out')
  await page.getByRole('button', { name: 'إيقاف المسح', exact: true }).click()
  await expect.poll(() => cameraState(page)).toEqual({ requested: 2, states: ['ended', 'ended'] })
  expect(audit.privateReads).toEqual([])
  expect(audit.blockedWrites).toEqual([])
})

test('staff NFC validates its namespace and changing direction aborts the old reader', async ({
  page,
}) => {
  await installNfcShim(page)
  const audit = await fixtureStaffAttendance(page)
  await openStaffScanner(page)
  await page.getByRole('combobox', { name: 'طريقة المسح', exact: true }).selectOption('nfc')
  await page.getByRole('button', { name: 'تشغيل NFC', exact: true }).click()
  await expect.poll(() => nfcState(page)).toEqual({ starts: 1, aborts: 0 })
  await nfcRead(page, scanToken)
  await expect(page.getByRole('main').getByRole('alert')).toContainText(
    'البطاقة لا تحمل كود حضور صالحًا',
  )
  expect(audit.staffScans).toEqual([])
  await nfcRead(page, staffToken)
  await expect(page.getByText('تم تسجيل الحضور', { exact: true })).toBeVisible()
  expect(audit.staffScans[0]!.postDataJSON().source).toBe('nfc')
  await page.getByRole('combobox', { name: 'اتجاه الحركة', exact: true }).selectOption('check_out')
  await expect.poll(() => nfcState(page)).toEqual({ starts: 1, aborts: 1 })
  await nfcRead(page, staffToken)
  expect(audit.staffScans).toHaveLength(1)
  await page.getByRole('button', { name: 'تشغيل NFC', exact: true }).click()
  await nfcRead(page, staffToken)
  await expect(page.getByText('تم تسجيل الانصراف', { exact: true })).toBeVisible()
  expect(audit.staffScans[1]!.postDataJSON()).toEqual({
    token: staffToken,
    source: 'nfc',
    branchId: scanBranchId,
    direction: 'check_out',
  })
  await page.getByRole('button', { name: 'إيقاف المسح', exact: true }).click()
  await expect.poll(() => nfcState(page)).toEqual({ starts: 2, aborts: 2 })
  expect(audit.privateReads).toEqual([])
  expect(audit.blockedWrites).toEqual([])
})

test('branch reception with only staff scan permission records a movement without class, profile or payroll reads', async ({
  page,
}) => {
  const audit = await fixtureStaffAttendance(page, { actor: 'scan-only' })
  await openStaffScanner(page)
  await expect(
    page.getByRole('heading', { name: 'حضور وانصراف الموظفين', exact: true }),
  ).toBeVisible()
  await expect(page.getByRole('link', { name: 'كروت الموظفين', exact: true })).toHaveCount(0)
  await staffUsb(page)
  await submitStaffCard(page)
  await expect(page.getByText('تم تسجيل الحضور', { exact: true })).toBeVisible()
  await expectFinancialAccessibility(page)
  await staffAttendanceScreenshot(page, 'staff-scanner-desktop.png')
  expect(audit.staffScans).toHaveLength(1)
  expect(audit.classReads).toEqual([])
  expect(audit.privateReads).toEqual([])
  expect(audit.staffReads).toEqual([])
  expect(audit.blockedWrites).toEqual([])
})

test('a teacher without staff scan permission cannot start a reader or submit employee attendance', async ({
  page,
}) => {
  const audit = await fixtureStaffAttendance(page, { actor: 'teacher' })
  await page.goto('/app/attendance/staff-scan')
  await expect(page.getByRole('main').getByRole('alert')).toContainText(
    'ليس لديك صلاحية تسجيل حركات الموظفين بالمسح',
  )
  await expect(page.getByRole('button', { name: 'تشغيل الكاميرا', exact: true })).toHaveCount(0)
  await expect(page.getByLabel('كود الكارت', { exact: true })).toHaveCount(0)
  expect(audit.staffScans).toEqual([])
  expect(audit.classReads).toEqual([])
  expect(audit.privateReads).toEqual([])
  expect(audit.blockedWrites).toEqual([])
})

test('losing staff photo permission hides the issued QR and cached photograph', async ({
  page,
}) => {
  let forbidden = false
  const audit = await fixtureStaffAttendance(page, {
    cardPhotoRead: (route) =>
      forbidden
        ? route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
        : route.fulfill({ contentType: 'image/png', body: scanPhoto }),
  })
  await openStaffCard(page)
  await page.getByRole('button', { name: 'إصدار كارت موظف', exact: true }).click()
  await expect(page.locator('[data-fk-staff-attendance-card]')).toBeVisible()
  await expect(page.locator('[data-staff-photo]')).toBeVisible()
  forbidden = true
  await page.evaluate(() => {
    window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('online'))
  })
  await expect(page.getByRole('main').getByRole('alert')).toContainText(
    'ليست لديك صلاحية عرض الكارت وصورة الموظف',
  )
  await expect(page.locator('[data-fk-staff-attendance-card]')).toHaveCount(0)
  await expect(page.locator('[data-staff-photo]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'طباعة الكارت', exact: true })).toHaveCount(0)
  expect(audit.staffCardWrites).toHaveLength(1)
  expect(audit.privateReads).toEqual([])
  expect(audit.blockedWrites).toEqual([])
})

test('manager reviews open attendance from all dates and closes it with the session baseline and a reason while preserving first arrival', async ({
  page,
}) => {
  const session = {
    sessionId: '00000000-0000-4000-8000-00000000ec04',
    userId: staffUserId,
    userName: staffIdentity.userName,
    branchId: scanBranchId,
    workDate: '2026-10-07',
    checkIn: '2026-10-07T05:12:00.000Z',
  }
  const checkOut = '2026-10-09T13:42:00.000Z'
  const firstMovement = {
    id: '00000000-0000-4000-8000-00000000ec05',
    userId: session.userId,
    userName: session.userName,
    branchId: session.branchId,
    workDate: session.workDate,
    direction: 'check_in',
    recordedAt: session.checkIn,
    source: 'usb',
    sessionId: session.sessionId,
    reviewReason: null,
  }
  const reason = 'نسي الموظف تسجيل الانصراف وتمت مراجعة الحضور'
  let closed = false
  const audit = await fixtureStaffAttendance(page, {
    openSessionsRead: (route, url) => {
      expect(url.searchParams.has('date')).toBe(false)
      return route.fulfill({
        json: { items: closed ? [] : [session], nextCursor: null, timezone: 'Africa/Cairo' },
      })
    },
    movementsRead: (route, url) =>
      route.fulfill({
        json: {
          items:
            url.searchParams.get('date') === session.workDate
              ? [
                  firstMovement,
                  ...(closed
                    ? [
                        {
                          ...firstMovement,
                          id: '00000000-0000-4000-8000-00000000ec06',
                          direction: 'check_out',
                          recordedAt: checkOut,
                          source: 'review',
                          reviewReason: reason,
                        },
                      ]
                    : []),
                ]
              : [],
          nextCursor: null,
          timezone: 'Africa/Cairo',
        },
      }),
    reviewCloseWrite: (route) => {
      expect(route.request().postDataJSON()).toEqual({
        branchId: scanBranchId,
        expectedSessionId: session.sessionId,
        reason,
      })
      closed = true
      return route.fulfill({
        json: {
          ...staffResult,
          direction: 'check_out',
          workDate: session.workDate,
          checkIn: session.checkIn,
          checkOut,
        },
      })
    },
  })
  await page.goto('/app/attendance/staff-movements')
  await page.getByLabel('فرع الحركات', { exact: true }).selectOption(scanBranchId)
  await page.getByLabel('يوم الحضور', { exact: true }).fill('2026-10-09')
  const review = page.getByRole('region', { name: 'مراجعة الحضور المفتوح', exact: true })
  await expect(review.getByText(session.userName, { exact: true })).toBeVisible()
  await expect(page.getByText('لا توجد حركات مسجلة لهذا اليوم', { exact: true })).toBeVisible()
  const format = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
  const initialTime = format.format(new Date(session.checkIn))
  await expect(review).toContainText(initialTime)
  await page.getByLabel('يوم الحضور', { exact: true }).fill(session.workDate)
  const table = page.getByRole('table', { name: 'حركات حضور وانصراف الموظفين', exact: true })
  await expect(table.locator('tbody tr')).toHaveCount(1)
  await expect(table.locator('tbody tr').first()).toContainText(initialTime)
  await review.getByRole('button', { name: 'إغلاق حضور مفتوح', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'إغلاق حضور مفتوح', exact: true })
  const closeButton = dialog.getByRole('button', { name: 'تسجيل الانصراف بوقت الآن', exact: true })
  await expect(closeButton).toBeDisabled()
  await dialog.getByRole('textbox', { name: 'سبب إغلاق الحضور', exact: true }).fill('نسي')
  await expect(closeButton).toBeDisabled()
  expect(audit.reviewCloseWrites).toEqual([])
  await dialog.getByRole('textbox', { name: 'سبب إغلاق الحضور', exact: true }).fill(reason)
  await closeButton.click()
  await expect(dialog).toHaveCount(0)
  await expect(review.getByText('لا يوجد حضور مفتوح في هذا الفرع.', { exact: true })).toBeVisible()
  await expect(table.locator('tbody tr')).toHaveCount(2)
  await expect(table.locator('tbody tr').first()).toContainText(initialTime)
  await expect(table.locator('tbody tr').first()).toContainText('حضور')
  await expect(table.locator('tbody tr').nth(1)).toContainText('إغلاق بواسطة المدير')
  await expect(table.locator('tbody tr').nth(1)).toContainText(format.format(new Date(checkOut)))
  await staffAttendanceScreenshot(page, 'staff-movements-desktop.png')
  expect(audit.reviewCloseWrites).toHaveLength(1)
  expect(audit.reviewCloseWrites[0]!.url()).toContain(
    `/attendance/staff/movements/users/${staffUserId}/close`,
  )
  expect(
    audit.staffReads
      .filter((url) => url.pathname.endsWith('/open-sessions'))
      .every((url) => !url.searchParams.has('date')),
  ).toBe(true)
  expect(audit.privateReads).toEqual([])
  expect(audit.blockedWrites).toEqual([])
})
