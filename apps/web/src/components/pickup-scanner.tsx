'use client'
import { canOperation, guardianCardResolveSchema } from '@fk/shared'
import { Alert, Button, Card, Field, Input, PageHeader } from '@fk/ui'
import { useEffect, useRef, useState } from 'react'
import { api } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { useMe } from '@/lib/session'
import { PickupHandoverAction } from './pickup-handover'
type Resolved = {
  guardianId: string
  guardianName: string
  children: { id: string; name: string; className: string; branchName: string }[]
}
export function PickupScanner() {
  const me = useMe(),
    allowed = canOperation(me.role, me.permissions, 'attendance.pickup')
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader
        title="تسليم الطفل بالمسح"
        description="امسح كارت ولي الأمر، ثم تحقق من الهوية وأكد التسليم."
      />
      {allowed ? (
        <Scanner
          key={JSON.stringify([me.id, me.role, me.permissions, me.branchIds, me.classIds])}
        />
      ) : (
        <Alert tone="danger">تحتاج صلاحية تسليم الطفل.</Alert>
      )}
    </div>
  )
}
function Scanner() {
  const [code, setCode] = useState(''),
    [result, setResult] = useState<Resolved | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [running, setRunning] = useState(false),
    video = useRef<HTMLVideoElement>(null),
    controls = useRef<{ stop: () => void } | null>(null),
    generation = useRef(0),
    requesting = useRef(false)
  function stop() {
    generation.current++
    controls.current?.stop()
    controls.current = null
    const stream = video.current?.srcObject
    if (stream instanceof MediaStream) stream.getTracks().forEach((t) => t.stop())
    if (video.current) video.current.srcObject = null
    setRunning(false)
  }
  useEffect(
    () => () => {
      generation.current++
      controls.current?.stop()
      controls.current = null
    },
    [],
  )
  async function resolve(raw: string) {
    if (requesting.current) return
    const parsed = guardianCardResolveSchema.safeParse({ code: raw })
    if (!parsed.success) {
      setError('استخدم QR كارت ولي الأمر الصادر من النظام')
      return
    }
    requesting.current = true
    stop()
    setBusy(true)
    setError('')
    setResult(null)
    const current = generation.current
    try {
      const data = await api<Resolved>('/pickup/resolve-card', {
        method: 'POST',
        body: parsed.data,
      })
      if (current === generation.current) setResult(data)
    } catch (e) {
      if (current === generation.current) setError(errorMessage(e))
    } finally {
      requesting.current = false
      setBusy(false)
      setCode('')
    }
  }
  async function camera() {
    stop()
    setError('')
    setResult(null)
    setRunning(true)
    const current = generation.current
    try {
      const { BrowserQRCodeReader } = await import('@zxing/browser')
      if (current !== generation.current) return
      const reader = new BrowserQRCodeReader(undefined, {
        delayBetweenScanAttempts: 300,
        delayBetweenScanSuccess: 1000,
      })
      const active = await reader.decodeFromConstraints(
        { audio: false, video: { facingMode: { ideal: 'environment' } } },
        video.current!,
        (decoded) => {
          if (decoded && current === generation.current) void resolve(decoded.getText())
        },
      )
      if (current !== generation.current) {
        active.stop()
        return
      }
      controls.current = active
    } catch {
      if (current === generation.current) {
        stop()
        setError('تعذر تشغيل الكاميرا. اسمح باستخدامها أو استخدم قارئ QR خارجيًا.')
      }
    }
  }
  return (
    <>
      <Card className="space-y-3">
        <Alert>الكارت يحدد ولي الأمر، ويعرض الأطفال المسموح لك بتسليمهم في نطاق عملك فقط.</Alert>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void resolve(code)
          }}
        >
          <div className="min-w-0 flex-1">
            <Field label="كود كارت ولي الأمر">
              {(field) => (
                <Input
                  {...field}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  autoComplete="off"
                  maxLength={48}
                />
              )}
            </Field>
          </div>
          <Button type="submit" loading={busy} disabled={running || !code}>
            قراءة الكارت
          </Button>
        </form>
        <div className="flex gap-2">
          <Button variant="outline" disabled={busy || running} onClick={() => void camera()}>
            المسح بالكاميرا
          </Button>
          {running ? (
            <Button variant="outline" onClick={stop}>
              إيقاف الكاميرا
            </Button>
          ) : null}
        </div>
        <video
          ref={video}
          className={running ? 'aspect-video w-full rounded-xl' : 'hidden'}
          muted
          playsInline
        />
        {error ? <Alert tone="danger">{error}</Alert> : null}
      </Card>
      {result ? (
        <Card className="space-y-3">
          <h2 className="font-bold">{result.guardianName}</h2>
          {result.children.map((child) => (
            <div
              key={child.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3"
            >
              <div>
                <strong>{child.name}</strong>
                <p>
                  {child.className} · {child.branchName}
                </p>
              </div>
              <PickupHandoverAction
                studentId={child.id}
                studentName={child.name}
                guardianId={result.guardianId}
              />
            </div>
          ))}
          <Button variant="outline" onClick={() => setResult(null)}>
            الانتهاء ومسح البيانات
          </Button>
        </Card>
      ) : null}
    </>
  )
}
