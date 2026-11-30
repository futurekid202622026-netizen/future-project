'use client'

import type { ServiceRequestDetail } from '@fk/shared'
import { Alert, Button, Card, Dialog, Field, Input } from '@fk/ui'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { api, ApiError } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { formatDate, formatDateTime, money } from '@/lib/format'

const BLOCKERS: Record<string, string> = {
  invoice_required: 'أصدر فواتير الاتفاق المحفوظ أولًا، ثم أكد التسجيل.',
  fixed_total_required: 'يلزم اتفاق مفوتر بإجمالي ثابت أو اشتراك شهري قبل تأكيد التسجيل.',
  group_required: 'اختر مجموعة في اتفاق الاشتراك قبل تأكيد التسجيل.',
  inactive_context: 'الخدمة أو المجموعة أو الفرع غير نشط، أو تغير إسناد المجموعة. راجع إعداداتها.',
  age_ineligible: 'سن المتعلم لا يطابق شروط الخطة المحفوظة.',
  period_ineligible: 'فترة الاشتراك لا تطابق الاتفاق المحفوظ.',
  period_ended: 'انتهت فترة هذا الاشتراك. لا يمكن حجز مقعد جديد له.',
  capacity_unavailable: 'يلزم اعتماد سعة حالية للمجموعة قبل حجز المقعد.',
  group_full: 'لا توجد أماكن متاحة في المجموعة خلال فترة هذا الاشتراك.',
  duplicate_registration: 'للمتعلم تسجيل آخر في هذه الخدمة خلال فترة متداخلة. راجع التسجيل القائم.',
  payment_required: 'لم يكتمل السداد المطلوب لتأكيد المقعد. سجل التحصيل من الحسابات أولًا.',
  already_confirmed: 'تم تأكيد هذا التسجيل بالفعل. راجع حالة المجموعة والمقعد.',
  rules_incomplete: 'راجع قواعد الاشتراك المحفوظة قبل تأكيد التسجيل.',
  financial_access_required: 'عرض حالة السداد وتأكيد التسجيل يحتاجان صلاحية قراءة المالية.',
}

export function enrollmentBlockerMessage(key: string) {
  return BLOCKERS[key] ?? 'راجع شروط التسجيل والسداد والسعة قبل التأكيد.'
}

const currencyOf = (detail: ServiceRequestDetail) =>
  detail.current.agreement.currency === 'EGP' ? 'ج.م' : (detail.current.agreement.currency ?? '')

function PaymentCondition({ detail }: { detail: ServiceRequestDetail }) {
  if (!detail.financialAccess)
    return (
      <p className="text-sm text-muted">
        حالة السداد غير متاحة لهذه الصلاحية. عرضها وتأكيد التسجيل يحتاجان صلاحية قراءة المالية.
      </p>
    )
  const confirmation = detail.confirmation
  const pendingGroup = !detail.current.groupId && !detail.groupAssignment
  const action = pendingGroup ? 'التسجيل بانتظار المجموعة' : 'المقعد'
  if (!confirmation.seatCondition)
    return <p className="text-sm text-muted">حدد قواعد تأكيد المقعد في اتفاق الاشتراك.</p>
  return (
    <div className="space-y-2 text-sm">
      <p>
        {confirmation.seatCondition === 'before_payment'
          ? `تأكيد ${action} متاح قبل الدفع، وتظل مواعيد السداد محفوظة.`
          : detail.current.agreement.billingModel === 'monthly'
            ? `تأكيد ${action} بعد سداد أول فاتورة شهرية بالكامل. الشهور التالية مستحقات مستقلة.`
            : detail.current.agreement.paymentMode === 'installments'
              ? `تأكيد ${action} بعد سداد القسط الأول حسب ترتيب الأقساط في الاتفاق.`
              : `تأكيد ${action} بعد سداد كامل مبلغ الاشتراك.`}
      </p>
      {confirmation.seatCondition === 'after_payment' && confirmation.requiredMinor !== null ? (
        <p>
          المطلوب للتأكيد: <strong>{money(confirmation.requiredMinor, currencyOf(detail))}</strong>
          {' · '}المسدد لهذا الشرط:{' '}
          <strong>{money(confirmation.paidMinor, currencyOf(detail))}</strong>
        </p>
      ) : null}
    </div>
  )
}

export function ServiceEnrollmentStatus({ detail }: { detail: ServiceRequestDetail }) {
  const { enrollment, confirmation } = detail
  if (enrollment)
    return (
      <Card>
        <h2 className="font-bold">سجل تأكيد التسجيل الأصلي</h2>
        <p className="my-2 text-sm">
          {enrollment.groupId ? 'تأكد التسجيل وحُجز المقعد' : 'سُجل تأكيد الاشتراك دون حجز مقعد'} في{' '}
          {formatDateTime(enrollment.confirmedAt)}.
        </p>
        <p className="text-sm">
          {detail.states.seat === 'unavailable'
            ? 'حالة مجموعة الحضور غير متاحة لهذه الصلاحية'
            : (detail.groupAssignment?.groupName ??
              detail.current.groupName ??
              'المجموعة لم تحدد وقت تأكيد التسجيل')}{' '}
          · {detail.request.branchName}
        </p>
        <p className="my-2 text-sm">
          الفترة: {formatDate(enrollment.startsOn)} —{' '}
          {enrollment.endsOn ? formatDate(enrollment.endsOn) : 'اشتراك مستمر'}
        </p>
        {detail.lifecycle?.cutoff ? (
          <Alert>
            الحالة الحالية:{' '}
            {detail.lifecycle.state === 'confirmed'
              ? 'إغلاق مجدول'
              : detail.lifecycle.state === 'cancelled'
                ? 'ملغى'
                : 'منتهٍ'}{' '}
            من {formatDate(detail.lifecycle.cutoff)}. هذا السجل يحفظ التأكيد الأصلي ولا يعني استمرار
            حجز المقعد بعد هذا التاريخ.
          </Alert>
        ) : null}
        <PaymentCondition detail={detail} />
        {detail.financialAccess && confirmation.paymentFollowup ? (
          <div className="mt-3">
            <Alert tone="warning">
              يحتاج السداد إلى متابعة: أصبح المسدد أقل من شرط التأكيد.{' '}
              {detail.states.seat === 'awaiting_assignment'
                ? 'التسجيل محفوظ، ويلزم استكمال السداد قبل تحديد المجموعة وحجز المقعد.'
                : 'التسجيل والمقعد محفوظان؛ راجع التصحيح المالي قبل اتخاذ إجراء آخر.'}
            </Alert>
          </div>
        ) : null}
        <details className="mt-3 rounded-xl border border-border p-3 text-sm">
          <summary className="cursor-pointer font-semibold">تفاصيل التأكيد</summary>
          {enrollment.capacity !== null ? (
            <p className="mt-2">سعة المجموعة وقت التأكيد: {enrollment.capacity}</p>
          ) : (
            <p className="mt-2">
              لم يُحجز مقعد وقت تأكيد التسجيل. تحديد المجموعة مسجل في إجراء مستقل.
            </p>
          )}
          <p className="mt-2 wrap-break-word">سبب التأكيد: {enrollment.reason}</p>
        </details>
      </Card>
    )
  return (
    <div className="space-y-3">
      <PaymentCondition detail={detail} />
      {confirmation.available !== null ? (
        <p className="text-sm">
          الأماكن المتاحة خلال فترة الاشتراك: <strong>{confirmation.available}</strong>
          {confirmation.capacity !== null ? ` من ${confirmation.capacity}` : ''}
        </p>
      ) : null}
      {confirmation.blockers.length ? (
        <ul className="space-y-1 text-sm text-muted">
          {confirmation.blockers.map((key) => (
            <li key={key}>{enrollmentBlockerMessage(key)}</li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

export function ConfirmServiceEnrollment({
  detail,
  base,
  refresh,
  onClose,
}: {
  detail: ServiceRequestDetail
  base: string
  refresh: () => Promise<void>
  onClose: () => void
}) {
  const [baseline] = useState(detail)
  const deferred =
    !baseline.current.groupId &&
    baseline.current.policySnapshot?.registrationRules?.groupSelection === 'staff_assignment'
  const [reason, setReason] = useState(
    deferred
      ? 'تأكيد التسجيل بانتظار المجموعة وفق الاتفاق والسداد المعتمد'
      : 'تأكيد التسجيل وحجز المقعد وفق الاتفاق والسداد المعتمد',
  )
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const sending = useRef(false)
  const pending = useRef<{ expectedRevision: string; reason: string } | null>(null)
  const changed = baseline.revision !== detail.revision
  const submit = async () => {
    if (
      sending.current ||
      (!uncertain && (!detail.confirmation.eligible || changed || !reason.trim()))
    )
      return
    sending.current = true
    setBusy(true)
    setError(null)
    pending.current ??= { expectedRevision: baseline.revision, reason: reason.trim() }
    try {
      const result = await api<ServiceRequestDetail>(`${base}/confirm`, {
        method: 'POST',
        body: pending.current,
      })
      if (!result.enrollment?.id) throw new Error('Missing confirmed registration reference')
      setUncertain(false)
      await refresh()
      onClose()
      toast.success(
        deferred ? 'تم تأكيد التسجيل بانتظار تحديد المجموعة' : 'تم تأكيد التسجيل وحجز المقعد',
      )
    } catch (e) {
      const refused = e instanceof ApiError && e.status >= 400 && e.status < 500
      if (!refused || uncertain) setUncertain(true)
      else pending.current = null
      setError(
        e instanceof ApiError && e.message.startsWith('Service confirmation blocked: ')
          ? e.message
              .slice('Service confirmation blocked: '.length)
              .split(',')
              .map((key) => enrollmentBlockerMessage(key.trim()))
              .join(' ')
          : errorMessage(e),
      )
      if (e instanceof ApiError && [409, 422].includes(e.status)) await refresh()
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      title={deferred ? 'تأكيد التسجيل بانتظار المجموعة' : 'تأكيد التسجيل وحجز المقعد'}
      description={
        deferred
          ? 'راجع فترة الاشتراك وشرط السداد. سيؤكد التسجيل بنفس السعر المحفوظ، وتحدد الإدارة مجموعة الحضور في خطوة مستقلة دون حجز مكان الآن.'
          : 'راجع المجموعة وفترة الاشتراك وشرط السداد. يتحقق النظام من المكان المتاح لحظة التأكيد.'
      }
      onOpenChange={(open) => {
        if (!open && !busy) {
          if (uncertain) toast.error('تحقق من نتيجة التأكيد بإعادة نفس الطلب قبل بدء محاولة أخرى.')
          else onClose()
        }
      }}
      footer={
        <Button
          loading={busy}
          disabled={!uncertain && (!detail.confirmation.eligible || changed || !reason.trim())}
          onClick={() => void submit()}
        >
          {uncertain ? 'التحقق من تأكيد التسجيل' : 'تأكيد التسجيل'}
        </Button>
      }
    >
      <div className="min-w-0 space-y-4">
        {error ? <Alert tone="danger">{error}</Alert> : null}
        {uncertain ? (
          <Alert tone="warning">
            تعذر تأكيد نتيجة الحفظ. أعد نفس الطلب للتحقق؛ لن يتكرر التسجيل.
          </Alert>
        ) : changed ? (
          <Alert tone="warning">
            تغير الاتفاق أثناء المراجعة. أغلق النافذة وراجع النسخة الجديدة.
          </Alert>
        ) : null}
        <div className="rounded-xl border border-border p-3">
          <p className="wrap-break-word font-bold">
            {baseline.current.groupName ?? 'مجموعة الحضور: تحددها الإدارة لاحقًا'}
          </p>
          <p className="mt-2 text-sm">
            {baseline.request.serviceName} · {baseline.request.branchName}
          </p>
          <p className="mt-2 text-sm">
            {formatDate(baseline.current.startsOn)} — {formatDate(baseline.current.endsOn)}
          </p>
        </div>
        <ServiceEnrollmentStatus detail={detail} />
        <details className="rounded-xl border border-border p-3">
          <summary className="cursor-pointer text-sm font-semibold">تفاصيل إضافية</summary>
          <div className="mt-3">
            <Field label="سبب تأكيد التسجيل" required>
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
        </details>
      </div>
    </Dialog>
  )
}
