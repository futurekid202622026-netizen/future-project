import { expect, test } from './fixtures'
import { expectFinancialAccessibility } from './finance-accessibility'
import { monthlySheet } from './attendance-sheet-fixtures'
import {
  attendanceScanScreenshot,
  cameraState,
  expectCardQrDecodes,
  expectCr80PrintSize,
  fixtureAttendanceScan,
  installNfcShim,
  installQrCamera,
  nfcRead,
  nfcState,
  noIdCardContentOverflow,
  noScanOverflow,
  scanBranchId,
  scanBranchName,
  scanCardId,
  scanCardMetadata,
  scanClassId,
  scanClasses,
  scanDirectoryStudent,
  scanEducationStageName,
  scanPhoto,
  scanResult,
  scanStudentId,
  scanToken,
  submitCard,
  switchToUsb,
} from './attendance-scan-fixtures'

test.use({ viewport: { width: 1440, height: 1000 }, colorScheme: 'light' })
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' })
})

test('external-reader entry sends the selected scope, shows server time and preserves a duplicate result', async ({
  page,
}) => {
  const audit = await fixtureAttendanceScan(page)
  await page.goto('/app/attendance/scan')
  await page.getByRole('combobox', { name: 'الفرع', exact: true }).selectOption(scanBranchId)
  await page
    .getByRole('combobox', { name: 'الفصل للتحقق — اختياري', exact: true })
    .selectOption(scanClassId)
  await switchToUsb(page)
  await submitCard(page)
  await expect(page.getByText('تم تسجيل الوصول', { exact: true })).toBeVisible()
  await expect(page.getByText(scanResult.studentName, { exact: true })).toBeVisible()
  await expect(
    page.locator('section[aria-live="polite"]').getByText(scanResult.className, { exact: true }),
  ).toBeVisible()
  await expect(page.getByText('توقيت المؤسسة: Africa/Cairo', { exact: true })).toBeVisible()
  expect(audit.scans).toHaveLength(1)
  expect(audit.scans[0]!.postDataJSON()).toEqual({
    token: scanToken,
    source: 'usb',
    classId: scanClassId,
    branchId: scanBranchId,
  })
  const firstTime = await page.getByText(/تاريخ التسجيل:/).textContent()
  // A new keyed reader removes the local camera debounce; the server still reports the first arrival.
  await page.getByRole('combobox', { name: 'طريقة المسح', exact: true }).selectOption('qr')
  await switchToUsb(page)
  await submitCard(page)
  await expect(page.getByText('الوصول مسجل بالفعل', { exact: true })).toBeVisible()
  await expect(page.getByText(/تاريخ التسجيل:/)).toHaveText(firstTime!)
  expect(audit.scans).toHaveLength(2)
  await noScanOverflow(page)
  await expectFinancialAccessibility(page)
  await attendanceScanScreenshot(page, 'scanner-desktop-result.png')
  expect(audit.privateReads).toEqual([])
  expect(audit.blockedWrites).toEqual([])
})

test('student UUIDs and invalid card input are rejected locally without a scan request', async ({
  page,
}) => {
  const audit = await fixtureAttendanceScan(page)
  await page.goto('/app/attendance/scan')
  await switchToUsb(page)
  await submitCard(page, scanStudentId)
  await expect(page.getByRole('main').getByRole('alert')).toContainText(
    'رقم الطالب وحده ليس كود حضور',
  )
  await submitCard(page, 'fk-attendance:v1:bad')
  await expect(page.getByRole('main').getByRole('alert')).toContainText(
    'استخدم كارت حضور صادرًا من النظام',
  )
  expect(audit.scans).toEqual([])
  expect(audit.privateReads).toEqual([])
})

test('scan-only custom reception can reach the scanner without opening rosters or student and finance screens', async ({
  page,
}) => {
  const audit = await fixtureAttendanceScan(page, { actor: 'scan-only' })
  await page.goto('/app/attendance')
  await expect(
    page.getByText('ليس لديك صلاحية عرض كشف الحضور. يمكنك استخدام المسح إذا كان متاحًا لدورك.', {
      exact: true,
    }),
  ).toBeVisible()
  await expect(page.getByRole('link', { name: 'التحضير بالمسح', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'الطلاب', exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'الحسابات', exact: true })).toHaveCount(0)
  await page.getByRole('link', { name: 'التحضير بالمسح', exact: true }).click()
  await switchToUsb(page)
  await submitCard(page)
  await expect(page.getByText('تم تسجيل الوصول', { exact: true })).toBeVisible()
  expect(audit.reads.filter((url) => url.pathname === '/api/attendance/roster')).toEqual([])
  expect(audit.privateReads).toEqual([])
  expect(audit.blockedWrites).toEqual([])
})

test('a custom role without scan grants cannot start a reader or post a scan', async ({ page }) => {
  const audit = await fixtureAttendanceScan(page, { actor: 'read-only' })
  await page.goto('/app/attendance/scan')
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(
    'ليس لديك صلاحية تسجيل الوصول بالمسح.',
  )
  await expect(page.getByRole('button', { name: 'تشغيل الكاميرا', exact: true })).toHaveCount(0)
  await expect(page.getByRole('combobox', { name: 'طريقة المسح', exact: true })).toHaveCount(0)
  expect(audit.scans).toEqual([])
  expect(audit.classReads).toEqual([])
})

test('a failed classes refresh does not broaden a previously selected class or permit a scan', async ({
  page,
}) => {
  let fail = false
  const audit = await fixtureAttendanceScan(page, {
    classesRead: (route) =>
      fail
        ? route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
        : route.fulfill({ json: { items: scanClasses } }),
  })
  await page.goto('/app/attendance/scan')
  await page
    .getByRole('combobox', { name: 'الفصل للتحقق — اختياري', exact: true })
    .selectOption(scanClassId)
  await switchToUsb(page)
  fail = true
  await page.evaluate(() => {
    window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('online'))
  })
  await expect.poll(() => audit.classReads.length).toBeGreaterThan(1)
  await expect(page.getByRole('main').getByRole('alert')).toContainText('تعذر تحديث الفصول')
  await expect(
    page.getByRole('combobox', { name: 'الفصل للتحقق — اختياري', exact: true }),
  ).toHaveValue(scanClassId)
  await expect(page.getByLabel('كود الكارت', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('status')).toContainText('المسح متوقف حتى تتحدث قائمة الفصول')
  expect(audit.scans).toEqual([])
  fail = false
  await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click()
  await expect(page.getByLabel('كود الكارت', { exact: true })).toBeEnabled()
  await submitCard(page)
  await expect(page.getByText('تم تسجيل الوصول', { exact: true })).toBeVisible()
  expect(audit.scans[0]!.postDataJSON().classId).toBe(scanClassId)
})

test('the daily monthly-sheet link opens the onsite register with an explicit print or download choice', async ({
  page,
}) => {
  const audit = await fixtureAttendanceScan(page)
  const reportReads: URL[] = []
  await page.route('**/api/reports/attendance-sheet/**', (route) => {
    const url = new URL(route.request().url())
    reportReads.push(url)
    return route.fulfill({
      json: {
        ...monthlySheet,
        class: {
          ...monthlySheet.class,
          id: scanClassId,
          name: scanResult.className,
          branchId: scanBranchId,
        },
      },
    })
  })
  const downloads: string[] = []
  page.on('download', (download) => downloads.push(download.suggestedFilename()))
  await page.goto('/app/attendance')
  await page.getByLabel('اليوم', { exact: true }).fill('2026-10-08')
  const monthLink = page.getByRole('link', { name: 'كشف الشهر', exact: true })
  await expect(monthLink).toHaveAttribute(
    'href',
    `/app/attendance/sheet?classId=${scanClassId}&month=2026-10`,
  )
  await monthLink.click()
  await expect(page.getByRole('table', { name: /كشف حضور فصل اختبار المسح/ })).toBeVisible()
  await expect(page.getByRole('button', { name: 'طباعة الكشف', exact: true })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'تنزيل PDF', exact: true })).toBeEnabled()
  expect(downloads).toEqual([])
  expect(reportReads.every((url) => !/\.pdf$|\.xlsx$/.test(url.pathname))).toBe(true)
  expect(audit.privateReads).toEqual([])
  expect(audit.blockedWrites).toEqual([])
})

test('camera uses the installed ZXing decoder and releases every video track on stop, mode change and background', async ({
  page,
}) => {
  await installQrCamera(page)
  const audit = await fixtureAttendanceScan(page)
  await page.goto('/app/attendance/scan')
  await page.getByRole('button', { name: 'تشغيل الكاميرا', exact: true }).click()
  await expect(page.getByText('تم تسجيل الوصول', { exact: true })).toBeVisible()
  expect(audit.scans[0]!.postDataJSON().source).toBe('qr')
  await expect.poll(() => cameraState(page)).toEqual({ requested: 1, states: ['live'] })
  await page.getByRole('button', { name: 'إيقاف المسح', exact: true }).click()
  await expect.poll(() => cameraState(page)).toEqual({ requested: 1, states: ['ended'] })
  await page.getByRole('button', { name: 'تشغيل الكاميرا', exact: true }).click()
  await expect.poll(() => cameraState(page)).toEqual({ requested: 2, states: ['ended', 'live'] })
  await switchToUsb(page)
  await expect.poll(() => cameraState(page)).toEqual({ requested: 2, states: ['ended', 'ended'] })
  await page.getByRole('combobox', { name: 'طريقة المسح', exact: true }).selectOption('qr')
  await page.getByRole('button', { name: 'تشغيل الكاميرا', exact: true }).click()
  await expect
    .poll(() => cameraState(page))
    .toEqual({ requested: 3, states: ['ended', 'ended', 'live'] })
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect
    .poll(() => cameraState(page))
    .toEqual({ requested: 3, states: ['ended', 'ended', 'ended'] })
  await expect(page.getByRole('status')).toContainText('المسح متوقف')
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
  })
  expect(audit.privateReads).toEqual([])
  expect(audit.blockedWrites).toEqual([])
})

test('NFC event wiring validates NDEF text, submits a scan and aborts on stop and unmount', async ({
  page,
}) => {
  await installNfcShim(page)
  const audit = await fixtureAttendanceScan(page)
  await page.goto('/app/attendance/scan')
  await page.getByRole('combobox', { name: 'طريقة المسح', exact: true }).selectOption('nfc')
  await page.getByRole('button', { name: 'تشغيل NFC', exact: true }).click()
  await expect.poll(() => nfcState(page)).toEqual({ starts: 1, aborts: 0 })
  await nfcRead(page, scanToken, 'url')
  await expect(page.getByRole('main').getByRole('alert')).toContainText(
    'البطاقة لا تحمل كود حضور صالحًا',
  )
  expect(audit.scans).toEqual([])
  await nfcRead(page, scanToken)
  await expect(page.getByText('تم تسجيل الوصول', { exact: true })).toBeVisible()
  expect(audit.scans[0]!.postDataJSON().source).toBe('nfc')
  await page.getByRole('button', { name: 'إيقاف المسح', exact: true }).click()
  await expect.poll(() => nfcState(page)).toEqual({ starts: 1, aborts: 1 })
  await page.getByRole('button', { name: 'تشغيل NFC', exact: true }).click()
  await switchToUsb(page)
  await expect.poll(() => nfcState(page)).toEqual({ starts: 2, aborts: 2 })
  expect(audit.privateReads).toEqual([])
})

test('unsupported NFC offers QR guidance without enabling NFC scanning', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'NDEFReader', { configurable: true, value: undefined })
  })
  const audit = await fixtureAttendanceScan(page)
  await page.goto('/app/attendance/scan')
  await page.getByRole('combobox', { name: 'طريقة المسح', exact: true }).selectOption('nfc')
  await expect(page.getByRole('button', { name: 'تشغيل NFC', exact: true })).toBeDisabled()
  await expect(page.getByText(/على iPhone استخدم QR/)).toBeVisible()
  expect(audit.scans).toEqual([])
})

test('a server refusal is explained without showing an optimistic arrival', async ({ page }) => {
  const audit = await fixtureAttendanceScan(page, {
    scanWrite: (route) => route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } }),
  })
  await page.goto('/app/attendance/scan')
  await switchToUsb(page)
  await submitCard(page)
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(
    'الكارت غير صالح أو ملغي أو خارج نطاق صلاحياتك.',
  )
  await expect(page.getByText('تم تسجيل الوصول', { exact: true })).toHaveCount(0)
  await expect(page.getByText(scanResult.studentName, { exact: true })).toHaveCount(0)
  expect(audit.scans).toHaveLength(1)
  expect(audit.privateReads).toEqual([])
})

test('manager issues a photo ID with a readable QR, prints at CR80 size after images load and revokes it', async ({
  page,
}) => {
  let active = false
  let releasePhoto!: () => void
  const photoReady = new Promise<void>((resolve) => {
    releasePhoto = resolve
  })
  let photoReads = 0
  const audit = await fixtureAttendanceScan(page, {
    actor: 'manager',
    cardRead: (route) =>
      route.fulfill({
        json: {
          ...scanCardMetadata,
          card: active ? { id: scanCardId, issuedAt: '2026-10-09T05:00:00.000Z' } : null,
        },
      }),
    cardPhotoRead: async (route) => {
      photoReads += 1
      await photoReady
      await route.fulfill({ contentType: 'image/png', body: scanPhoto })
    },
    cardWrite: (route, url) => {
      if (url.pathname.endsWith('/revoke')) {
        active = false
        return route.fulfill({ json: { ok: true } })
      }
      active = true
      return route.fulfill({
        json: {
          studentId: scanStudentId,
          token: scanToken,
          card: { id: scanCardId, issuedAt: '2026-10-09T05:00:00.000Z' },
        },
      })
    },
  })
  await page.addInitScript(() => {
    const target = window as unknown as Window & {
      scanPrintCount: number
      scanPrintReady: boolean[]
    }
    target.scanPrintCount = 0
    target.scanPrintReady = []
    window.print = () => {
      target.scanPrintCount += 1
      target.scanPrintReady.push(
        [...document.querySelectorAll<HTMLImageElement>('[data-fk-attendance-card] img')].every(
          (image) => image.complete && image.naturalWidth > 0,
        ),
      )
    }
  })
  try {
    await page.goto('/app/attendance/cards')
    await expect(page.getByLabel('الفصل', { exact: true })).toHaveValue('')
    await page.getByLabel('الطالب', { exact: true }).selectOption(scanStudentId)
    await page.getByRole('button', { name: 'إصدار كارت حضور', exact: true }).click()
    const card = page.locator('[data-fk-attendance-card]')
    await expect(
      card.getByRole('img', { name: `رمز QR لحضور ${scanResult.studentName}`, exact: true }),
    ).toBeVisible()
    await expect(card).toContainText(scanResult.studentName)
    await expect(card).toContainText(scanResult.className)
    await expect(card).toContainText(scanBranchName)
    await expect(card).toContainText(scanEducationStageName)
    await expect.poll(() => photoReads).toBeGreaterThan(0)
    expect(audit.cardWrites[0]!.postDataJSON()).toEqual({ expectedCardId: null })
    const printButton = page.getByRole('button', { name: 'طباعة الكارت', exact: true })
    const printedWhileLoading = await printButton.isEnabled()
    if (printedWhileLoading) {
      await printButton.click()
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      )
    }
    expect(
      await page.evaluate(
        () => (window as unknown as Window & { scanPrintCount: number }).scanPrintCount,
      ),
    ).toBe(0)
    releasePhoto()
    const photo = card.getByRole('img', { name: `صورة ${scanResult.studentName}`, exact: true })
    await expect(photo).toBeVisible()
    await expect
      .poll(() => photo.evaluate((image) => (image as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(0)
    if (!printedWhileLoading) await printButton.click()
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as unknown as Window & { scanPrintCount: number }).scanPrintCount,
        ),
      )
      .toBe(1)
    expect(
      await page.evaluate(
        () => (window as unknown as Window & { scanPrintReady: boolean[] }).scanPrintReady,
      ),
    ).toEqual([true])
    await expectCardQrDecodes(page, card)
    await noIdCardContentOverflow(card)
    await expectCr80PrintSize(page, card)
    await noScanOverflow(page)
    await expectFinancialAccessibility(page)
    await attendanceScanScreenshot(page, 'attendance-card-desktop.png')
    await page.getByRole('button', { name: 'إلغاء الكارت', exact: true }).click()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'إلغاء الكارت', exact: true })
      .click()
    await expect(
      page.getByText('تم إلغاء الكارت. لن يتمكن من تسجيل الحضور مرة أخرى.', { exact: true }),
    ).toBeVisible()
    await expect(card).toHaveCount(0)
    expect(audit.cardWrites).toHaveLength(2)
    expect(audit.cardDirectoryReads.length).toBeGreaterThan(0)
    expect(audit.reads.some((url) => url.pathname === '/api/attendance/roster')).toBe(false)
    expect(audit.privateReads).toEqual([])
    expect(audit.blockedWrites).toEqual([])
  } finally {
    releasePhoto()
  }
})

test('an ID without a child photo shows an explicit placeholder and blocks printing until a photo is added', async ({
  page,
}) => {
  let active = false
  const audit = await fixtureAttendanceScan(page, {
    actor: 'manager',
    cardRead: (route) =>
      route.fulfill({
        json: {
          ...scanCardMetadata,
          photoAvailable: false,
          card: active ? { id: scanCardId, issuedAt: '2026-10-09T05:00:00.000Z' } : null,
        },
      }),
    cardWrite: (route) => {
      active = true
      return route.fulfill({
        json: {
          studentId: scanStudentId,
          token: scanToken,
          card: { id: scanCardId, issuedAt: '2026-10-09T05:00:00.000Z' },
        },
      })
    },
  })
  await page.goto('/app/attendance/cards')
  await page.getByLabel('الطالب', { exact: true }).selectOption(scanStudentId)
  const preview = page.getByRole('article', {
    name: `كارت الطالب ${scanResult.studentName}`,
    exact: true,
  })
  await expect(preview.getByText('صورة الطفل', { exact: true })).toBeVisible()
  await expect(preview.getByText('QR بعد إصدار الكارت', { exact: true })).toBeVisible()
  await expect(page.locator('[data-fk-attendance-card]')).toHaveCount(0)
  await expect(
    page.getByText('أضف صورة الطفل قبل طباعة الكارت. ستظهر بعد اكتمال فحص الصورة.', {
      exact: true,
    }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'إصدار كارت حضور', exact: true }).click()
  await expect(page.locator('[data-fk-attendance-card]')).toBeVisible()
  await expect(preview.getByText('صورة الطفل', { exact: true })).toBeVisible()
  await expect(
    preview.getByRole('img', { name: `صورة ${scanResult.studentName}`, exact: true }),
  ).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'طباعة الكارت', exact: true })).toBeDisabled()
  await expectCardQrDecodes(page, preview)
  expect(
    audit.reads.some((url) => /\/attendance\/cards\/students\/[^/]+\/photo$/.test(url.pathname)),
  ).toBe(false)
  expect(audit.privateReads).toEqual([])
  expect(audit.blockedWrites).toEqual([])
})

test('card directory paginates and finds a withdrawn child without a class so their old card can be revoked', async ({
  page,
}) => {
  const withdrawnStudentId = '00000000-0000-4000-8000-00000000eb09'
  const withdrawn = {
    ...scanDirectoryStudent,
    studentId: withdrawnStudentId,
    studentName: 'طالب منسحب بدون فصل',
    studentStatus: 'withdrawn',
    classId: null,
    className: null,
    classStatus: null,
  }
  let active = true
  const audit = await fixtureAttendanceScan(page, {
    actor: 'manager',
    classesRead: (route) => route.fulfill({ json: { items: [] } }),
    cardDirectoryRead: (route, url) =>
      route.fulfill({
        json:
          url.searchParams.has('cursor') || url.searchParams.get('q') === 'منسحب'
            ? { items: [withdrawn], nextCursor: null }
            : { items: [scanDirectoryStudent], nextCursor: 'withdrawn-page' },
      }),
    cardRead: (route) =>
      route.fulfill({
        json: {
          ...scanCardMetadata,
          ...withdrawn,
          photoAvailable: false,
          card: active ? { id: scanCardId, issuedAt: '2026-10-09T05:00:00.000Z' } : null,
        },
      }),
    cardWrite: (route, url) => {
      expect(url.pathname).toBe(`/api/attendance/cards/${scanCardId}/revoke`)
      active = false
      return route.fulfill({ json: { ok: true } })
    },
  })
  await page.goto('/app/attendance/cards')
  await page.getByRole('button', { name: 'عرض المزيد', exact: true }).click()
  await expect(page.getByText('تم تحميل 2 طالبًا', { exact: true })).toBeVisible()
  expect(
    audit.cardDirectoryReads.some((url) => url.searchParams.get('cursor') === 'withdrawn-page'),
  ).toBe(true)
  await page.getByLabel('بحث عن طالب', { exact: true }).fill('منسحب')
  await expect
    .poll(() => audit.cardDirectoryReads.some((url) => url.searchParams.get('q') === 'منسحب'))
    .toBe(true)
  await page.getByLabel('الطالب', { exact: true }).selectOption(withdrawnStudentId)
  await expect(
    page.getByRole('heading', { name: withdrawn.studentName, exact: true }),
  ).toBeVisible()
  await expect(
    page
      .getByRole('article', { name: `كارت الطالب ${withdrawn.studentName}`, exact: true })
      .getByText('بدون فصل', { exact: true }),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: 'إصدار كارت بديل', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'إلغاء الكارت', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: 'إلغاء الكارت', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'إلغاء الكارت', exact: true }).click()
  await expect(page.getByText('بدون كارت نشط', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'إصدار كارت حضور', exact: true })).toBeDisabled()
  expect(audit.cardWrites).toHaveLength(1)
  expect(audit.cardDirectoryReads.every((url) => !url.searchParams.has('classId'))).toBe(true)
  expect(audit.reads.some((url) => url.pathname === '/api/attendance/roster')).toBe(false)
  expect(audit.privateReads).toEqual([])
  expect(audit.blockedWrites).toEqual([])
})

test('a card directory permission failure hides the selected cached identity and card controls', async ({
  page,
}) => {
  let forbidden = false
  let active = false
  const audit = await fixtureAttendanceScan(page, {
    actor: 'manager',
    cardDirectoryRead: (route) =>
      forbidden
        ? route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
        : route.fulfill({ json: { items: [scanDirectoryStudent], nextCursor: null } }),
    cardRead: (route) =>
      route.fulfill({
        json: {
          ...scanCardMetadata,
          card: active ? { id: scanCardId, issuedAt: '2026-10-09T05:00:00.000Z' } : null,
        },
      }),
    cardWrite: (route) => {
      active = true
      return route.fulfill({
        json: {
          studentId: scanStudentId,
          token: scanToken,
          card: { id: scanCardId, issuedAt: '2026-10-09T05:00:00.000Z' },
        },
      })
    },
  })
  await page.goto('/app/attendance/cards')
  await page.getByLabel('الطالب', { exact: true }).selectOption(scanStudentId)
  await expect(page.getByRole('button', { name: 'إصدار كارت حضور', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: 'إصدار كارت حضور', exact: true }).click()
  await expect(page.locator('[data-fk-attendance-card]')).toBeVisible()
  forbidden = true
  await page.evaluate(() => {
    window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('online'))
  })
  await expect.poll(() => audit.cardDirectoryReads.length).toBeGreaterThan(1)
  await expect(page.getByRole('main').getByRole('alert')).toContainText('ليست لديك صلاحية')
  await expect(
    page.getByRole('heading', { name: scanResult.studentName, exact: true }),
  ).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'إصدار كارت حضور', exact: true })).toHaveCount(0)
  await expect(page.getByLabel('الطالب', { exact: true })).toBeDisabled()
  await expect(page.locator('[data-fk-attendance-card]')).toHaveCount(0)
  await expect(
    page.getByRole('img', { name: `صورة ${scanResult.studentName}`, exact: true }),
  ).toHaveCount(0)
  expect(audit.cardWrites).toHaveLength(1)
  expect(audit.privateReads).toEqual([])
})
