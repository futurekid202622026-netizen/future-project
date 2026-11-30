'use client'

import { type ServiceRequestDetail, type ServiceInvoiceIssue } from '@fk/shared'
import { Alert, Button, Card, Dialog, Field, Input } from '@fk/ui'
import Link from 'next/link'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { api, ApiError } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { formatDate, money, validDate } from '@/lib/format'

export function serviceInvoiceBlocker(detail: ServiceRequestDetail): string | null {
  const agreement = detail.current.agreement
  if (detail.invoiceIssued) return 'صدرت فواتير هذا الطلب بالفعل.'
  if (!detail.financialAccess) return 'إصدار الفاتورة يحتاج صلاحية قراءة المالية وإصدار الفواتير.'
  if (agreement.billingModel === 'monthly') return 'استخدم إصدار الفاتورة الشهرية لهذا الاشتراك.'
  if (!detail.policyCurrent || !detail.offerEvaluation?.current)
    return 'اختر خطة سعر وقواعد اشتراك سارية قبل إصدار الفاتورة.'
  if (!detail.offerEvaluation.ageEligible || !detail.offerEvaluation.periodEligible)
    return 'راجع سن المتعلم وفترة الخدمة لتطابق شروط الخطة.'
  if (detail.agreementGaps.length || agreement.billingModel !== 'fixed_total')
    return 'أكمل اتفاق السعر قبل إصدار الفاتورة.'
  if (!agreement.amountMinor || agreement.amountMinor <= 0)
    return 'لا تصدر فاتورة بمبلغ صفر. هذا الطلب يحتاج استكمال إجراءات التسجيل.'
  if (agreement.installments.some((line) => line.dueOn && line.dueOn < detail.today))
    return 'توجد دفعات بتاريخ سابق لليوم. راجع مواعيد الخطة قبل إصدار الفواتير.'
  return null
}

export function ServiceInvoiceSummary({
  issue,
  currency,
}: {
  issue: ServiceInvoiceIssue
  currency: string
}) {
  return (
    <Card>
      <h2 className="font-bold">فواتير طلب الخدمة</h2>
      <p className="my-2 text-sm text-muted">
        صدرت في {formatDate(issue.issuedOn)} من نسخة الاتفاق {issue.requestRevision}. الاتفاق محفوظ
        ولا يتغير بعد إصدار الفواتير. حالة تأكيد التسجيل والمقعد موضحة في الطلب.
      </p>
      <div className="my-3 grid gap-2 sm:grid-cols-3">
        <p>
          المستحق: <strong>{money(issue.totalMinor, currency)}</strong>
        </p>
        <p>
          المسدد: <strong>{money(issue.paidMinor, currency)}</strong>
        </p>
        <p>
          المتبقي: <strong>{money(issue.outstandingMinor, currency)}</strong>
        </p>
      </div>
      <ul className="space-y-2">
        {issue.invoices.map((invoice) => (
          <li key={invoice.id} className="rounded-xl border border-border p-3 text-sm">
            <p className="wrap-break-word font-semibold">{invoice.description}</p>
            <p className="mt-1">
              الاستحقاق {formatDate(invoice.dueOn)} · {money(invoice.billedMinor, currency)}
            </p>
            <p className="mt-1">المتبقي {money(invoice.outstandingMinor, currency)}</p>
          </li>
        ))}
      </ul>
      <Link
        className="mt-3 inline-flex min-h-11 items-center text-link underline"
        href={`/app/finance/ledger-accounts/${issue.accountId}`}
      >
        تحصيل الفواتير من الحسابات
      </Link>
    </Card>
  )
}

export function IssueServiceInvoices({
  detail,
  onClose,
  refresh,
}: {
  detail: ServiceRequestDetail
  onClose: () => void
  refresh: () => Promise<void>
}) {
  const [baseline] = useState(detail)
  const [dueOn, setDueOn] = useState('')
  const [reason, setReason] = useState('إصدار فاتورة من اتفاق الخدمة المحفوظ')
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const sending = useRef(false)
  const pending = useRef<{
    requestId: string
    expectedRevision: string
    dueOn: string | null
    reason: string
  } | null>(null)
  const agreement = baseline.current.agreement
  const installments = agreement.paymentMode === 'installments'
  const currency = agreement.currency === 'EGP' ? 'ج.م' : (agreement.currency ?? '')
  const blocker = serviceInvoiceBlocker(detail)
  const changed = baseline.revision !== detail.revision
  const dateValid = installments || (validDate(dueOn) && dueOn >= detail.today)
  const title = installments ? 'إصدار فواتير الاشتراك' : 'إصدار فاتورة الاشتراك'
  const submit = async () => {
    if (sending.current || (!uncertain && (blocker || changed || !dateValid || !reason.trim())))
      return
    sending.current = true
    setBusy(true)
    setError(null)
    pending.current ??= {
      requestId: baseline.request.id,
      expectedRevision: baseline.revision,
      dueOn: installments ? null : dueOn,
      reason: reason.trim(),
    }
    try {
      const result = await api<{ issue: ServiceInvoiceIssue }>(
        '/finance/service-invoices/from-request',
        {
          method: 'POST',
          body: pending.current,
        },
      )
      if (!result.issue?.id) throw new Error('Missing invoice issue reference')
      setUncertain(false)
      await refresh()
      onClose()
      toast.success(installments ? 'صدرت فواتير الاشتراك' : 'صدرت فاتورة الاشتراك')
    } catch (e) {
      const refused = e instanceof ApiError && e.status >= 400 && e.status < 500
      if (!refused || uncertain) setUncertain(true)
      else pending.current = null
      setError(errorMessage(e))
      if (e instanceof ApiError && e.status === 409) await refresh()
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      title={title}
      description="راجع المبلغ وموعد السداد. بعد الإصدار تظهر الفواتير للمحاسب في حساب الخدمة."
      onOpenChange={(open) => {
        if (!open && !busy) {
          if (uncertain)
            toast.error('تحقق من نتيجة الإصدار بإعادة نفس الطلب قبل تسجيل فاتورة أخرى.')
          else onClose()
        }
      }}
      footer={
        <Button
          loading={busy}
          disabled={!uncertain && (!!blocker || changed || !dateValid || !reason.trim())}
          onClick={() => void submit()}
        >
          {uncertain
            ? 'التحقق من إصدار الفواتير'
            : installments
              ? 'إصدار الفواتير'
              : 'إصدار الفاتورة'}
        </Button>
      }
    >
      <div className="min-w-0 space-y-4">
        {error ? <Alert tone="danger">{error}</Alert> : null}
        {uncertain ? (
          <Alert tone="warning">
            تعذر تأكيد نتيجة الإصدار. أعد نفس الطلب للتحقق؛ لن تصدر فواتير مكررة.
          </Alert>
        ) : blocker ? (
          <Alert tone="warning">{blocker}</Alert>
        ) : changed ? (
          <Alert tone="warning">
            تغير الاتفاق أثناء المراجعة. أغلق النافذة وراجع الاتفاق الجديد قبل إصدار الفاتورة.
          </Alert>
        ) : null}
        <div className="rounded-xl border border-border p-3">
          <p className="font-bold">{baseline.request.serviceName}</p>
          <p className="mt-1 text-sm">
            {baseline.current.groupName ?? 'مجموعة الحضور تحدد لاحقًا'} ·{' '}
            {baseline.request.branchName}
          </p>
          <p className="mt-3 text-lg font-bold">
            إجمالي الاشتراك: {money(agreement.amountMinor, currency)}
          </p>
        </div>
        {installments ? (
          <ol className="space-y-2">
            {agreement.installments.map((line, index) => (
              <li key={index} className="rounded-xl border border-border p-3 text-sm">
                الدفعة {index + 1}: {money(line.amountMinor, currency)} · {formatDate(line.dueOn)}
              </li>
            ))}
          </ol>
        ) : (
          <Field label="تاريخ استحقاق الفاتورة" required>
            {(p) => (
              <Input
                {...p}
                type="date"
                className="min-w-0 max-w-full"
                min={detail.today}
                disabled={busy || uncertain}
                value={dueOn}
                onChange={(e) => setDueOn(e.target.value)}
              />
            )}
          </Field>
        )}
        <p className="text-sm text-muted">
          الإصدار يثبت المبلغ المستحق ويحفظ الاتفاق. تأكيد التسجيل وحجز المقعد خطوة مستقلة.
        </p>
        <details className="rounded-xl border border-border p-3">
          <summary className="cursor-pointer text-sm font-semibold">تفاصيل إضافية</summary>
          <div className="mt-3">
            <Field label="سبب إصدار الفاتورة" required>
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
