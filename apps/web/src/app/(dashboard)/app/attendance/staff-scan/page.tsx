'use client'

import {
  canOperation,
  staffAttendanceTokenSchema,
  type StaffAttendanceScanResult,
} from '@fk/shared'
import { Button, Input, Select, PageHeader } from '@fk/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Camera, CheckCircle2, Keyboard, Radio, ScanLine } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { api, ApiError, type Page } from '@/lib/api'
import { useBranch, type Branch } from '@/lib/branch'
import { useMe } from '@/lib/session'

type Mode = 'qr' | 'nfc' | 'usb'
type Direction = 'check_in' | 'check_out'
type Controls = { stop: () => void }
type NfcRecord = { recordType: string; data?: DataView; encoding?: string }
type NfcReader = {
  scan: (options: { signal: AbortSignal }) => Promise<void>
  onreading: ((event: { message: { records: NfcRecord[] } }) => void) | null
  onreadingerror: (() => void) | null
}
type NfcWindow = Window & { NDEFReader?: new () => NfcReader }
const subscribeCapabilities = () => () => undefined

function scanError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 403) return 'ليس لديك صلاحية مسح الموظفين في هذا الفرع. راجع مسؤول النظام.'
    if (error.status === 404) return 'الكارت غير صالح أو ملغي أو الموظف خارج نطاق الفرع.'
    if (error.status === 409 && error.message === 'Record an arrival before recording a departure')
      return 'لا يوجد حضور مسجل لهذا الموظف. سجل الحضور أولًا، ثم الانصراف.'
    if (error.status === 409)
      return 'توجد حركة تحتاج مراجعة: تأكد من الفرع ومن تسجيل الانصراف للحضور المفتوح.'
    if (error.status === 400 || error.status === 422)
      return 'استخدم كارت موظف صالحًا، وسجل الحضور قبل الانصراف.'
    return 'تعذر تأكيد الحركة. تحقق من الاتصال ثم أعد المسح.'
  }
  return 'تعذر الاتصال. لم نتأكد من التسجيل؛ أعد المسح عند عودة الاتصال.'
}

function movementTime(value: string | null, timezone: string) {
  return value
    ? new Intl.DateTimeFormat('ar-EG', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(value))
    : 'لم يسجل'
}

export default function StaffAttendanceScanPage() {
  const me = useMe()
  const allowed =
    ((me.role === 'super_admin' || me.role === 'branch_manager') &&
      me.permissions.includes('attendance') &&
      me.permissions.includes('attendance.read') &&
      me.permissions.includes('attendance.write')) ||
    (me.role === 'custom_staff' &&
      me.scopeMode === 'branches' &&
      canOperation(me.role, me.permissions, 'attendance.staff.scan'))
  const { defaultBranchId } = useBranch()
  const [chosenBranch, setChosenBranch] = useState('')
  const [mode, setMode] = useState<Mode>('qr')
  const [direction, setDirection] = useState<Direction>('check_in')
  const actorScope = JSON.stringify([
    me.id,
    me.role,
    me.customRoleId,
    me.scopeMode,
    me.permissions,
    me.branchIds,
  ])
  const branches = useQuery({
    queryKey: ['staff-scan-branches', actorScope],
    queryFn: ({ signal }) => api<Page<Branch>>('/branches', { signal }),
    enabled: allowed,
    staleTime: 0,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  })
  const options =
    branches.isSuccess && !branches.isError && !branches.isPaused
      ? branches.data.items.filter((branch) => branch.status === 'active')
      : []
  const selected = chosenBranch || defaultBranchId || ''
  const ready =
    branches.isSuccess &&
    !branches.isError &&
    !branches.isPaused &&
    options.some((branch) => branch.id === selected)
  const scope = JSON.stringify([actorScope, selected, mode, direction])
  return (
    <div className="space-y-5">
      <PageHeader
        title="حضور وانصراف الموظفين"
        description="اختر الفرع واتجاه الحركة، ثم امسح كارت الموظف. وقت التسجيل يصدر من الخادم."
      />
      <div className="flex flex-wrap gap-4 text-sm text-link underline">
        <Link href="/app/attendance">كشف الحضور</Link>
        <Link href="/app/attendance/staff-movements">سجل حركات الموظفين</Link>
        {(me.role === 'super_admin' || me.role === 'branch_manager') && (
          <Link href="/app/attendance/staff-cards">كروت الموظفين</Link>
        )}
      </div>
      {!allowed ? (
        <p role="alert" className="rounded-xl border border-danger/30 bg-danger/5 p-5">
          ليس لديك صلاحية تسجيل حركات الموظفين بالمسح.
        </p>
      ) : (
        <>
          <div className="grid gap-4 rounded-2xl border border-line bg-surface p-5 sm:grid-cols-3">
            <label className="space-y-2 text-sm">
              <span>فرع تسجيل الحركة</span>
              <Select value={selected} onChange={(event) => setChosenBranch(event.target.value)}>
                <option value="">اختر الفرع</option>
                {selected && !options.some((branch) => branch.id === selected) && (
                  <option value={selected}>الفرع المحدد غير متاح حاليًا</option>
                )}
                {options.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </Select>
            </label>
            <label className="space-y-2 text-sm">
              <span>اتجاه الحركة</span>
              <Select
                value={direction}
                onChange={(event) => setDirection(event.target.value as Direction)}
              >
                <option value="check_in">حضور</option>
                <option value="check_out">انصراف</option>
              </Select>
            </label>
            <label className="space-y-2 text-sm">
              <span>طريقة المسح</span>
              <Select value={mode} onChange={(event) => setMode(event.target.value as Mode)}>
                <option value="qr">QR بالكاميرا</option>
                <option value="nfc">NFC بالجهاز</option>
                <option value="usb">قارئ خارجي أو إدخال الكود</option>
              </Select>
            </label>
          </div>
          <p
            className="rounded-xl border border-primary/30 bg-primary/5 p-4 font-bold"
            role="status"
          >
            وضع المسح الحالي: {direction === 'check_in' ? 'حضور' : 'انصراف'}
          </p>
          {branches.isError && (
            <p role="alert" className="text-sm text-danger">
              تعذر تحديث الفروع.{' '}
              <button className="underline" onClick={() => void branches.refetch()}>
                إعادة المحاولة
              </button>
            </p>
          )}
          {ready ? (
            <Scanner key={scope} mode={mode} direction={direction} branchId={selected} />
          ) : (
            <p className="rounded-xl border border-line bg-surface p-5 text-sm text-muted">
              اختر فرعًا متاحًا لبدء المسح.
            </p>
          )}
          <p className="text-sm leading-7 text-muted">
            تكرار المسح يحافظ على الحركة الأولى ولا يغير الاتجاه. يدعم السجل فترة حضور واحدة في
            اليوم، ويحتفظ الانصراف بعد منتصف الليل بيوم الحضور الأصلي. الحركات الناقصة تحتاج مراجعة
            ولا تنشئ خصمًا.
          </p>
        </>
      )}
    </div>
  )
}

function Scanner({
  mode,
  direction,
  branchId,
}: {
  mode: Mode
  direction: Direction
  branchId: string
}) {
  const client = useQueryClient()
  const video = useRef<HTMLVideoElement>(null)
  const controls = useRef<Controls | null>(null)
  const nfcAbort = useRef<AbortController | null>(null)
  const generation = useRef(0)
  const mounted = useRef(true)
  const busy = useRef(false)
  const lastScan = useRef({ token: '', time: 0 })
  const [running, setRunning] = useState(false)
  const [starting, setStarting] = useState(false)
  const [pending, setPending] = useState(false)
  const [token, setToken] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState<StaffAttendanceScanResult | null>(null)
  const secure = useSyncExternalStore(
    subscribeCapabilities,
    () => window.isSecureContext,
    () => null,
  )
  const nfcSupported = useSyncExternalStore(
    subscribeCapabilities,
    () => Boolean((window as NfcWindow).NDEFReader),
    () => false,
  )
  const stop = () => {
    generation.current += 1
    controls.current?.stop()
    controls.current = null
    nfcAbort.current?.abort()
    nfcAbort.current = null
    const stream = video.current?.srcObject
    if (stream instanceof MediaStream) stream.getTracks().forEach((track) => track.stop())
    if (video.current) video.current.srcObject = null
    if (mounted.current) {
      setRunning(false)
      setStarting(false)
    }
  }
  useEffect(() => {
    mounted.current = true
    const pause = () => {
      if (document.hidden) stop()
    }
    window.addEventListener('pagehide', stop)
    document.addEventListener('visibilitychange', pause)
    return () => {
      mounted.current = false
      stop()
      window.removeEventListener('pagehide', stop)
      document.removeEventListener('visibilitychange', pause)
    }
    // The keyed scanner has immutable actor/scope/mode for its entire lifetime.
  }, [])
  async function record(raw: string) {
    const parsed = staffAttendanceTokenSchema.safeParse(raw.trim())
    if (!parsed.success) {
      setError('استخدم كارت موظف صادرًا من النظام. كارت الطالب ورقم الموظف وحدهما لا يسجلان حركة.')
      return
    }
    if (
      busy.current ||
      (lastScan.current.token === parsed.data && Date.now() - lastScan.current.time < 3000)
    )
      return
    busy.current = true
    lastScan.current = { token: parsed.data, time: Date.now() }
    setPending(true)
    setError('')
    setResult(null)
    try {
      // Explicit direction and branch remain immutable for this keyed reader.
      const data = await api<StaffAttendanceScanResult>('/attendance/staff/scan', {
        method: 'POST',
        body: { token: parsed.data, source: mode, direction, branchId },
      })
      if (!mounted.current) return
      setResult(data)
      setToken('')
      void client.invalidateQueries({ queryKey: ['staff-attendance-movements'] })
    } catch (cause) {
      if (mounted.current) {
        setError(scanError(cause))
        if (cause instanceof ApiError && cause.status === 403) stop()
      }
    } finally {
      busy.current = false
      if (mounted.current) setPending(false)
    }
  }
  async function startCamera() {
    stop()
    setError('')
    setStarting(true)
    const request = generation.current
    try {
      const { BrowserQRCodeReader } = await import('@zxing/browser')
      if (!mounted.current || request !== generation.current) return
      const reader = new BrowserQRCodeReader(undefined, {
        delayBetweenScanAttempts: 250,
        delayBetweenScanSuccess: 700,
      })
      const active = await reader.decodeFromConstraints(
        { audio: false, video: { facingMode: { ideal: 'environment' } } },
        video.current!,
        (decoded) => {
          if (decoded && mounted.current && request === generation.current)
            void record(decoded.getText())
        },
      )
      if (!mounted.current || request !== generation.current) {
        active.stop()
        return
      }
      controls.current = active
      setRunning(true)
    } catch (cause) {
      if (mounted.current && request === generation.current) {
        stop()
        setError(
          cause instanceof DOMException && cause.name === 'NotAllowedError'
            ? 'السماح بالكاميرا مطلوب. افتح إذن الكاميرا ثم حاول مجددًا.'
            : 'تعذر تشغيل الكاميرا. تحقق من توفرها وإذن استخدامها، أو استخدم قارئًا خارجيًا.',
        )
      }
    } finally {
      if (mounted.current && request === generation.current) setStarting(false)
    }
  }
  async function startNfc() {
    stop()
    setError('')
    setStarting(true)
    const Reader = (window as NfcWindow).NDEFReader
    if (!Reader) {
      setStarting(false)
      setError('قراءة NFC من المتصفح غير متاحة على هذا الجهاز. استخدم QR أو قارئًا خارجيًا.')
      return
    }
    const reader = new Reader()
    const controller = new AbortController()
    nfcAbort.current = controller
    reader.onreading = (event) => {
      if (controller.signal.aborted || !mounted.current) return
      const codes = event.message.records
        .filter((item) => item.recordType === 'text' && item.data)
        .map((item) => new TextDecoder(item.encoding || 'utf-8').decode(item.data))
      const code = codes.find((item) => staffAttendanceTokenSchema.safeParse(item).success)
      if (code) void record(code)
      else setError('البطاقة لا تحمل كود حضور صالحًا. اطلب تجهيزها من إدارة كروت الموظفين.')
    }
    reader.onreadingerror = () => {
      if (mounted.current && !controller.signal.aborted)
        setError('تعذرت قراءة البطاقة. قرّبها مرة أخرى.')
    }
    try {
      await reader.scan({ signal: controller.signal })
      if (!controller.signal.aborted && mounted.current) setRunning(true)
    } catch {
      if (!controller.signal.aborted && mounted.current)
        setError('تعذر تشغيل NFC. تحقق من الإذن ومن تشغيل NFC بالجهاز.')
    } finally {
      if (!controller.signal.aborted && mounted.current) setStarting(false)
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    void record(token)
  }
  const time = result
    ? movementTime(direction === 'check_in' ? result.checkIn : result.checkOut, result.timezone)
    : '—'
  return (
    <div className="space-y-5">
      <section
        className="rounded-2xl border border-line bg-surface p-5 sm:p-6"
        aria-label="ماسح الحضور"
      >
        <div className="mb-4 flex items-center gap-3">
          <span className="rounded-xl bg-primary/10 p-3 text-primary">
            {mode === 'qr' ? (
              <Camera aria-hidden />
            ) : mode === 'nfc' ? (
              <Radio aria-hidden />
            ) : (
              <Keyboard aria-hidden />
            )}
          </span>
          <div>
            <h2 className="font-bold">
              {mode === 'qr'
                ? 'قراءة كارت QR'
                : mode === 'nfc'
                  ? 'قراءة كارت NFC'
                  : 'قراءة الكود من قارئ خارجي'}
            </h2>
            <p className="mt-1 text-sm text-muted">النتيجة تظهر بعد تأكيد التسجيل من الخادم.</p>
          </div>
        </div>
        {mode === 'qr' && (
          <div className="relative mb-4 overflow-hidden rounded-xl bg-brand-navy">
            <video
              ref={video}
              className="mx-auto aspect-video max-h-80 w-full object-contain"
              playsInline
              muted
              aria-label="معاينة كاميرا QR"
            />
            <ScanLine
              className="pointer-events-none absolute inset-0 m-auto size-24 text-white/40"
              aria-hidden
            />
          </div>
        )}
        {mode !== 'usb' && (
          <div className="flex flex-wrap gap-3">
            <Button
              onClick={() => void (mode === 'qr' ? startCamera() : startNfc())}
              disabled={starting || running || secure !== true || (mode === 'nfc' && !nfcSupported)}
            >
              {starting ? 'جارٍ التشغيل…' : mode === 'qr' ? 'تشغيل الكاميرا' : 'تشغيل NFC'}
            </Button>
            <Button variant="secondary" onClick={stop} disabled={!starting && !running}>
              إيقاف المسح
            </Button>
          </div>
        )}
        {mode === 'usb' && (
          <form onSubmit={submit} className="space-y-3">
            <label className="block space-y-2 text-sm">
              <span>كود الكارت</span>
              <Input
                value={token}
                onChange={(event) => setToken(event.target.value)}
                autoComplete="off"
                spellCheck={false}
                dir="ltr"
                placeholder="fk-staff-attendance:v1:…"
                disabled={pending}
              />
            </label>
            <Button type="submit" disabled={pending || !token.trim()}>
              {direction === 'check_in' ? 'تسجيل الحضور' : 'تسجيل الانصراف'}
            </Button>
            <p className="text-sm leading-6 text-muted">
              يدعم القارئ الذي يكتب كود الكارت كلوحة مفاتيح ويرسل Enter. توصيل قارئ UID فقط يحتاج
              إعدادًا حسب طراز الجهاز.
            </p>
          </form>
        )}
        {secure === false && mode !== 'usb' && (
          <p role="alert" className="mt-4 text-sm text-danger">
            الكاميرا وNFC يحتاجان HTTPS أو localhost على نفس الجهاز. عنوان الكمبيوتر المحلي عبر HTTP
            لا يفعّلهما على الهاتف.
          </p>
        )}
        {mode === 'nfc' && !nfcSupported && secure !== null && (
          <p className="mt-4 text-sm leading-6 text-muted">
            NFC المباشر متاح للأجهزة والمتصفحات المدعومة، مثل Android مع Chrome وبطاقات NDEF. على
            iPhone استخدم QR.
          </p>
        )}
        <p role="status" className="mt-4 text-sm text-muted">
          {pending
            ? 'جارٍ تأكيد تسجيل الحركة…'
            : running
              ? 'المسح يعمل — قرّب الكارت'
              : 'المسح متوقف'}
        </p>
      </section>
      {error && (
        <p role="alert" className="rounded-xl border border-danger/30 bg-danger/5 p-4 text-danger">
          {error}
        </p>
      )}
      {result && (
        <section
          aria-live="polite"
          className="rounded-2xl border border-success/30 bg-success/5 p-6"
        >
          <div className="flex items-center gap-2 font-bold text-success">
            <CheckCircle2 aria-hidden />
            {result.outcome === 'recorded'
              ? direction === 'check_in'
                ? 'تم تسجيل الحضور'
                : 'تم تسجيل الانصراف'
              : 'الحركة مسجلة بالفعل — تم الاحتفاظ بالتسجيل الأول'}
          </div>
          <p className="mt-4 text-xl font-bold">{result.userName}</p>
          <p className="mt-3 text-sm">
            يوم الحضور: <span dir="ltr">{result.workDate}</span> · وقت التسجيل: {time}
          </p>
          <p className="mt-2 text-sm">
            الحضور: {movementTime(result.checkIn, result.timezone)} · الانصراف:{' '}
            {movementTime(result.checkOut, result.timezone)}
          </p>
          <p className="mt-1 text-xs text-muted">
            توقيت المؤسسة: {result.timezone || 'Africa/Cairo'}
          </p>
        </section>
      )}
    </div>
  )
}
