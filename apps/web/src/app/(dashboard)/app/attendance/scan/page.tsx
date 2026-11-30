'use client'

import {
  attendanceTokenSchema,
  canOperation,
  canResource,
  type AttendanceScanResult,
} from '@fk/shared'
import { Button, Input, Select, PageHeader } from '@fk/ui'
import { useQueryClient } from '@tanstack/react-query'
import { Camera, CheckCircle2, Keyboard, Radio, ScanLine } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { api, ApiError } from '@/lib/api'
import { useBranch } from '@/lib/branch'
import { useClasses, useClassLabel } from '@/lib/hooks'
import { useMe } from '@/lib/session'
import { ATTENDANCE_LABELS } from '@/lib/format'

type Mode = 'qr' | 'nfc' | 'usb'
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
    if (error.status === 403) return 'لا تملك صلاحية التحضير لهذا الطالب. راجع مسؤول النظام.'
    if (error.status === 404) return 'الكارت غير صالح أو ملغي أو خارج نطاق صلاحياتك.'
    if (error.status === 409) return 'سجل الطالب اليوم مرتبط بفصل آخر. اطلب من المدير مراجعة الكشف.'
    if (error.status === 400 || error.status === 422)
      return 'الكود لا يطابق الفصل المحدد أو ليس كارت حضور صالحًا.'
    return 'تعذر تسجيل الوصول. أعد المسح بعد التحقق من الاتصال.'
  }
  return 'تعذر الاتصال. لم نتأكد من تسجيل الوصول؛ أعد المسح عند عودة الاتصال.'
}

export default function AttendanceScanPage() {
  const me = useMe()
  const allowed =
    me.role === 'custom_staff'
      ? canOperation(me.role, me.permissions, 'attendance.scan')
      : canResource(me.role, me.permissions, 'attendance', 'write')
  const { branchId } = useBranch()
  const classes = useClasses(branchId, allowed)
  const classLabel = useClassLabel()
  const [classId, setClassId] = useState('')
  const [mode, setMode] = useState<Mode>('qr')
  const options = !classes.isError && !classes.isPaused ? (classes.data ?? []) : []
  const selected = classId
  const classUnavailable = Boolean(selected) && !options.some((item) => item.id === selected)
  const scanBlocked = classes.isPending || classes.isError || classes.isPaused || classUnavailable
  const scope = JSON.stringify([
    me.id,
    me.role,
    me.customRoleId,
    me.permissions,
    me.branchIds,
    me.classIds,
    branchId,
    selected,
    mode,
  ])
  return (
    <div className="space-y-5">
      <PageHeader
        title="تسجيل وصول الطلاب"
        description="امسح كارت الطالب لتسجيل الوصول بوقت الخادم. المسح المتكرر يحافظ على التسجيل الأول."
      />
      <Link href="/app/attendance" className="text-sm text-primary underline">
        الرجوع إلى كشف الحضور
      </Link>
      {!allowed ? (
        <p role="alert" className="rounded-xl border border-danger/30 bg-danger/5 p-5">
          ليس لديك صلاحية تسجيل الوصول بالمسح.
        </p>
      ) : (
        <>
          <div className="grid gap-4 rounded-2xl border border-line bg-surface p-5 sm:grid-cols-2">
            <label className="space-y-2 text-sm">
              <span>الفصل للتحقق — اختياري</span>
              <Select
                value={selected}
                onChange={(event) => setClassId(event.target.value)}
                disabled={classes.isError || classes.isPaused}
              >
                <option value="">كل الفصول المسموح بها</option>
                {classUnavailable && <option value={selected}>الفصل المحدد غير متاح حاليًا</option>}
                {options.map((item) => (
                  <option key={item.id} value={item.id}>
                    {classLabel(item)}
                  </option>
                ))}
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
          {classes.isError && (
            <p role="alert" className="text-sm text-danger">
              تعذر تحديث الفصول.{' '}
              <button type="button" className="underline" onClick={() => void classes.refetch()}>
                إعادة المحاولة
              </button>
            </p>
          )}
          {scanBlocked ? (
            <p
              role="status"
              className="rounded-xl border border-border bg-surface p-5 text-sm text-muted"
            >
              المسح متوقف حتى تتحدث قائمة الفصول. اختر فصلًا متاحًا أو أزل فلتر الفصل بنفسك.
            </p>
          ) : (
            <Scanner key={scope} mode={mode} classId={selected || undefined} branchId={branchId} />
          )}
          <p className="text-sm leading-7 text-muted">
            هذه الشاشة لتسجيل الوصول فقط. انصراف الطالب واستلامه يحتاجان إجراءً منفصلًا. الكارت يحدد
            سجل الطالب؛ تحقق من الطفل عند الاستقبال.
          </p>
        </>
      )}
    </div>
  )
}

function Scanner({
  mode,
  classId,
  branchId,
}: {
  mode: Mode
  classId?: string
  branchId: string | null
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
  const [result, setResult] = useState<AttendanceScanResult | null>(null)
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
    const parsed = attendanceTokenSchema.safeParse(raw.trim())
    if (!parsed.success) {
      setError('استخدم كارت حضور صادرًا من النظام. رقم الطالب وحده ليس كود حضور.')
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
      // Scope enforcement belongs to the API; no child profile is requested here.
      const data = await api<AttendanceScanResult>('/attendance/scan', {
        method: 'POST',
        body: { token: parsed.data, source: mode, classId, ...(branchId ? { branchId } : {}) },
      })
      if (!mounted.current) return
      setResult(data)
      setToken('')
      void client.invalidateQueries({ queryKey: ['roster'] })
      void client.invalidateQueries({ queryKey: ['dashboard'] })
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
      const code = codes.find((item) => attendanceTokenSchema.safeParse(item).success)
      if (code) void record(code)
      else setError('البطاقة لا تحمل كود حضور صالحًا. اطلب تجهيزها من إدارة كروت الطلاب.')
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
  const time = result?.attendance.checkIn
    ? new Intl.DateTimeFormat('ar-EG', {
        timeZone: result.timezone || 'Africa/Cairo',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(result.attendance.checkIn))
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
                placeholder="fk-attendance:v1:…"
                disabled={pending}
              />
            </label>
            <Button type="submit" disabled={pending || !token.trim()}>
              تسجيل الوصول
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
            ? 'جارٍ تأكيد تسجيل الوصول…'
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
            {result.outcome === 'recorded' ? 'تم تسجيل الوصول' : 'الوصول مسجل بالفعل'}
          </div>
          <p className="mt-4 text-xl font-bold">{result.studentName}</p>
          <p className="mt-2">{result.className}</p>
          <p className="mt-2 text-sm">الحالة: {ATTENDANCE_LABELS[result.attendance.status]}</p>
          <p className="mt-3 text-sm">
            تاريخ التسجيل: <span dir="ltr">{result.date}</span> · وقت التسجيل: {time}
          </p>
          <p className="mt-1 text-xs text-muted">
            توقيت المؤسسة: {result.timezone || 'Africa/Cairo'}
          </p>
        </section>
      )}
    </div>
  )
}
