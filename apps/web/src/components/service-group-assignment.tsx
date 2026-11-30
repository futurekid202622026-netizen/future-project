'use client'

import {
  assignServiceGroupSchema,
  type ServiceGroupAssignment,
  type ServiceGroupAssignmentOption,
  type ServiceGroupAssignmentOptions,
  type ServiceRequestDetail,
} from '@fk/shared'
import { Alert, Button, Card, Dialog, Field, Input, Select, Spinner } from '@fk/ui'
import { useInfiniteQuery } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { api, ApiError } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { formatDate, formatDateTime, money } from '@/lib/format'

const BLOCKERS: Record<ServiceGroupAssignmentOption['blockers'][number], string> = {
  inactive_context: 'المجموعة أو الخدمة أو الفرع غير نشط',
  level_mismatch: 'المستوى مختلف عن الاتفاق المحفوظ',
  delivery_mismatch: 'طريقة الحضور مختلفة عن الاتفاق المحفوظ',
  age_ineligible: 'سن المتعلم لا يناسب هذه المجموعة',
  period_ineligible: 'فترة المجموعة لا تغطي فترة الاشتراك المحفوظة',
  period_ended: 'انتهت فترة الاشتراك',
  capacity_unavailable: 'لم تعتمد سعة سارية لهذه المجموعة',
  group_full: 'لا توجد أماكن متاحة خلال فترة الاشتراك',
  payment_required: 'يلزم استكمال السداد المطلوب قبل حجز المقعد',
}

export function ServiceGroupAssignmentStatus({
  assignment,
}: {
  assignment: ServiceGroupAssignment
}) {
  return (
    <Card>
      <h2 className="font-bold">سجل تحديد مجموعة الحضور</h2>
      <p className="my-2 wrap-break-word font-semibold">{assignment.groupName}</p>
      <p className="text-sm">
        حُجز المقعد في {formatDateTime(assignment.assignedAt)} ·{' '}
        {assignment.deliveryMode === 'online' ? 'أونلاين' : 'في الفرع'}
      </p>
      <p className="my-2 text-sm">
        الفترة: {formatDate(assignment.startsOn)} —{' '}
        {assignment.endsOn ? formatDate(assignment.endsOn) : 'اشتراك مستمر'}
      </p>
      <p className="text-sm text-muted">
        السعر والفواتير الأصلية محفوظة. هذا سجل ثابت لأول تحديد للمجموعة.
      </p>
      <details className="mt-3 rounded-xl border border-border p-3 text-sm">
        <summary className="cursor-pointer font-semibold">تفاصيل تحديد المجموعة</summary>
        <p className="mt-2">السعة وقت الحجز: {assignment.capacity}</p>
        <p className="mt-2 wrap-break-word">السبب: {assignment.reason}</p>
      </details>
    </Card>
  )
}

export function AssignServiceGroup({
  detail,
  base,
  actor,
  refresh,
  onClose,
}: {
  detail: ServiceRequestDetail
  base: string
  actor: string
  refresh: () => Promise<void>
  onClose: () => void
}) {
  const [baseline] = useState(detail)
  const [groupId, setGroupId] = useState('')
  const [reason, setReason] = useState(
    'تحديد مجموعة مناسبة للتسجيل مع الاحتفاظ بالسعر والفواتير الأصلية',
  )
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pending = useRef<{
    expectedRevision: string
    groupId: string
    expectedCapacityVersionId: string
    reason: string
  } | null>(null)
  const sending = useRef(false)
  const options = useInfiniteQuery({
    queryKey: ['service-group-assignment-options', base, actor],
    queryFn: ({ pageParam, signal }) =>
      api<ServiceGroupAssignmentOptions>(`${base}/assignment-options`, {
        query: { limit: 20, cursor: pageParam },
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: 'always',
    enabled: !detail.groupAssignment && !uncertain,
  })
  const items = options.data?.pages.flatMap((p) => p.items) ?? []
  const selected = items.find((g) => g.groupId === groupId)
  const changed =
    baseline.revision !== detail.revision ||
    options.data?.pages[0]?.requestRevision !== baseline.revision
  const canSave =
    !options.isFetching &&
    !options.isError &&
    !changed &&
    !detail.groupAssignment &&
    selected?.eligible &&
    selected.capacityVersionId &&
    reason.trim()
  const reload = async () => {
    setGroupId('')
    await options.refetch()
    await refresh()
  }
  const submit = async () => {
    if (sending.current || (!uncertain && !canSave)) return
    if (!pending.current) {
      const parsed = assignServiceGroupSchema.safeParse({
        expectedRevision: baseline.revision,
        groupId,
        expectedCapacityVersionId: selected?.capacityVersionId,
        reason: reason.trim(),
      })
      if (!parsed.success) {
        setError('اختر مجموعة متاحة واكتب سبب تحديدها.')
        return
      }
      pending.current = parsed.data
    }
    sending.current = true
    setBusy(true)
    setError(null)
    try {
      const result = await api<ServiceRequestDetail>(`${base}/assign-group`, {
        method: 'POST',
        body: pending.current,
      })
      if (!result.groupAssignment?.id) throw new Error('Missing group assignment reference')
      setUncertain(false)
      await refresh()
      onClose()
      toast.success('تم تحديد المجموعة وحجز المقعد بنفس الاتفاق المالي')
    } catch (e) {
      const refused = e instanceof ApiError && e.status >= 400 && e.status < 500
      if (!refused || uncertain) setUncertain(true)
      else pending.current = null
      setError(errorMessage(e))
      if (refused && !uncertain && e instanceof ApiError && [409, 422].includes(e.status))
        await reload()
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  const agreement = baseline.current.agreement
  return (
    <Dialog
      open
      title="تحديد المجموعة وحجز المقعد"
      description="اختر مجموعة تغطي فترة الاشتراك وتناسب السن والمستوى وطريقة الحضور. يتحقق النظام من السداد والأماكن لحظة الحجز."
      onOpenChange={(open) => {
        if (!open && !busy) {
          if (uncertain) toast.error('تحقق من نتيجة الحجز بإعادة نفس الطلب قبل بدء محاولة جديدة.')
          else onClose()
        }
      }}
      footer={
        <Button loading={busy} disabled={!uncertain && !canSave} onClick={() => void submit()}>
          {uncertain ? 'التحقق من تحديد المجموعة' : 'تأكيد المجموعة وحجز المقعد'}
        </Button>
      }
    >
      <div className="min-w-0 space-y-4">
        <Alert>
          السعر المحفوظ:{' '}
          {money(
            agreement.amountMinor ?? 0,
            agreement.currency === 'EGP' ? 'ج.م' : (agreement.currency ?? ''),
          )}
          {agreement.billingModel === 'monthly' ? ' شهريًا' : ''}. تحديد المجموعة لا يغير السعر ولا
          يصدر فاتورة جديدة.
        </Alert>
        <p className="text-sm">
          {baseline.current.levelName} ·{' '}
          {baseline.current.offerSnapshot?.deliveryMode === 'online' ? 'أونلاين' : 'في الفرع'} ·{' '}
          {formatDate(baseline.current.startsOn)} —{' '}
          {baseline.current.endsOn ? formatDate(baseline.current.endsOn) : 'اشتراك مستمر'}
        </p>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        {uncertain ? (
          <Alert tone="warning">
            تعذر معرفة نتيجة الحجز. أعد نفس الطلب للتحقق؛ لن يتكرر حجز المقعد. الاختيارات محفوظة حتى
            التأكد.
          </Alert>
        ) : null}
        {detail.groupAssignment && !uncertain ? (
          <Alert>تم تحديد المجموعة بالفعل. أغلق النافذة لعرض السجل.</Alert>
        ) : changed && !options.isPending ? (
          <Alert tone="warning">تغيرت نسخة الاتفاق. أغلق النافذة وراجع الحالة الحالية.</Alert>
        ) : null}
        {options.isError ? <Alert tone="danger">{errorMessage(options.error)}</Alert> : null}
        {options.isPending ? <Spinner /> : null}
        <Field label="مجموعة الحضور" required>
          {(p) => (
            <Select
              {...p}
              value={groupId}
              disabled={busy || uncertain || options.isPending || !!detail.groupAssignment}
              onChange={(e) => setGroupId(e.target.value)}
            >
              <option value="">اختر مجموعة متاحة</option>
              {items.map((g) => (
                <option key={g.groupId} value={g.groupId} disabled={!g.eligible}>
                  {g.groupName} ·{' '}
                  {g.eligible ? `${g.available} مكان متاح` : 'غير متاحة لهذا التسجيل'}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="space-y-2" aria-label="ملاءمة المجموعات">
          {items.map((g) => (
            <div key={g.groupId} className="rounded-xl border border-border p-3 text-sm">
              <p className="wrap-break-word font-semibold">{g.groupName}</p>
              <p>
                {g.levelName ?? 'مستوى غير معتمد'} ·{' '}
                {g.deliveryMode === 'online' ? 'أونلاين' : 'في الفرع'}
              </p>
              {g.capacity !== null ? (
                <p>
                  المتاح: {g.available} من {g.capacity} خلال فترة الاشتراك
                </p>
              ) : null}
              {g.blockers.length ? (
                <ul className="mt-2 space-y-1 text-muted">
                  {g.blockers.map((key) => (
                    <li key={key}>{BLOCKERS[key]}</li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2">السن والفترة والمستوى وطريقة الحضور والسداد مناسبون.</p>
              )}
            </div>
          ))}
          {!options.isPending && !options.isError && !items.length ? (
            <p className="text-sm text-muted">
              لا توجد مجموعات في هذا الفرع لهذه الخدمة. جهّز مجموعة مناسبة ثم حدّث الاختيارات.
            </p>
          ) : null}
        </div>
        {options.hasNextPage ? (
          <Button
            variant="outline"
            disabled={busy || uncertain}
            loading={options.isFetchingNextPage}
            onClick={() => void options.fetchNextPage()}
          >
            عرض مجموعات أخرى
          </Button>
        ) : null}
        <Button
          variant="outline"
          disabled={busy || uncertain || !!detail.groupAssignment}
          loading={options.isRefetching}
          onClick={() => void reload()}
        >
          تحديث المجموعات والأماكن
        </Button>
        <Field label="سبب تحديد المجموعة" required>
          {(p) => (
            <Input
              {...p}
              maxLength={1000}
              disabled={busy || uncertain}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </Field>
      </div>
    </Dialog>
  )
}
