'use client'

import type { GuardianNurseryRights, GuardianNurseryRightsDetail } from '@fk/shared'
import { Alert, Badge, Button, Checkbox, Dialog, Field, Input, Spinner, Textarea } from '@fk/ui'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { canShowStaleQueryData } from '@/components/query-state'
import { api, ApiError } from '@/lib/api'
import { errorMessage, fieldErrors } from '@/lib/errors'
import { formatDate, formatDateTime } from '@/lib/format'
import { useMe } from '@/lib/session'
import { useRefreshStudent } from './details-tab'
import type { Guardian } from './types'

const AVAILABLE_RIGHTS = [
  ['education', 'التعليم وبيانات الطفل', 'التقييمات والسلوك والدروس وبيانات الطفل.'],
  ['attendance', 'متابعة الحضور', 'عرض سجل حضور الطفل وانصرافه.'],
  ['meetings', 'اجتماعات أولياء الأمور', 'عرض اجتماعات فرع الطفل.'],
  ['pickup', 'استلام الطفل', 'السماح لهذا الشخص باستلام الطفل.'],
  ['submitWork', 'تسليم الواجبات', 'إرسال إجابة الطفل وقراءة ملاحظات المعلم. يحتاج حق التعليم.'],
] as const

const NO_RIGHTS: GuardianNurseryRights = {
  education: false,
  attendance: false,
  meetings: false,
  pickup: false,
  finance: false,
  health: false,
  submitWork: false,
}

export function NurseryRightsDialog({
  studentId,
  guardian,
  onClose,
}: {
  studentId: string
  guardian: Guardian
  onClose: () => void
}) {
  const me = useMe()
  const allowed = me.role === 'super_admin'
  const actor = `${me.id}:${me.role}:${[...me.permissions].sort().join(',')}`
  const endpoint = `/students/${studentId}/guardians/${guardian.id}/nursery-rights`
  const query = useQuery({
    queryKey: ['guardian-nursery-rights', studentId, guardian.id, actor],
    queryFn: ({ signal }) => api<GuardianNurseryRightsDetail>(endpoint, { signal }),
    enabled: allowed,
    staleTime: 0,
    refetchOnWindowFocus: 'always',
  })
  if (!allowed) return null
  return (
    <Dialog
      open
      wide
      onOpenChange={(open) => !open && onClose()}
      title={`حقوق الأسرة — ${guardian.name}`}
      description="حقوق هذا الشخص لهذا الطفل في خدمة الحضانة."
    >
      {query.isPending ? (
        <Spinner />
      ) : query.isError && !canShowStaleQueryData(query) ? (
        <Alert tone="danger">
          {errorMessage(query.error)}
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            إعادة المحاولة
          </Button>
        </Alert>
      ) : (
        <>
          {query.isError ? (
            <Alert tone="danger">
              تعذر تحديث الحقوق الحالية. مسودتك محفوظة؛ تحقق من الاتصال وأعد المحاولة.
            </Alert>
          ) : null}
          <RightsEditor
            key={`${studentId}:${guardian.id}:${actor}`}
            detail={query.data!}
            endpoint={endpoint}
            actor={actor}
            refreshBaseline={async () => {
              const result = await query.refetch()
              if (result.isError) throw result.error
              if (!result.data) throw new Error('Missing rights detail')
              return result.data
            }}
            onClose={onClose}
          />
        </>
      )}
    </Dialog>
  )
}

function RightsEditor({
  detail,
  endpoint,
  actor,
  refreshBaseline,
  onClose,
}: {
  detail: GuardianNurseryRightsDetail
  endpoint: string
  actor: string
  refreshBaseline: () => Promise<GuardianNurseryRightsDetail>
  onClose: () => void
}) {
  const me = useMe()
  const currentActor = `${me.id}:${me.role}:${[...me.permissions].sort().join(',')}`
  const refreshStudent = useRefreshStudent(detail.studentId)
  const active = useRef(true)
  const controller = useRef<AbortController | null>(null)
  const submitting = useRef(false)
  const [baseline, setBaseline] = useState(detail.revision)
  const [rights, setRights] = useState<GuardianNurseryRights>(
    detail.current?.rights ?? { ...NO_RIGHTS },
  )
  const [validFrom, setValidFrom] = useState(detail.current?.validFrom ?? detail.today)
  const [validUntil, setValidUntil] = useState(detail.current?.validUntil ?? '')
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, setPending] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [denied, setDenied] = useState(false)
  const allowed = me.role === 'super_admin' && actor === currentActor && !denied

  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
      controller.current?.abort()
    }
  }, [actor])

  async function refresh() {
    if (!allowed || refreshing || pending) return
    setRefreshing(true)
    try {
      const result = await refreshBaseline()
      if (!active.current) return
      setBaseline(result.revision)
      setConflict(false)
      toast.success('تم تحديث النسخة الحالية. اختياراتك وسبب التعديل محفوظان.')
    } catch (error) {
      if (!active.current) return
      if (error instanceof ApiError && error.status === 403) setDenied(true)
      else toast.error(errorMessage(error))
    } finally {
      if (active.current) setRefreshing(false)
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!allowed || !detail.linkActive || conflict || submitting.current) return
    const nextErrors: Record<string, string> = {}
    if (!validFrom) nextErrors.validFrom = 'اختر تاريخ البداية'
    if (validUntil && validUntil < validFrom)
      nextErrors.validUntil = 'تاريخ النهاية لا يمكن أن يسبق البداية'
    if (!reason.trim()) nextErrors.reason = 'اكتب سبب تحديد الحقوق'
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length) return
    submitting.current = true
    setPending(true)
    const request = new AbortController()
    controller.current = request
    try {
      await api<GuardianNurseryRightsDetail>(endpoint, {
        method: 'PUT',
        signal: request.signal,
        body: {
          expectedRevision: baseline,
          validFrom,
          validUntil: validUntil || null,
          rights,
          reason: reason.trim(),
        },
      })
      if (!active.current || request.signal.aborted) return
      toast.success('تم حفظ حقوق الأسرة')
      await refreshStudent()
      if (active.current) onClose()
    } catch (error) {
      if (!active.current || request.signal.aborted) return
      if (error instanceof ApiError && error.status === 403) setDenied(true)
      else if (error instanceof ApiError && error.status === 409) setConflict(true)
      else {
        setErrors(fieldErrors(error))
        toast.error(errorMessage(error))
      }
    } finally {
      submitting.current = false
      if (active.current) setPending(false)
    }
  }

  if (!allowed) return <Alert tone="danger">لم تعد لديك صلاحية إدارة حقوق الأسرة.</Alert>

  return (
    <form onSubmit={(event) => void save(event)} className="flex min-w-0 flex-col gap-4">
      <section aria-label="الحقوق السارية اليوم" className="rounded-xl border border-border p-3">
        <h2 className="mb-2 font-bold">الحقوق السارية اليوم</h2>
        <div className="flex flex-wrap gap-2">
          {AVAILABLE_RIGHTS.map(([key, label]) => (
            <Badge key={key} tone={detail.effectiveRights[key] ? 'success' : 'neutral'}>
              {label}: {detail.effectiveRights[key] ? 'مسموح' : 'غير مسموح'}
            </Badge>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted">تاريخ الحضانة: {formatDate(detail.today)}</p>
      </section>
      {detail.mode === 'legacy' ? (
        <Alert tone="info">
          لم تُحدد حقوق منفصلة لهذا الارتباط بعد، ويعمل بالنظام السابق. اختر الحقوق المطلوبة صراحةً
          قبل الحفظ؛ لم نحدد أي اختيار تلقائياً.
        </Alert>
      ) : null}
      {!detail.legacyCanPickup ? (
        <Alert tone="info">
          تصريح الاستلام في ارتباط ولي الأمر مغلق حاليًا؛ حق الاستلام يحتاج تفعيل هذا التصريح أيضًا.
        </Alert>
      ) : null}
      <Alert tone="warning">
        الحفظ يستبدل الحقوق السابقة فوراً. الحقوق الجديدة تعمل من تاريخ البداية حتى النهاية شاملًا
        اليومين. اختيار بداية مستقبلية يوقف الوصول الآن حتى ذلك التاريخ، وانتهاء المدة يوقفه
        تلقائياً.
      </Alert>
      {!detail.linkActive ? (
        <Alert tone="danger">انتهى ارتباط هذا الشخص بالطفل؛ لا يمكن حفظ حقوق جديدة.</Alert>
      ) : null}
      {conflict ? (
        <Alert tone="warning">
          عدّل شخص آخر الحقوق. مسودتك محفوظة؛ حدّث النسخة الحالية وراجعها قبل حفظ اختياراتك.
          <Button variant="outline" size="sm" loading={refreshing} onClick={() => void refresh()}>
            تحديث النسخة الحالية
          </Button>
        </Alert>
      ) : null}
      <fieldset
        disabled={pending || refreshing || !detail.linkActive}
        className="min-w-0 space-y-4"
      >
        <legend className="mb-2 font-bold">الحقوق المطلوبة</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {AVAILABLE_RIGHTS.map(([key, label, hint]) => (
            <div key={key} className="min-w-0 rounded-xl border border-border p-3">
              <Checkbox
                label={label}
                checked={rights[key]}
                disabled={key === 'submitWork' && !rights.education}
                onChange={(event) => {
                  const checked = event.target.checked
                  setRights({
                    ...rights,
                    [key]: checked,
                    ...(key === 'education' && !checked ? { submitWork: false } : {}),
                  })
                }}
              />
              <p className="text-xs text-muted">{hint}</p>
            </div>
          ))}
        </div>
        <p className="text-sm text-muted">
          الحسابات والمعلومات الصحية: غير متاحة لمنحها في هذه المرحلة.
        </p>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <Field label="بداية سريان الحقوق" required error={errors.validFrom}>
            {(props) => (
              <Input
                {...props}
                type="date"
                required
                className="min-w-0"
                value={validFrom}
                onChange={(event) => setValidFrom(event.target.value)}
              />
            )}
          </Field>
          <Field
            label="نهاية سريان الحقوق"
            hint="اتركه فارغاً لاستمرار الحقوق."
            error={errors.validUntil}
          >
            {(props) => (
              <Input
                {...props}
                type="date"
                className="min-w-0"
                value={validUntil}
                onChange={(event) => setValidUntil(event.target.value)}
              />
            )}
          </Field>
        </div>
        <Field label="سبب تحديد أو تعديل الحقوق" required error={errors.reason}>
          {(props) => (
            <Textarea
              {...props}
              required
              maxLength={1000}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          )}
        </Field>
      </fieldset>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={onClose}>
          إلغاء
        </Button>
        <Button
          type="submit"
          loading={pending}
          disabled={conflict || refreshing || !detail.linkActive}
        >
          حفظ حقوق الأسرة
        </Button>
      </div>
      {detail.history.length ? (
        <details className="min-w-0 border-t border-border pt-3">
          <summary className="min-h-11 cursor-pointer font-medium">
            سجل التغييرات ({detail.history.length})
          </summary>
          <ol className="mt-2 space-y-3 text-sm">
            {detail.history.map((version) => (
              <li key={version.revision} className="min-w-0 rounded-xl bg-fg/4 p-3">
                <p>{formatDateTime(version.createdAt)}</p>
                <p className="text-muted">
                  من {formatDate(version.validFrom)} إلى{' '}
                  {version.validUntil ? formatDate(version.validUntil) : 'دون تاريخ نهاية'}
                </p>
                <p className="mt-1 break-words whitespace-pre-wrap">{version.reason}</p>
                <p className="mt-1 text-xs text-muted">
                  {AVAILABLE_RIGHTS.filter(([key]) => version.rights[key])
                    .map(([, label]) => label)
                    .join('، ') || 'لا توجد حقوق ممنوحة'}
                </p>
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </form>
  )
}
