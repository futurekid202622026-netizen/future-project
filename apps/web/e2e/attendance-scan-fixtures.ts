import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import type { AttendanceScanResult } from '@fk/shared'
import QRCode from 'qrcode'
import { expect, type Locator, type Page, type Request, type Route } from './fixtures'
import { accounts, signIn } from './helpers'

export const scanBranchId = '00000000-0000-4000-8000-00000000eb01'
export const scanClassId = '00000000-0000-4000-8000-00000000eb02'
export const scanSecondClassId = '00000000-0000-4000-8000-00000000eb03'
export const scanStudentId = '00000000-0000-4000-8000-00000000eb04'
// Synthetic credential, deliberately unrelated to a real student's identifier.
export const scanToken = `fk-attendance:v1:${'A'.repeat(43)}`
export const scanCardId = '00000000-0000-4000-8000-00000000eb05'
export const scanBranchName = 'فرع اختبار المسح'
export const scanEducationStageName = 'KG1'
export const scanResult: AttendanceScanResult = {
  outcome: 'recorded',
  date: '2026-10-09',
  timezone: 'Africa/Cairo',
  studentId: scanStudentId,
  studentName: 'طالب اختبار المسح',
  classId: scanClassId,
  className: 'فصل اختبار المسح',
  branchId: scanBranchId,
  attendance: {
    id: '00000000-0000-4000-8000-00000000eb06',
    status: 'present',
    checkIn: '2026-10-09T05:12:00.000Z',
    checkOut: null,
  },
}
export const scanClasses = [
  { id: scanClassId, branchId: scanBranchId, name: scanResult.className, status: 'active' },
  { id: scanSecondClassId, branchId: scanBranchId, name: 'الفصل الثاني للتحقق', status: 'active' },
]
export const scanDirectoryStudent = {
  studentId: scanStudentId,
  studentName: scanResult.studentName,
  studentStatus: 'active',
  branchId: scanBranchId,
  branchName: scanBranchName,
  educationStageName: scanEducationStageName,
  classId: scanClassId,
  className: scanResult.className,
  classStatus: 'active',
  card: null,
}

export const scanCardMetadata = {
  studentId: scanStudentId,
  studentName: scanResult.studentName,
  branchId: scanBranchId,
  branchName: scanBranchName,
  classId: scanClassId,
  className: scanResult.className,
  educationStageName: scanEducationStageName,
  photoAvailable: true,
  card: null,
}

// A synthetic portrait-shaped raster verifies image loading without using a child's photo.
export const scanPhoto = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAGCAYAAADkOT91AAAAJUlEQVR4AWP8UODwnwEJMDGgASYGNMCitvk/AzJgYkADTAxoAABhjASFIbCdQgAAAABJRU5ErkJggg==',
  'base64',
)

type Handler = (route: Route, url: URL) => Promise<void>

/**
 * Genuine teacher authentication, synthetic presentation DTOs and role controls.
 * Every non-authentication write is intercepted, so these tests never modify children.
 * Backend scope, duplicate and credential authority are covered by API/DB tests.
 */
export async function fixtureAttendanceScan(
  page: Page,
  options: {
    actor?: 'teacher' | 'scan-only' | 'read-only' | 'manager'
    classesRead?: Handler
    scanWrite?: Handler
    cardDirectoryRead?: Handler
    cardRead?: Handler
    cardPhotoRead?: Handler
    cardWrite?: Handler
  } = {},
) {
  const reads: URL[] = []
  const scans: Request[] = []
  const cardWrites: Request[] = []
  const blockedWrites: string[] = []
  const privateReads: string[] = []
  const classReads: URL[] = []
  const cardDirectoryReads: URL[] = []
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.pathname === '/api/auth/me') {
      const response = await route.fetch()
      const me = (await response.json()) as { role: string; permissions: string[] }
      expect(me.role).toBe('teacher')
      const actor = options.actor ?? 'teacher'
      return route.fulfill({
        json: {
          ...me,
          name: 'موظف اختبار المسح',
          branchIds: [scanBranchId],
          classIds: [scanClassId, scanSecondClassId],
          ...(actor === 'manager'
            ? {
                role: 'branch_manager',
                customRoleId: null,
                permissions: ['dashboard', 'classes', 'attendance'],
              }
            : actor === 'scan-only' || actor === 'read-only'
              ? {
                  role: 'custom_staff',
                  customRoleId: '00000000-0000-4000-8000-00000000eb07',
                  customRoleName: 'استقبال اختبار المسح',
                  scopeMode: 'classes',
                  permissions: [
                    'dashboard',
                    'classes',
                    'classes.read',
                    ...(actor === 'scan-only' ? ['attendance', 'attendance.scan'] : []),
                  ],
                }
              : {}),
        },
      })
    }
    if (url.pathname.startsWith('/api/auth/')) return route.continue()
    if (request.method() !== 'GET') {
      if (url.pathname === '/api/attendance/scan' && request.method() === 'POST') {
        scans.push(request)
        return options.scanWrite
          ? options.scanWrite(route, url)
          : route.fulfill({
              json: {
                ...scanResult,
                outcome: scans.length === 1 ? 'recorded' : 'already_recorded',
              },
            })
      }
      if (/^\/api\/attendance\/cards\//.test(url.pathname)) {
        cardWrites.push(request)
        return options.cardWrite
          ? options.cardWrite(route, url)
          : route.fulfill({ status: 500, json: { error: { code: 'INTERNAL' } } })
      }
      blockedWrites.push(url.pathname)
      return route.fulfill({ status: 500, json: { error: { code: 'INTERNAL' } } })
    }
    reads.push(url)
    if (/^\/api\/(?:students|finance)(?:\/|$)/.test(url.pathname)) {
      privateReads.push(url.pathname)
      return route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
    }
    if (url.pathname === '/api/branches')
      return route.fulfill({
        json: {
          items: [
            { id: scanBranchId, name: scanBranchName, status: 'active' },
            {
              id: '00000000-0000-4000-8000-00000000eb08',
              name: 'فرع الاختبار الآخر',
              status: 'active',
            },
          ],
        },
      })
    if (url.pathname === '/api/classes') {
      classReads.push(url)
      return options.classesRead
        ? options.classesRead(route, url)
        : route.fulfill({ json: { items: scanClasses } })
    }
    if (url.pathname === '/api/education-stages') return route.fulfill({ json: { items: [] } })
    if (url.pathname === '/api/attendance/roster')
      return route.fulfill({
        json: {
          classId: scanClassId,
          date: scanResult.date,
          roster: [
            { studentId: scanStudentId, studentName: scanResult.studentName, attendance: null },
          ],
        },
      })
    if (url.pathname === '/api/attendance/cards') {
      cardDirectoryReads.push(url)
      return options.cardDirectoryRead
        ? options.cardDirectoryRead(route, url)
        : route.fulfill({ json: { items: [scanDirectoryStudent], nextCursor: null } })
    }
    if (/^\/api\/attendance\/cards\/students\/[^/]+\/photo$/.test(url.pathname))
      return options.cardPhotoRead
        ? options.cardPhotoRead(route, url)
        : route.fulfill({
            contentType: 'image/png',
            headers: { 'Cache-Control': 'no-store' },
            body: scanPhoto,
          })
    if (/^\/api\/attendance\/cards\/students\//.test(url.pathname))
      return options.cardRead
        ? options.cardRead(route, url)
        : route.fulfill({ json: scanCardMetadata })
    if (url.pathname.startsWith('/api/attendance/'))
      return route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
    return route.continue()
  })
  await signIn(page, accounts.teacher, /\/app$/)
  return { reads, scans, cardWrites, blockedWrites, privateReads, classReads, cardDirectoryReads }
}

export async function switchToUsb(page: Page) {
  await page.getByRole('combobox', { name: 'طريقة المسح', exact: true }).selectOption('usb')
  await expect(page.getByLabel('كود الكارت', { exact: true })).toBeVisible()
}

export async function submitCard(page: Page, token = scanToken) {
  await page.getByLabel('كود الكارت', { exact: true }).fill(token)
  await page.getByRole('button', { name: 'تسجيل الوصول', exact: true }).click()
}

type CameraState = { requested: number; tracks: MediaStreamTrack[] }
type CameraWindow = Window & { scanCamera: CameraState }

/** Generates a real QR image and lets the installed ZXing decoder read a real video stream. */
export async function installQrCamera(page: Page, token = scanToken) {
  const qr = await QRCode.toDataURL(token, { width: 640, margin: 4, errorCorrectionLevel: 'M' })
  await page.addInitScript((dataUrl) => {
    const state: CameraState = { requested: 0, tracks: [] }
    ;(window as unknown as CameraWindow).scanCamera = state
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      value: async () => {
        state.requested += 1
        const canvas = document.createElement('canvas')
        canvas.width = 800
        canvas.height = 800
        const context = canvas.getContext('2d')!
        const image = new Image()
        image.src = dataUrl
        await image.decode()
        const draw = () => {
          context.fillStyle = 'white'
          context.fillRect(0, 0, 800, 800)
          context.drawImage(image, 80, 80, 640, 640)
        }
        draw()
        const stream = canvas.captureStream(15)
        const timer = window.setInterval(draw, 60)
        for (const track of stream.getTracks()) {
          state.tracks.push(track)
          const stop = track.stop.bind(track)
          track.stop = () => {
            window.clearInterval(timer)
            stop()
          }
        }
        return stream
      },
    })
  }, qr)
}

export async function cameraState(page: Page) {
  return page.evaluate(() => {
    const state = (window as unknown as CameraWindow).scanCamera
    return { requested: state.requested, states: state.tracks.map((track) => track.readyState) }
  })
}

type NfcTestReader = {
  onreading:
    | ((event: {
        message: { records: { recordType: string; data: DataView; encoding: string }[] }
      }) => void)
    | null
  onreadingerror: (() => void) | null
  scan: (options: { signal: AbortSignal }) => Promise<void>
}
type NfcState = { starts: number; aborts: number; reader: NfcTestReader | null }
type NfcTestWindow = Window & { NDEFReader: new () => NfcTestReader; scanNfc: NfcState }

/** Tests Web NFC browser event wiring and abort behavior; this is not a physical NFC test. */
export async function installNfcShim(page: Page) {
  await page.addInitScript(() => {
    const state: NfcState = { starts: 0, aborts: 0, reader: null }
    ;(window as unknown as NfcTestWindow).scanNfc = state
    ;(window as unknown as NfcTestWindow).NDEFReader = class implements NfcTestReader {
      onreading: NfcTestReader['onreading'] = null
      onreadingerror: NfcTestReader['onreadingerror'] = null
      async scan({ signal }: { signal: AbortSignal }) {
        state.starts += 1
        state.reader = this
        signal.addEventListener(
          'abort',
          () => {
            state.aborts += 1
          },
          { once: true },
        )
      }
    }
  })
}

export async function nfcRead(page: Page, text: string, recordType = 'text') {
  await page.evaluate(
    ({ value, type }) => {
      const bytes = new TextEncoder().encode(value)
      ;(window as unknown as NfcTestWindow).scanNfc.reader?.onreading?.({
        message: {
          records: [{ recordType: type, data: new DataView(bytes.buffer), encoding: 'utf-8' }],
        },
      })
    },
    { value: text, type: recordType },
  )
}

export async function nfcState(page: Page) {
  return page.evaluate(() => {
    const { starts, aborts } = (window as unknown as NfcTestWindow).scanNfc
    return { starts, aborts }
  })
}

export async function attendanceScanScreenshot(page: Page, name: string) {
  const directory = path.resolve(import.meta.dirname, '../../../.data/qa/attendance-scan')
  mkdirSync(directory, { recursive: true })
  await page.screenshot({ path: path.join(directory, name), fullPage: true })
}

export async function noScanOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
}

/** Measure the finished card as the browser will print it, rather than its CSS declaration. */
export async function expectCr80PrintSize(page: Page, card: Locator, expectedToken = scanToken) {
  await page.emulateMedia({ media: 'print' })
  try {
    const bounds = await card.boundingBox()
    expect(bounds).not.toBeNull()
    expect(bounds!.width).toBeCloseTo((85.6 / 25.4) * 96, 0)
    expect(bounds!.height).toBeCloseTo((53.98 / 25.4) * 96, 0)
    await noIdCardContentOverflow(card)
    await expectCardQrDecodes(page, card, 300, expectedToken)
  } finally {
    await page.emulateMedia({ media: 'screen' })
  }
}

export async function noIdCardContentOverflow(card: Locator) {
  const overflow = await card.evaluate((element) => {
    const bounds = element.getBoundingClientRect()
    return [...element.querySelectorAll('img,p,dd,dt')]
      .filter((child) => {
        const inner = child.getBoundingClientRect()
        return (
          inner.left < bounds.left - 1 ||
          inner.right > bounds.right + 1 ||
          inner.top < bounds.top - 1 ||
          inner.bottom > bounds.bottom + 1 ||
          child.scrollWidth > child.clientWidth + 1 ||
          child.scrollHeight > child.clientHeight + 1
        )
      })
      .map((child) => {
        const inner = child.getBoundingClientRect()
        return {
          tag: child.tagName,
          text: child.textContent,
          display: getComputedStyle(child).display,
          bounds: inner.toJSON(),
          card: bounds.toJSON(),
          client: { width: child.clientWidth, height: child.clientHeight },
          scroll: { width: child.scrollWidth, height: child.scrollHeight },
        }
      })
  })
  expect(overflow).toEqual([])
}

/** Decode at the display's pixel density, or at a specified printer DPI after print layout. */
export async function expectCardQrDecodes(
  page: Page,
  card: Locator,
  printDpi?: number,
  expectedToken = scanToken,
) {
  const require = createRequire(import.meta.url)
  const bundle = path.resolve(
    path.dirname(require.resolve('@zxing/browser')),
    '../umd/zxing-browser.min.js',
  )
  await page.evaluate(readFileSync(bundle, 'utf8'))
  const result = await card
    .getByRole('img', { name: /^رمز QR لحضور(?: وانصراف)? / })
    .evaluate(async (element, dpi) => {
      const image = element as HTMLImageElement
      await image.decode()
      const bounds = image.getBoundingClientRect()
      // CSS pixels are logical units. A Pixel 7 renders 2.625 device pixels per CSS pixel;
      // printed CSS dimensions use 96 units per inch, independently of the display density.
      const density = dpi === undefined ? window.devicePixelRatio : dpi / 96
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(bounds.width * density)
      canvas.height = Math.round(bounds.height * density)
      canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
      const metrics = {
        cssWidth: bounds.width,
        cssHeight: bounds.height,
        devicePixelRatio: window.devicePixelRatio,
        printDpi: dpi ?? null,
        canvasWidth: canvas.width,
        canvasHeight: canvas.height,
      }
      const decoder = (
        window as unknown as {
          ZXingBrowser: {
            BrowserQRCodeReader: new () => {
              decodeFromCanvas: (canvas: HTMLCanvasElement) => { getText: () => string }
            }
          }
        }
      ).ZXingBrowser
      try {
        return {
          value: new decoder.BrowserQRCodeReader().decodeFromCanvas(canvas).getText(),
          error: null,
          metrics,
        }
      } catch (error) {
        return {
          value: null,
          error: error instanceof Error ? error.message : String(error),
          metrics,
        }
      }
    }, printDpi)
  expect(result.error, JSON.stringify(result.metrics)).toBeNull()
  expect(result.value).toBe(expectedToken)
}
