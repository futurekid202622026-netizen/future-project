'use client'

import type {
  ServiceMonthlyBilling,
  ServiceMonthlyInvoicePeriod,
  ServiceMonthlyPeriodCalculation,
  ServiceRequestDetail,
} from '@fk/shared'
import { Alert, Button, Card, Dialog, Field, Input } from '@fk/ui'
import { useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { api, ApiError } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { formatDate, money, validDate } from '@/lib/format'
import { serviceActorKey } from '@/lib/service-scopes'
import { useMe } from '@/lib/session'

type MonthlyPreview = {
  period: ServiceMonthlyPeriodCalculation
  existingPeriod: ServiceMonthlyInvoicePeriod | null
  agreementId: string | null
  nextPeriodIndex: number
}

export function monthlyInvoiceBlocker(detail: ServiceRequestDetail): string | null {
  const agreement = detail.current.agreement
  if (!detail.financialAccess) return 'إصدار الفاتورة يحتاج صلاحية قراءة المالية وإصدار الفواتير.'
  if (agreement.billingModel !== 'monthly') return 'هذه الفوترة مخصصة للاشتراكات الشهرية.'
  if (detail.monthlyBilling) {
    const billing = detail.monthlyBilling
    if (
      detail.current.endsOn &&
      billing.periods.some(
        (period) =>
          period.periodIndex === billing.nextPeriodIndex - 1 &&
          period.endsOn === detail.current.endsOn,
      )
    )
      return 'صدرت فواتير كل فترات هذا الاشتراك حتى تاريخ انتهائه.'
    return null
  }
  if (!agreement.partialMonthBilling)
    return 'حدد حساب الشهر الجزئي في البداية أو النهاية في نسخة خطة معتمدة قبل إصدار الفاتورة.'
  if (detail.agreementGaps.length || agreement.paymentMode !== 'full')
    return 'أكمل اتفاق الاشتراك الشهري قبل إصدار الفاتورة.'
  if (!agreement.amountMinor || agreement.amountMinor <= 0)
    return 'يلزم مبلغ شهري أكبر من صفر لإصدار الفاتورة.'
  if (!detail.policyCurrent || !detail.offerEvaluation?.current)
    return 'اختر خطة سعر وقواعد اشتراك سارية قبل إصدار أول فاتورة.'
  if (!detail.offerEvaluation.ageEligible || !detail.offerEvaluation.periodEligible)
    return 'راجع سن المتعلم وفترة الاشتراك لتطابق شروط الخطة.'
  return null
}

export function MonthlyBillingSummary({
  billing,
  currency,
}: {
  billing: ServiceMonthlyBilling
  currency: string
}) {
  return (
    <Card>
      <h2 className="font-bold">فواتير الاشتراك الشهري</h2>
      <p className="my-2 text-sm text-muted">
        الاتفاق محفوظ من النسخة {billing.requestRevision}. لكل فترة فاتورتها، وتغيير السعر لاحقًا لا
        يغير هذا الاتفاق.
      </p>
      <div className="my-3 grid gap-2 sm:grid-cols-3">
        <p>
          المستحق: <strong>{money(billing.totalMinor, currency)}</strong>
        </p>
        <p>
          المسدد: <strong>{money(billing.paidMinor, currency)}</strong>
        </p>
        <p>
          المتبقي: <strong>{money(billing.outstandingMinor, currency)}</strong>
        </p>
      </div>
      <ul className="space-y-2">
        {billing.periods.map((period) => (
          <li key={period.id} className="rounded-xl border border-border p-3 text-sm">
            <p className="font-semibold">
              {formatDate(period.startsOn)} — {formatDate(period.endsOn)}
            </p>
            <p className="mt-1">
              الاستحقاق {formatDate(period.dueOn)} · {money(period.billedMinor, currency)}
            </p>
            <p className="mt-1">المتبقي {money(period.outstandingMinor, currency)}</p>
          </li>
        ))}
      </ul>
      {billing.periodCount > billing.periods.length ? (
        <p className="mt-2 text-sm text-muted">
          المعروض أحدث {billing.periods.length} فترات من {billing.periodCount}. الكشف المالي يعرض
          باقي الفواتير.
        </p>
      ) : null}
      <Link
        className="mt-3 inline-flex min-h-11 items-center text-link underline"
        href={`/app/finance/ledger-accounts/${billing.accountId}`}
      >
        تحصيل الفواتير من الحسابات
      </Link>
    </Card>
  )
}

export function IssueMonthlyInvoice({
  detail,
  onClose,
  refresh,
}: {
  detail: ServiceRequestDetail
  onClose: () => void
  refresh: () => Promise<void>
}) {
  const me = useMe(),
    [baseline] = useState(detail)
  const periodIndex = baseline.monthlyBilling?.nextPeriodIndex ?? 0
  const [dueOn, setDueOn] = useState(''),
    [reason, setReason] = useState('إصدار فاتورة الفترة الشهرية وفق الاتفاق المحفوظ'),
    [busy, setBusy] = useState(false),
    [uncertain, setUncertain] = useState(false),
    [error, setError] = useState<string | null>(null)
  const sending = useRef(false),
    pending = useRef<{
      requestId: string
      expectedRevision: string
      periodIndex: number
      dueOn: string
      reason: string
    } | null>(null)
  const blocker = monthlyInvoiceBlocker(detail),
    changed = detail.revision !== baseline.revision
  const preview = useQuery({
    queryKey: [
      'service-monthly-preview',
      serviceActorKey(me),
      baseline.request.id,
      baseline.revision,
      periodIndex,
    ],
    queryFn: ({ signal }) =>
      api<MonthlyPreview>('/finance/service-monthly-invoices/preview', {
        query: { requestId: baseline.request.id, expectedRevision: baseline.revision, periodIndex },
        signal,
      }),
    enabled: !blocker && !changed,
    gcTime: 0,
    refetchOnWindowFocus: 'always',
  })
  const currency =
    baseline.current.agreement.currency === 'EGP'
      ? 'ج.م'
      : (baseline.current.agreement.currency ?? '')
  const period = preview.data?.period,
    dateValid = validDate(dueOn) && dueOn >= detail.today
  const canSubmit =
    !blocker &&
    !changed &&
    !!period &&
    period.amountMinor > 0 &&
    !preview.isFetching &&
    !preview.isError &&
    !preview.data?.existingPeriod &&
    dateValid &&
    !!reason.trim()
  const submit = async () => {
    if (sending.current || (!uncertain && !canSubmit)) return
    sending.current = true
    setBusy(true)
    setError(null)
    pending.current ??= {
      requestId: baseline.request.id,
      expectedRevision: baseline.revision,
      periodIndex,
      dueOn,
      reason: reason.trim(),
    }
    try {
      const result = await api<{ billing: ServiceMonthlyBilling }>(
        '/finance/service-monthly-invoices/from-request',
        { method: 'POST', body: pending.current },
      )
      if (!result.billing?.agreementId) throw new Error('Missing monthly agreement reference')
      setUncertain(false)
      await refresh()
      onClose()
      toast.success('صدرت فاتورة الفترة الشهرية')
    } catch (e) {
      const refused = e instanceof ApiError && e.status >= 400 && e.status < 500
      if (!refused || uncertain) setUncertain(true)
      else pending.current = null
      setError(errorMessage(e))
      if (e instanceof ApiError && (e.status === 409 || e.status === 422)) {
        await refresh()
        await preview.refetch()
      }
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      title="إصدار فاتورة شهرية"
      description="راجع الفترة والمبلغ المحسوب، ثم اختر موعد السداد."
      onOpenChange={(open) => {
        if (!open && !busy) {
          if (uncertain) toast.error('أعد نفس الطلب للتحقق من الإصدار قبل المغادرة.')
          else onClose()
        }
      }}
      footer={
        <Button loading={busy} disabled={!uncertain && !canSubmit} onClick={() => void submit()}>
          {uncertain ? 'التحقق من إصدار الفاتورة' : 'إصدار الفاتورة'}
        </Button>
      }
    >
      <div className="min-w-0 space-y-4">
        {error ? <Alert tone="danger">{error}</Alert> : null}
        {uncertain ? (
          <Alert tone="warning">
            تعذر تأكيد النتيجة. أعد نفس الطلب للتحقق؛ لن تصدر فاتورة مكررة.
          </Alert>
        ) : blocker ? (
          <Alert tone="warning">{blocker}</Alert>
        ) : changed ? (
          <Alert tone="warning">تغير الاتفاق أثناء المراجعة. أغلق النافذة وراجع أحدث نسخة.</Alert>
        ) : null}
        {preview.isError ? (
          <Alert tone="danger">
            {errorMessage(preview.error)}
            <Button variant="outline" onClick={() => void preview.refetch()}>
              إعادة تحميل المعاينة
            </Button>
          </Alert>
        ) : null}
        {preview.isPending && !blocker && !changed ? (
          <p role="status" className="text-sm text-muted">
            جارٍ حساب فترة الاشتراك…
          </p>
        ) : null}
        {period && !preview.isError ? (
          <div className="rounded-xl border border-border p-3 text-sm" data-monthly-invoice-preview>
            <p className="font-bold">{baseline.request.serviceName}</p>
            <p className="mt-1">
              {baseline.groupAssignment?.groupName ?? baseline.current.groupName ?? 'مجموعة الحضور تحدد لاحقًا'} · {baseline.request.branchName}
            </p>
            <p className="mt-3 font-semibold">
              الفترة: {formatDate(period.startsOn)} — {formatDate(period.endsOn)}
            </p>
            <p className="mt-2">
              قيمة الشهر: {money(baseline.current.agreement.amountMinor, currency)}
            </p>
            {period.isPartial ? (
              <p className="mt-2">
                أيام الاشتراك: {period.coveredDays} من {period.fullDays} ·{' '}
                {baseline.current.agreement.partialMonthBilling === 'prorated'
                  ? 'الفترة محسوبة بنسبة الأيام.'
                  : 'الخطة تحاسب الفترة الجزئية بقيمة شهر كامل.'}
              </p>
            ) : null}
            <p className="mt-3 text-lg font-bold">
              مبلغ الفاتورة: {money(period.amountMinor, currency)}
            </p>
          </div>
        ) : null}
        {preview.data?.existingPeriod ? (
          <Alert tone="warning">صدرت فاتورة هذه الفترة بالفعل. أغلق النافذة لعرض أحدث حالة.</Alert>
        ) : null}
        {period && period.amountMinor <= 0 ? (
          <Alert tone="warning">
            قيمة الفترة بعد التقريب أقل من قرش. راجع خطة السعر قبل الإصدار.
          </Alert>
        ) : null}
        <Field label="تاريخ استحقاق الفاتورة الشهرية" required>
          {(p) => (
            <Input
              {...p}
              type="date"
              className="min-w-0 max-w-full"
              min={detail.today}
              value={dueOn}
              disabled={busy || uncertain}
              onChange={(e) => setDueOn(e.target.value)}
            />
          )}
        </Field>
        <p className="text-sm text-muted">
          لكل فترة فاتورة واحدة. المبلغ والفترة يؤخذان من الاتفاق المحفوظ.
        </p>
        <details className="rounded-xl border border-border p-3">
          <summary className="cursor-pointer text-sm font-semibold">تفاصيل إضافية</summary>
          <div className="mt-3">
            <Field label="سبب إصدار الفاتورة الشهرية" required>
              {(p) => (
                <Input
                  {...p}
                  maxLength={1000}
                  value={reason}
                  disabled={busy || uncertain}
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
