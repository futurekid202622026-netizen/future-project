'use client'
import { ServiceLifecyclePanel } from '@/components/service-lifecycle'
import {
  serviceRequestDraftSchema,
  serviceOfferAgreement,
  canFinanceOperation,
  uuidSchema,
  type LearnerIdentityDetail,
  type ServicePolicy,
  type ServicePolicyDetail,
  type ServiceRequest,
  type ServiceRequestDetail,
  type ServiceOfferDetail,
  type ServiceOfferVersion,
} from '@fk/shared'
import {
  Alert,
  Badge,
  Button,
  Card,
  Dialog,
  Field,
  Input,
  PageHeader,
  Select,
  Spinner,
} from '@fk/ui'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { useState } from 'react'
import { toast } from 'sonner'
import { api, ApiError } from '@/lib/api'
import { readAllPages } from '@/lib/hooks'
import { errorMessage } from '@/lib/errors'
import { formatDate, formatDateTime } from '@/lib/format'
import styles from '@/components/staff-service-assignments.module.css'
import { useBranch } from '@/lib/branch'
import { DraftGuard } from '@/components/draft-guard'
import { RegistrationRulesSummary } from '@/components/registration-policy-rules'
import {
  IssueServiceInvoices,
  ServiceInvoiceSummary,
  serviceInvoiceBlocker,
} from '@/components/service-invoice-issue'
import {
  IssueMonthlyInvoice,
  MonthlyBillingSummary,
  monthlyInvoiceBlocker,
} from '@/components/service-monthly-invoices'
import {
  ConfirmServiceEnrollment,
  ServiceEnrollmentStatus,
} from '@/components/service-enrollment-confirmation'
import {
  AssignServiceGroup,
  ServiceGroupAssignmentStatus,
} from '@/components/service-group-assignment'
import {
  AgreementFields,
  AgreementSummary,
  AGREEMENT_GAPS,
  agreementForm,
  agreementInput,
} from '@/components/service-agreement-draft'
import { useLearnerContext } from '../../learner-context'
import { useMe } from '@/lib/session'
type Option = { id: string; name: string; status: string; branchId?: string }
export default function ServiceRequestsPage() {
  const { id } = useParams<{ id: string }>(),
    context = useLearnerContext(),
    { branches } = useBranch()
  const [selected, setSelected] = useState<string | null>(null),
    [creating, setCreating] = useState(false)
  const enabled = context.adminRegistry && uuidSchema.safeParse(id).success
  const identity = useQuery({
    queryKey: ['request-learner', id, context.actor],
    queryFn: ({ signal }) => api<LearnerIdentityDetail>(`/learners/${id}`, { signal }),
    enabled,
  })
  const list = useInfiniteQuery({
    queryKey: ['service-requests', id, context.actor],
    queryFn: ({ pageParam, signal }) =>
      api<{ items: ServiceRequest[]; nextCursor: string | null }>(
        `/learners/${id}/service-requests`,
        { query: { cursor: pageParam, limit: 20 }, signal },
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled,
    refetchOnWindowFocus: 'always',
    refetchInterval: 30000,
    gcTime: 0,
  })
  if (!context.adminRegistry)
    return <Alert tone="danger">طلبات تسجيل الخدمات متاحة لمدير النظام فقط.</Alert>
  if (!enabled) return <Alert tone="danger">رابط المتعلم غير صالح.</Alert>
  if (list.isError || identity.isError)
    return (
      <Alert tone="danger">
        {errorMessage(list.error ?? identity.error)}
        <Button
          onClick={() => {
            void list.refetch()
            void identity.refetch()
          }}
        >
          إعادة المحاولة
        </Button>
      </Alert>
    )
  return (
    <div className="min-w-0 space-y-4">
      <Link href={`/app/learners/${id}`} className="text-link underline">
        العودة لملف المتعلم
      </Link>
      <PageHeader
        title={`طلبات خدمات ${identity.data?.name ?? 'المتعلم'}`}
        description="اشتراك مستقل عن الحضانة، باتفاق محفوظ وسداد ومقعد واضحين."
        actions={
          context.write ? <Button onClick={() => setCreating(true)}>طلب تسجيل خدمة</Button> : null
        }
      />
      <Alert>
        احفظ اتفاق الاشتراك وأصدر فواتيره، ثم أكد التسجيل وحجز المقعد عند اكتمال شروط السداد ووجود
        مكان بالمجموعة. يظهر السداد وحالة المقعد كلٌ على حدة.
      </Alert>
      {list.isPending ? (
        <Spinner />
      ) : !list.data?.pages.some((p) => p.items.length) ? (
        <Card>لا توجد طلبات خدمات لهذا المتعلم.</Card>
      ) : (
        list.data.pages
          .flatMap((p) => p.items)
          .map((r) => (
            <Card key={r.id}>
              <h2 className="wrap-break-word font-bold">{r.serviceName}</h2>
              <p className="my-2 text-sm text-muted">
                {r.branchName} · {formatDateTime(r.createdAt)}
              </p>
              <Badge>طلب خدمة</Badge>
              <Button className="ms-2" variant="outline" onClick={() => setSelected(r.id)}>
                عرض الطلب والاتفاق
              </Button>
            </Card>
          ))
      )}
      {list.hasNextPage ? (
        <Button onClick={() => void list.fetchNextPage()} loading={list.isFetchingNextPage}>
          طلبات أقدم
        </Button>
      ) : null}
      {selected ? (
        <RequestDetail
          key={`${context.actor}:${selected}`}
          base={`/learners/${id}/service-requests/${selected}`}
          actor={context.actor}
          write={context.write}
          onClose={() => setSelected(null)}
        />
      ) : null}
      {creating ? (
        <CreateRequest
          learnerId={id}
          actor={context.actor}
          branches={branches}
          onClose={() => setCreating(false)}
          onSaved={async (requestId) => {
            await list.refetch()
            setSelected(requestId)
            setCreating(false)
          }}
        />
      ) : null}
    </div>
  )
}
function CreateRequest({
  learnerId,
  actor,
  branches,
  onClose,
  onSaved,
}: {
  learnerId: string
  actor: string
  branches: { id: string; name: string }[]
  onClose: () => void
  onSaved: (id: string) => Promise<void>
}) {
  const [requestKey] = useState(() => crypto.randomUUID()),
    [value, setValue] = useState({ serviceId: '', branchId: '', reason: '' }),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null),
    [discard, setDiscard] = useState(false)
  const services = useQuery({
    queryKey: ['request-services', actor],
    queryFn: ({ signal }) => readAllPages<Option>('/services', {}, signal),
  })
  const dirty = !!(value.serviceId || value.branchId || value.reason)
  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      const result = await api<ServiceRequestDetail>(`/learners/${learnerId}/service-requests`, {
        method: 'POST',
        body: { ...value, requestKey },
      })
      await onSaved(result.request.id)
    } catch (e) {
      setError(errorMessage(e))
      throw e
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <DraftGuard dirty={dirty && !busy} save={save} discard={onClose} />
      <Dialog
        open
        title="طلب تسجيل خدمة"
        onOpenChange={(open) => !open && !busy && (dirty ? setDiscard(true) : onClose())}
        footer={
          <Button
            loading={busy}
            disabled={services.isError || services.isPending}
            onClick={() => void save().catch(() => undefined)}
          >
            إنشاء الطلب
          </Button>
        }
      >
        <div className="space-y-4">
          {error ? <Alert tone="danger">{error}</Alert> : null}
          {services.isError ? (
            <Alert tone="danger">
              {errorMessage(services.error)}
              <Button onClick={() => void services.refetch()}>إعادة تحميل الخدمات</Button>
            </Alert>
          ) : null}
          <Field label="الخدمة" required>
            {(p) => (
              <Select
                {...p}
                disabled={busy}
                value={value.serviceId}
                onChange={(e) => setValue({ ...value, serviceId: e.target.value })}
              >
                <option value="">اختر الخدمة</option>
                {services.data
                  ?.filter((s) => s.status === 'active')
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </Select>
            )}
          </Field>
          <Field label="فرع الخدمة" required>
            {(p) => (
              <Select
                {...p}
                disabled={busy}
                value={value.branchId}
                onChange={(e) => setValue({ ...value, branchId: e.target.value })}
              >
                <option value="">اختر الفرع</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Reason
            value={value.reason}
            disabled={busy}
            onChange={(reason) => setValue({ ...value, reason })}
          />
        </div>
      </Dialog>
      <Discard open={discard} onStay={() => setDiscard(false)} onDiscard={onClose} />
    </>
  )
}
function RequestDetail({
  base,
  actor,
  write,
  onClose,
}: {
  base: string
  actor: string
  write: boolean
  onClose: () => void
}) {
  const me = useMe()
  const query = useInfiniteQuery({
    queryKey: ['service-request-detail', base, actor],
    queryFn: ({ pageParam, signal }) =>
      api<ServiceRequestDetail>(base, { query: { limit: 20, cursor: pageParam }, signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    refetchInterval: 5000,
    refetchOnWindowFocus: 'always',
    gcTime: 0,
  })
  const [editing, setEditing] = useState(false),
    [openingAccount, setOpeningAccount] = useState(false),
    [issuing, setIssuing] = useState(false),
    [confirming, setConfirming] = useState(false),
    [assigning, setAssigning] = useState(false)
  if (query.isError)
    return (
      <Alert tone="danger">
        {errorMessage(query.error)}
        <Button onClick={() => void query.refetch()}>إعادة المحاولة</Button>
      </Alert>
    )
  if (!query.data) return <Spinner />
  const detail = query.data.pages[0]!,
    v = detail.current
  const monthly = v.agreement.billingModel === 'monthly'
  const deferred =
    !v.groupId && v.policySnapshot?.registrationRules?.groupSelection === 'staff_assignment'
  const invoiceBlocker = monthly ? monthlyInvoiceBlocker(detail) : serviceInvoiceBlocker(detail)
  const canIssue =
    detail.financialAccess &&
    canFinanceOperation(me, 'finance.issue') &&
    me.permissions.includes('finance.read')
  const canConfirm =
    write &&
    detail.financialAccess &&
    me.permissions.includes('services.read') &&
    me.permissions.includes('finance') &&
    me.permissions.includes('finance.read')
  const paymentLabels = {
    not_issued: 'لم يصدر استحقاق لهذا الطلب',
    unpaid: 'السداد: مستحق',
    partial: 'السداد: مدفوع جزئيًا',
    paid: 'السداد: مدفوع',
    settled: 'الفواتير: مسوّاة',
    unavailable: 'حالة السداد غير متاحة لهذه الصلاحية',
  }
  return (
    <section className="min-w-0 space-y-4" aria-label="تفاصيل طلب الخدمة">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold">
            {detail.request.serviceName} · {detail.request.branchName}
          </h2>
          <Button variant="ghost" onClick={onClose}>
            إغلاق الطلب
          </Button>
        </div>
        <div className="my-3 flex flex-wrap gap-2">
          <Badge tone={detail.enrollment ? 'success' : 'neutral'}>
            {
              {
                draft: 'التسجيل: مسودة',
                confirmed: 'التسجيل: مؤكد',
                cancelled: 'التسجيل: ملغى',
                ended: 'التسجيل: منتهٍ',
              }[detail.states.registration]
            }
          </Badge>
          <Badge tone={detail.states.seat === 'reserved' ? 'success' : 'neutral'}>
            {detail.states.seat === 'reserved'
              ? 'المقعد: محجوز'
              : detail.states.seat === 'released'
                ? 'المقعد: محرر'
                : detail.states.seat === 'awaiting_assignment'
                  ? 'بانتظار تحديد المجموعة'
                  : detail.states.seat === 'unavailable'
                    ? 'حالة المقعد غير متاحة لهذه الصلاحية'
                    : 'المقعد: غير محجوز'}
          </Badge>
          <Badge
            tone={
              detail.states.payment === 'paid' || detail.states.payment === 'settled'
                ? 'success'
                : 'neutral'
            }
          >
            {paymentLabels[detail.states.payment]}
          </Badge>
        </div>
        <p className="mb-2 text-sm">
          {detail.enrollment ? 'المستوى' : 'المستوى المقترح'}: {v.levelName || 'غير محدد'} ·{' '}
          {detail.enrollment ? 'المجموعة' : 'المجموعة المقترحة'}:{' '}
          {detail.states.seat === 'unavailable'
            ? 'حالة التوزيع غير متاحة لهذه الصلاحية'
            : detail.lifecycle
              ? (detail.lifecycle.groupName ??
                (detail.lifecycle.state === 'confirmed'
                  ? 'بانتظار تحديد المجموعة'
                  : 'لا يوجد مقعد فعّال'))
              : (detail.groupAssignment?.groupName ?? v.groupName ?? 'تحددها الإدارة لاحقًا')}
        </p>
        <p className="mb-3 text-sm">
          {detail.enrollment ? 'فترة الاشتراك' : 'الفترة المقترحة'}:{' '}
          {v.startsOn ? formatDate(v.startsOn) : 'بداية غير محددة'} —{' '}
          {v.endsOn ? formatDate(v.endsOn) : monthly ? 'اشتراك مستمر' : 'نهاية غير محددة'}
        </p>
        <AgreementSummary value={v.agreement} />
        {v.offerSnapshot ? (
          <div className="my-3 rounded-xl border border-border p-3 text-sm">
            <p className="font-bold">
              خطة السعر المحفوظة: {v.offerSnapshot.name} · الإصدار {v.offerSnapshot.versionNumber}
            </p>
            <p>
              سريان الخطة حاليًا:{' '}
              {detail.offerEvaluation?.current ? 'سارية' : 'تحتاج مراجعة؛ النسخة المحفوظة باقية'}
            </p>
            <p>
              السن في {formatDate(v.offerSnapshot.definition.ageOn!)}:{' '}
              {detail.offerEvaluation?.ageMonths} شهر مكتمل ·{' '}
              {detail.offerEvaluation?.ageEligible ? 'مطابق لشروط السن' : 'غير مطابق لشروط السن'}
            </p>
            <p>
              {detail.offerEvaluation?.periodEligible
                ? 'الفترة المقترحة مطابقة للخطة'
                : 'الفترة المقترحة تحتاج مراجعة'}
            </p>
            {deferred ? (
              <p>
                مصدر السعر: {v.offerSnapshot.sourceGroupName ?? 'خطة المجموعة المحفوظة'} · طريقة
                الحضور: {v.offerSnapshot.deliveryMode === 'online' ? 'أونلاين' : 'في الفرع'}.
                استخدام السعر لا يحجز مكانًا في مجموعة المصدر.
              </p>
            ) : (
              <p>
                السعة في خطة السعر المحفوظة: {detail.offerEvaluation?.capacity} ·{' '}
                {detail.states.seat === 'reserved'
                  ? 'حُجز المقعد لهذا التسجيل.'
                  : 'لم يُحجز مقعد بهذا الطلب بعد.'}
              </p>
            )}
          </div>
        ) : null}
        <p className="mt-3 text-sm text-muted">
          {detail.invoiceIssued ? (
            'الاتفاق المالي مثبت عند إصدار الفواتير، وحالة السداد موضحة أعلاه.'
          ) : (
            <>
              نواقص مسودة السعر:{' '}
              {detail.agreementGaps.length
                ? detail.agreementGaps.map((k) => AGREEMENT_GAPS[k] ?? k).join('، ')
                : v.offerSnapshot
                  ? 'الحقول مكتملة ومرجع الخطة محفوظ؛ تأكيد التسجيل والمقعد والسداد ما زال مستقلًا.'
                  : 'الحقول مكتملة؛ تحتاج مرجع خطة السعر المعتمد قبل الاتفاق الفعلي.'}
            </>
          )}
        </p>
        <p className="mt-2 text-sm text-muted">
          {detail.invoiceIssued
            ? 'قواعد الاشتراك المعتمدة محفوظة مع هذا الاتفاق، وحالة التأكيد موضحة في الطلب.'
            : detail.policyCurrent
              ? 'مرجع السياسة يطابق نسخة سارية بقواعد تسجيل مكتملة.'
              : 'مرجع سياسة تسجيل سارية بقواعد مكتملة غير مثبت في هذه النسخة.'}
        </p>
        {!detail.invoiceIssued && write && !detail.lifecycle?.cutoff ? (
          <Button className="mt-3" onClick={() => setEditing(true)}>
            استكمال طلب الخدمة
          </Button>
        ) : null}
        {detail.financialAccess && detail.financeAccountId ? (
          <Link
            className="ms-3 inline-flex min-h-11 items-center text-link underline"
            href={`/app/finance/ledger-accounts/${detail.financeAccountId}`}
          >
            عرض الحساب المالي للخدمة
          </Link>
        ) : canIssue ? (
          <Button
            className="ms-2 mt-3"
            variant="outline"
            disabled={!detail.offerEvaluation?.current}
            onClick={() => setOpeningAccount(true)}
          >
            فتح حساب مالي للخدمة
          </Button>
        ) : null}
        {(!detail.invoiceIssued || monthly) && canIssue && (monthly || !detail.lifecycle?.cutoff) ? (
          <div className="mt-3 space-y-2 border-t border-border pt-3">
            <Button
              disabled={!!invoiceBlocker || editing || query.isFetching}
              onClick={() => setIssuing(true)}
            >
              {monthly
                ? 'إصدار فاتورة شهرية'
                : v.agreement.paymentMode === 'installments'
                  ? 'إصدار فواتير الاشتراك'
                  : 'إصدار فاتورة الاشتراك'}
            </Button>
            {invoiceBlocker ? <p className="text-sm text-muted">{invoiceBlocker}</p> : null}
          </div>
        ) : null}
        {!detail.enrollment && !detail.lifecycle?.cutoff ? (
          <div className="mt-3 space-y-3 border-t border-border pt-3">
            <h3 className="font-bold">
              {deferred ? 'تأكيد التسجيل بانتظار المجموعة' : 'تأكيد التسجيل والمقعد'}
            </h3>
            <ServiceEnrollmentStatus detail={detail} />
            {canConfirm ? (
              <Button
                disabled={!detail.confirmation.eligible || editing || issuing || query.isFetching}
                onClick={() => setConfirming(true)}
              >
                {deferred ? 'تأكيد التسجيل بانتظار المجموعة' : 'تأكيد التسجيل وحجز المقعد'}
              </Button>
            ) : (
              <p className="text-sm text-muted">
                تأكيد التسجيل يحتاج صلاحية تعديل المتعلم وقراءة الخدمات والمالية.
              </p>
            )}
          </div>
        ) : null}
      </Card>
      {canConfirm ? <ServiceLifecyclePanel base={base} confirmed={!!detail.enrollment} /> : null}
      {detail.enrollment ? <ServiceEnrollmentStatus detail={detail} /> : null}
      {detail.groupAssignment ? (
        <ServiceGroupAssignmentStatus assignment={detail.groupAssignment} />
      ) : detail.states.seat === 'awaiting_assignment' ? (
        <Card>
          <h2 className="font-bold">تحديد مجموعة التسجيل</h2>
          <p className="my-3 text-sm">
            التسجيل مؤكد والاتفاق المالي محفوظ. اختر مجموعة مناسبة لحجز مكان فعلي، بنفس السعر
            والفواتير الحالية.
          </p>
          {canConfirm ? (
            <Button onClick={() => setAssigning(true)}>تحديد المجموعة وحجز المقعد</Button>
          ) : (
            <p className="text-sm text-muted">
              تحديد المجموعة يحتاج صلاحية تعديل المتعلم وقراءة الخدمات والمالية.
            </p>
          )}
        </Card>
      ) : null}
      {detail.financialAccess && detail.invoiceIssue ? (
        <ServiceInvoiceSummary
          issue={detail.invoiceIssue}
          currency={v.agreement.currency === 'EGP' ? 'ج.م' : (v.agreement.currency ?? '')}
        />
      ) : detail.financialAccess && detail.monthlyBilling ? (
        <MonthlyBillingSummary
          billing={detail.monthlyBilling}
          currency={v.agreement.currency === 'EGP' ? 'ج.م' : (v.agreement.currency ?? '')}
        />
      ) : !detail.financialAccess && detail.invoiceIssued ? (
        <Card>صدرت فواتير هذا الاتفاق. تفاصيل الفواتير والسداد تحتاج صلاحية قراءة المالية.</Card>
      ) : null}
      <Card>
        <h2 className="font-bold">تاريخ الطلب ومسودة الاتفاق</h2>
        {query.data.pages
          .flatMap((p) => p.history)
          .map((h) => (
            <details key={h.revision} className="my-3 min-w-0 rounded-xl border border-border p-3">
              <summary className="cursor-pointer font-bold">الإصدار {h.revision}</summary>
              <p className="my-2 wrap-break-word text-xs text-muted">
                {formatDateTime(h.createdAt)} · {h.reason}
              </p>
              <p className="mb-2 text-sm">
                المستوى: {h.levelName || 'غير محدد'} · {h.groupName ?? 'مجموعة غير محددة'}
              </p>
              <p className="mb-3 text-sm">
                الفترة المقترحة: {h.startsOn ? formatDate(h.startsOn) : 'بداية غير محددة'} —{' '}
                {h.endsOn
                  ? formatDate(h.endsOn)
                  : h.agreement.billingModel === 'monthly'
                    ? 'اشتراك مستمر'
                    : 'نهاية غير محددة'}
              </p>
              <AgreementSummary value={h.agreement} />
              {h.offerSnapshot ? (
                <p className="mt-2 text-sm">
                  مرجع السعر المحفوظ: {h.offerSnapshot.name} · الإصدار{' '}
                  {h.offerSnapshot.versionNumber} · سعة خطة المصدر:{' '}
                  {h.offerSnapshot.definition.capacity}
                </p>
              ) : null}
              {h.policySnapshot ? (
                <details className="mt-3">
                  <summary>
                    نسخة السياسة المحفوظة: {h.policySnapshot.name} ·{' '}
                    {h.policySnapshot.versionNumber}
                  </summary>
                  <RegistrationRulesSummary rules={h.policySnapshot.registrationRules} />
                  <p className="mt-2 whitespace-pre-wrap wrap-break-word text-sm">
                    {h.policySnapshot.content}
                  </p>
                </details>
              ) : null}
            </details>
          ))}
        {query.hasNextPage ? (
          <Button onClick={() => void query.fetchNextPage()} loading={query.isFetchingNextPage}>
            إصدارات أقدم
          </Button>
        ) : null}
      </Card>
      {editing ? (
        <Editor
          key={`${base}:${actor}`}
          detail={detail}
          base={base}
          actor={actor}
          onClose={() => setEditing(false)}
          refresh={async () => {
            await query.refetch()
          }}
        />
      ) : null}
      {openingAccount ? (
        <OpenAccount
          detail={detail}
          onClose={() => setOpeningAccount(false)}
          refresh={async () => {
            await query.refetch()
          }}
        />
      ) : null}
      {issuing && monthly && detail.financialAccess ? (
        <IssueMonthlyInvoice
          detail={detail}
          onClose={() => setIssuing(false)}
          refresh={async () => {
            await query.refetch()
          }}
        />
      ) : issuing && !detail.invoiceIssued && detail.financialAccess ? (
        <IssueServiceInvoices
          detail={detail}
          onClose={() => setIssuing(false)}
          refresh={async () => {
            await query.refetch()
          }}
        />
      ) : null}
      {confirming && !detail.enrollment ? (
        <ConfirmServiceEnrollment
          detail={detail}
          base={base}
          onClose={() => setConfirming(false)}
          refresh={async () => {
            await query.refetch()
          }}
        />
      ) : null}
      {assigning ? (
        <AssignServiceGroup
          detail={detail}
          base={base}
          actor={actor}
          onClose={() => setAssigning(false)}
          refresh={async () => {
            await query.refetch()
          }}
        />
      ) : null}
    </section>
  )
}
function OpenAccount({
  detail,
  onClose,
  refresh,
}: {
  detail: ServiceRequestDetail
  onClose: () => void
  refresh: () => Promise<void>
}) {
  const [reason, setReason] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null)
  return (
    <Dialog
      open
      title="فتح حساب مالي للخدمة"
      description="يفتح حسابًا لهذا المتعلم والخدمة والفرع والعملة؛ لا يصدر فاتورة أو يؤكد تسجيلًا أو يحجز مقعدًا. المحاسب المخول بالفرع يرى الاسم وبيانات الحساب المالية فقط."
      onOpenChange={(open) => !open && !busy && onClose()}
      footer={
        <Button
          loading={busy}
          onClick={async () => {
            setBusy(true)
            setError(null)
            try {
              await api('/finance/ledger-accounts/from-request', {
                method: 'POST',
                body: { requestId: detail.request.id, expectedRevision: detail.revision, reason },
              })
              await refresh()
              onClose()
              toast.success('فُتح الحساب المالي دون إصدار استحقاق')
            } catch (e) {
              setError(errorMessage(e))
            } finally {
              setBusy(false)
            }
          }}
        >
          فتح الحساب دون فاتورة
        </Button>
      }
    >
      <div className="space-y-4">
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <Reason value={reason} disabled={busy} onChange={setReason} />
      </div>
    </Dialog>
  )
}
function Editor({
  detail,
  base,
  actor,
  onClose,
  refresh,
}: {
  detail: ServiceRequestDetail
  base: string
  actor: string
  onClose: () => void
  refresh: () => Promise<void>
}) {
  const initial = {
    groupId: detail.current.groupId ?? '',
    policyId: detail.current.policyId ?? '',
    policyVersionId: detail.current.policyVersionId ?? '',
    levelName: detail.current.levelName,
    startsOn: detail.current.startsOn ?? '',
    endsOn: detail.current.endsOn ?? '',
    agreement: agreementForm(detail.current.agreement),
    offerVersionId: detail.current.offerVersionId ?? '',
    reason: '',
  }
  const [value, setValue] = useState(initial),
    [priceGroupId, setPriceGroupId] = useState(
      detail.current.offerSnapshot?.sourceGroupId ?? detail.current.groupId ?? '',
    ),
    [allowDeferred, setAllowDeferred] = useState(
      detail.current.policySnapshot?.registrationRules?.groupSelection === 'staff_assignment',
    ),
    [revision, setRevision] = useState(detail.revision),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null),
    [conflict, setConflict] = useState(false),
    [discard, setDiscard] = useState(false)
  const groups = useQuery({
    queryKey: ['request-groups', detail.request.serviceId, actor],
    queryFn: ({ signal }) =>
      readAllPages<Option>(`/services/${detail.request.serviceId}/groups`, {}, signal),
  })
  const policies = useQuery({
    queryKey: ['request-policies', detail.request.serviceId, actor],
    queryFn: ({ signal }) =>
      readAllPages<ServicePolicy>(`/services/${detail.request.serviceId}/policies`, {}, signal),
  })
  const versions = useInfiniteQuery({
    queryKey: ['request-policy-versions', value.policyId, actor],
    queryFn: ({ pageParam, signal }) =>
      api<ServicePolicyDetail>(`/services/${detail.request.serviceId}/policies/${value.policyId}`, {
        query: { limit: 20, cursor: pageParam },
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: !!value.policyId,
  })
  const dirty = JSON.stringify(value) !== JSON.stringify(initial)
  const save = async () => {
    if (detail.invoiceIssued) {
      setError('صدرت فواتير لهذا الاتفاق. لا يمكن تعديله بعد الإصدار.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const parsed = serviceRequestDraftSchema.safeParse({
        ...value,
        groupId: value.groupId || null,
        policyId: value.policyId || null,
        policyVersionId: value.policyVersionId || null,
        startsOn: value.startsOn || null,
        endsOn: value.endsOn || null,
        agreement: agreementInput(value.agreement),
        offerVersionId: value.offerVersionId || null,
        expectedRevision: revision,
      })
      if (!parsed.success)
        throw new Error('راجع تواريخ الفترة ومرجع السياسة وحقول الاتفاق وسبب التغيير.')
      await api(base, { method: 'PUT', body: parsed.data })
      await refresh()
      toast.success('حُفظ الطلب ومسودة الاتفاق بإصدار جديد')
      onClose()
    } catch (e) {
      setError(e instanceof Error && !(e instanceof ApiError) ? e.message : errorMessage(e))
      setConflict(e instanceof ApiError && e.status === 409)
      throw e
    } finally {
      setBusy(false)
    }
  }
  const failed = groups.isError || policies.isError || versions.isError || detail.invoiceIssued
  return (
    <>
      <DraftGuard dirty={dirty && !busy} save={save} discard={onClose} canSave={!failed} />
      <Dialog
        open
        title="استكمال طلب الخدمة"
        onOpenChange={(open) => !open && !busy && (dirty ? setDiscard(true) : onClose())}
        footer={
          <Button
            loading={busy}
            disabled={failed}
            onClick={() => void save().catch(() => undefined)}
          >
            حفظ الطلب والاتفاق المقترح
          </Button>
        }
      >
        <fieldset disabled={detail.invoiceIssued} className="min-w-0 space-y-4">
          {detail.invoiceIssued ? (
            <Alert tone="warning">
              صدرت فواتير لهذا الاتفاق أثناء التحرير. الاتفاق محفوظ ولا يمكن تغييره؛ يمكنك إغلاق
              المسودة ومراجعة الفواتير.
            </Alert>
          ) : null}
          <Alert>
            اختر خطة السعر أولًا. إذا كانت قواعدها تسمح بتحديد المجموعة بواسطة الإدارة، يمكنك تأكيد
            التسجيل بعد السداد المطلوب وتحديد المجموعة لاحقًا.
          </Alert>
          {error ? <Alert tone="danger">{error}</Alert> : null}
          {failed ? (
            <Alert tone="danger">
              {errorMessage(groups.error ?? policies.error ?? versions.error)}
              <Button
                onClick={() => {
                  void groups.refetch()
                  void policies.refetch()
                  if (value.policyId) void versions.refetch()
                }}
              >
                إعادة تحميل الاختيارات
              </Button>
            </Alert>
          ) : null}
          {conflict ? (
            <Button
              variant="outline"
              loading={busy}
              onClick={async () => {
                setBusy(true)
                try {
                  const fresh = await api<ServiceRequestDetail>(base)
                  setRevision(fresh.revision)
                  setConflict(false)
                  setError('حُمّلت أحدث مراجعة مع حفظ المسودة. راجع اختياراتك قبل الحفظ.')
                  await refresh()
                } catch (e) {
                  setError(errorMessage(e))
                } finally {
                  setBusy(false)
                }
              }}
            >
              تحميل أحدث مراجعة مع حفظ المسودة
            </Button>
          ) : null}
          <Field label="المستوى المقترح">
            {(p) => (
              <Input
                {...p}
                disabled={busy || !!value.offerVersionId}
                value={value.levelName}
                maxLength={100}
                onChange={(e) => setValue({ ...value, levelName: e.target.value })}
              />
            )}
          </Field>
          <Field label="المجموعة مصدر خطة السعر">
            {(p) => (
              <Select
                {...p}
                disabled={busy || groups.isPending || !!value.offerVersionId}
                value={priceGroupId}
                onChange={(e) => {
                  setPriceGroupId(e.target.value)
                  setValue({ ...value, groupId: e.target.value })
                }}
              >
                <option value="">غير محددة</option>
                {priceGroupId && !groups.data?.some((g) => g.id === priceGroupId) ? (
                  <option value={priceGroupId}>
                    {detail.current.offerSnapshot?.sourceGroupName ??
                      detail.current.groupName ??
                      'المجموعة المحفوظة'}
                  </option>
                ) : null}
                {groups.data
                  ?.filter((g) => g.branchId === detail.request.branchId)
                  .map((g) => (
                    <option key={g.id} disabled={g.status !== 'active'} value={g.id}>
                      {g.name}
                    </option>
                  ))}
              </Select>
            )}
          </Field>
          {value.offerVersionId ? (
            <Alert>
              السعر مرتبط بنسخة خطة محفوظة. لفصل المرجع والرجوع إلى اقتراح حر:
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => setValue({ ...value, offerVersionId: '', groupId: priceGroupId })}
              >
                فصل خطة السعر مع الاحتفاظ بالقيم
              </Button>
            </Alert>
          ) : priceGroupId ? (
            <OfferPicker
              key={priceGroupId}
              serviceId={detail.request.serviceId}
              groupId={priceGroupId}
              actor={actor}
              disabled={busy}
              onChoose={(version, mode) => {
                setAllowDeferred(
                  version.policySnapshot?.registrationRules?.groupSelection === 'staff_assignment',
                )
                setValue({
                  ...value,
                  groupId: priceGroupId,
                  offerVersionId: version.id,
                  levelName: version.definition.levelName,
                  policyId: version.policyId!,
                  policyVersionId: version.policyVersionId!,
                  startsOn: version.definition.startsOn!,
                  endsOn: version.definition.endsOn ?? '',
                  agreement: agreementForm(serviceOfferAgreement(version.definition, mode)),
                })
              }}
            />
          ) : null}
          {value.offerVersionId && allowDeferred ? (
            <Field label="متى نحدد مجموعة الحضور؟">
              {(p) => (
                <Select
                  {...p}
                  disabled={busy}
                  value={value.groupId ? 'now' : 'later'}
                  onChange={(e) =>
                    setValue({ ...value, groupId: e.target.value === 'later' ? '' : priceGroupId })
                  }
                >
                  <option value="now">التسجيل في مجموعة مصدر الخطة</option>
                  <option value="later">تحددها الإدارة لاحقًا بعد التسجيل</option>
                </Select>
              )}
            </Field>
          ) : null}
          {value.offerVersionId && !value.groupId ? (
            <Alert>
              سنحفظ سعر الخطة والفترة وطريقة الحضور. التسجيل سيظل بانتظار المجموعة، ولن يحجز مكانًا
              في مجموعة مصدر السعر.
            </Alert>
          ) : null}
          <Field label="سياسة التسجيل المرجعية">
            {(p) => (
              <Select
                {...p}
                disabled={busy || policies.isPending || !!value.offerVersionId}
                value={value.policyId}
                onChange={(e) =>
                  setValue({ ...value, policyId: e.target.value, policyVersionId: '' })
                }
              >
                <option value="">غير محددة</option>
                {policies.data
                  ?.filter(
                    (p) =>
                      p.category === 'registration' &&
                      (!p.branchId || p.branchId === detail.request.branchId),
                  )
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </Select>
            )}
          </Field>
          <Field label="إصدار السياسة المرجعي">
            {(p) => (
              <Select
                {...p}
                disabled={busy || !value.policyId || versions.isPending || !!value.offerVersionId}
                value={value.policyVersionId}
                onChange={(e) => setValue({ ...value, policyVersionId: e.target.value })}
              >
                <option value="">غير محدد</option>
                {value.policyVersionId &&
                !versions.data?.pages.some((p) =>
                  p.versions.some((v) => v.id === value.policyVersionId),
                ) ? (
                  <option value={value.policyVersionId}>الإصدار المحفوظ سابقًا</option>
                ) : null}
                {versions.data?.pages
                  .flatMap((p) => p.versions)
                  .map((v) => (
                    <option key={v.id} value={v.id}>
                      الإصدار {v.versionNumber} ·{' '}
                      {v.status === 'approved'
                        ? 'معتمد'
                        : v.status === 'submitted'
                          ? 'بانتظار الاعتماد'
                          : 'غير معتمد'}{' '}
                      · {v.effectiveFrom ?? 'تاريخ غير محدد'}
                    </option>
                  ))}
              </Select>
            )}
          </Field>
          {versions.hasNextPage ? (
            <Button
              variant="outline"
              disabled={busy}
              loading={versions.isFetchingNextPage}
              onClick={() => void versions.fetchNextPage()}
            >
              تحميل إصدارات سياسة أقدم
            </Button>
          ) : null}
          <Field label="بداية الخدمة المقترحة">
            {(p) => (
              <Input
                {...p}
                type="date"
                className={styles.date}
                disabled={busy}
                value={value.startsOn}
                onChange={(e) => setValue({ ...value, startsOn: e.target.value })}
              />
            )}
          </Field>
          <Field label="نهاية الخدمة المقترحة">
            {(p) => (
              <Input
                {...p}
                type="date"
                className={styles.date}
                disabled={busy}
                value={value.endsOn}
                onChange={(e) => setValue({ ...value, endsOn: e.target.value })}
              />
            )}
          </Field>
          <AgreementFields
            value={value.agreement}
            disabled={busy || !!value.offerVersionId}
            onChange={(agreement) => setValue({ ...value, agreement })}
          />
          <Reason
            value={value.reason}
            disabled={busy}
            onChange={(reason) => setValue({ ...value, reason })}
          />
        </fieldset>
      </Dialog>
      <Discard open={discard} onStay={() => setDiscard(false)} onDiscard={onClose} />
    </>
  )
}
function OfferPicker({
  serviceId,
  groupId,
  actor,
  disabled,
  onChoose,
}: {
  serviceId: string
  groupId: string
  actor: string
  disabled: boolean
  onChoose: (v: ServiceOfferVersion, mode: 'full' | 'installments') => void
}) {
  const [mode, setMode] = useState('')
  const query = useQuery({
    queryKey: ['request-group-offer', serviceId, groupId, actor],
    queryFn: ({ signal }) =>
      api<ServiceOfferDetail>(`/services/${serviceId}/groups/${groupId}/offer`, { signal }),
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: 'always',
  })
  if (query.isError)
    return (
      <Alert tone="danger">
        {errorMessage(query.error)}
        <Button disabled={disabled} onClick={() => void query.refetch()}>
          إعادة تحميل خطة المجموعة
        </Button>
      </Alert>
    )
  if (query.isPending) return <Spinner />
  const v = query.data.effectiveVersion
  if (!v)
    return (
      <Alert>
        لا توجد خطة سعر سارية للمجموعة. يمكنك حفظ اقتراح حر أو تجهيز الخطة من إدارة الخدمات.
      </Alert>
    )
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-3 rounded-xl border border-border p-3">
      <legend className="px-2 font-bold">خطة المجموعة المعتمدة</legend>
      <p className="text-sm">
        الإصدار {v.versionNumber} · السعة {v.definition.capacity}. استخدام الخطة ينسخ السعر والفترة
        والمستوى والسياسة، ويُفحص السن عند الحفظ.
      </p>
      <Field label="السداد من الخطة">
        {(p) => (
          <Select {...p} value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="">اختر طريقة السداد</option>
            {v.definition.paymentOptions !== 'installments_only' ? (
              <option value="full">دفعة كاملة</option>
            ) : null}
            {v.definition.paymentOptions !== 'full_only' ? (
              <option value="installments">دفعات الخطة</option>
            ) : null}
          </Select>
        )}
      </Field>
      <Button
        disabled={
          !(
            (mode === 'full' && v.definition.paymentOptions !== 'installments_only') ||
            (mode === 'installments' && v.definition.paymentOptions !== 'full_only')
          )
        }
        onClick={() => onChoose(v, mode as 'full' | 'installments')}
      >
        استخدام خطة المجموعة المعتمدة
      </Button>
    </fieldset>
  )
}
function Reason({
  value,
  disabled,
  onChange,
}: {
  value: string
  disabled: boolean
  onChange: (v: string) => void
}) {
  return (
    <Field label="سبب التغيير" required>
      {(p) => (
        <Input
          {...p}
          maxLength={1000}
          disabled={disabled}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </Field>
  )
}
function Discard({
  open,
  onStay,
  onDiscard,
}: {
  open: boolean
  onStay: () => void
  onDiscard: () => void
}) {
  return (
    <Dialog
      open={open}
      title="ترك مسودة غير محفوظة؟"
      onOpenChange={(open) => !open && onStay()}
      footer={
        <Button variant="danger" onClick={onDiscard}>
          تجاهل المسودة
        </Button>
      }
    >
      <Button variant="outline" onClick={onStay}>
        متابعة التحرير
      </Button>
    </Dialog>
  )
}
