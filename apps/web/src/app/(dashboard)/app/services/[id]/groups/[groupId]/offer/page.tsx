'use client'
import {
  serviceOfferDraftSchema,
  serviceOfferGaps,
  type ServiceOfferDetail,
  type ServiceOfferVersion,
  type ServicePolicy,
  type ServicePolicyDetail,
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
import { useMe } from '@/lib/session'
import { serviceActorKey } from '@/lib/service-scopes'
import { DraftGuard } from '@/components/draft-guard'
import { RegistrationRulesSummary } from '@/components/registration-policy-rules'
import {
  AgreementFields,
  AgreementSummary,
  AGREEMENT_GAPS,
  agreementForm,
  agreementInput,
} from '@/components/service-agreement-draft'
import styles from '@/components/staff-service-assignments.module.css'
const labels: Record<string, string> = {
  draft: 'مسودة',
  submitted: 'بانتظار الاعتماد',
  returned: 'معادة للتعديل',
  approved: 'معتمدة',
  full_only: 'دفعة كاملة فقط',
  installments_only: 'دفعات فقط',
  full_or_installments: 'كامل أو دفعات',
}
const gaps: Record<string, string> = {
  ...AGREEMENT_GAPS,
  levelName: 'المستوى',
  startsOn: 'بداية التشغيل',
  endsOn: 'نهاية الكورس',
  ageOn: 'تاريخ قياس السن',
  minAgeMonths: 'الحد الأدنى للسن',
  ageMaxMode: 'نوع الحد الأعلى للسن',
  maxAgeMonths: 'الحد الأعلى للسن',
  capacity: 'السعة',
  paymentOptions: 'خيارات السداد',
  paymentOptionsMatch: 'مطابقة خيارات السداد لجدول الدفعات',
}
export default function OfferPage() {
  const { id, groupId } = useParams<{ id: string; groupId: string }>(),
    me = useMe(),
    actor = serviceActorKey(me),
    admin = me.role === 'super_admin',
    base = `/services/${id}/groups/${groupId}/offer`
  const [editing, setEditing] = useState<ServiceOfferVersion | null>(null),
    [action, setAction] = useState<{
      title: string
      path: string
      body: Record<string, unknown>
    } | null>(null)
  const query = useInfiniteQuery({
    queryKey: ['service-offer', base, actor],
    queryFn: ({ pageParam, signal }) =>
      api<ServiceOfferDetail>(base, { query: { cursor: pageParam, limit: 20 }, signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: admin,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: 'always',
    refetchInterval: 30000,
  })
  const group = useQuery({
    queryKey: ['offer-group', id, groupId, actor],
    queryFn: ({ signal }) =>
      api<{ name: string; branchId: string }>(`/services/${id}/groups/${groupId}`, { signal }),
    enabled: admin,
    gcTime: 0,
    refetchOnWindowFocus: 'always',
  })
  if (!admin) return <Alert tone="danger">خطط المجموعات متاحة لمدير النظام فقط.</Alert>
  if (query.isError || group.isError)
    return (
      <Alert tone="danger">
        {errorMessage(query.error ?? group.error)}
        <Button
          onClick={() => {
            void query.refetch()
            void group.refetch()
          }}
        >
          إعادة المحاولة
        </Button>
      </Alert>
    )
  if (!query.data || !group.data) return <Spinner />
  const d = query.data.pages[0]!,
    latest = d.versions[0],
    refresh = async () => {
      await query.refetch()
    }
  return (
    <div className="min-w-0 space-y-4">
      <Link href="/app/services" className="text-link underline">
        العودة للخدمات والمجموعات
      </Link>
      <PageHeader
        title={`خطة مجموعة ${group.data.name}`}
        description="السعر وخيارات السداد والسن والسعة بإصدارات معتمدة."
      />
      <Alert>
        السعة هنا حد المجموعة المعتمد. حفظ أو اعتماد الخطة لا يحجز مقاعد ولا يصدر فواتير. العملة
        الحالية للمؤسسة: {d.currency}.
      </Alert>
      <Card>
        <p>
          {d.effectiveVersion
            ? `الخطة السارية: الإصدار ${d.effectiveVersion.versionNumber}`
            : 'لا توجد خطة سارية مكتملة لهذه المجموعة.'}
        </p>
        <p className="mt-2 text-sm text-muted">
          تاريخ المؤسسة: {formatDate(d.today)}. تغير سياسة التسجيل أو تعطيل المجموعة قد يوقف سريان
          الخطة.
        </p>
      </Card>
      {!d.offer ? (
        <Button
          onClick={() =>
            setAction({
              title: 'إنشاء خطة المجموعة',
              path: base,
              body: { name: `خطة ${group.data!.name}`.slice(0, 200) },
            })
          }
        >
          إنشاء خطة المجموعة
        </Button>
      ) : null}
      {latest?.status === 'approved' ? (
        <Button
          onClick={() =>
            setAction({
              title: 'إصدار خطة جديد',
              path: `${base}/versions`,
              body: { expectedLatestVersion: latest.versionNumber },
            })
          }
        >
          إصدار خطة جديد
        </Button>
      ) : null}
      {query.data.pages
        .flatMap((p) => p.versions)
        .map((v) => (
          <section key={v.id} aria-label={`الإصدار ${v.versionNumber}`}>
            <Card>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <h2 className="font-bold">الإصدار {v.versionNumber}</h2>
                <Badge>{labels[v.status]}</Badge>
                {v.id === d.effectiveVersion?.id ? <Badge tone="success">سارية</Badge> : null}
              </div>
              <p className="mb-3 text-sm text-muted">
                {formatDateTime(v.updatedAt)} · {v.reason} · السريان:{' '}
                {v.effectiveFrom ? formatDate(v.effectiveFrom) : 'غير محدد'}
              </p>
              <OfferSummary version={v} />
              {v.status !== 'approved' ? (
                <p className="my-3 text-sm text-muted">
                  نواقص الخطة:{' '}
                  {serviceOfferGaps(v.definition)
                    .map((k) => gaps[k] ?? k)
                    .join('، ') ||
                    'حقول الخطة مكتملة؛ تُراجع السياسة والعملة والسريان عند الإرسال والاعتماد.'}
                </p>
              ) : null}
              <div className="mt-4 flex flex-wrap gap-2">
                {['draft', 'returned'].includes(v.status) ? (
                  <>
                    <Button onClick={() => setEditing(v)}>تعديل مسودة الخطة</Button>
                    <Button
                      variant="outline"
                      onClick={() =>
                        setAction({
                          title: 'إرسال الخطة للاعتماد',
                          path: `${base}/versions/${v.id}/actions`,
                          body: { action: 'submit', expectedRevision: v.revision },
                        })
                      }
                    >
                      إرسال الخطة للاعتماد
                    </Button>
                  </>
                ) : null}
                {v.status === 'submitted' ? (
                  <>
                    <Button
                      onClick={() =>
                        setAction({
                          title: 'اعتماد الخطة',
                          path: `${base}/versions/${v.id}/actions`,
                          body: { action: 'approve', expectedRevision: v.revision },
                        })
                      }
                    >
                      اعتماد الخطة
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() =>
                        setAction({
                          title: 'إعادة الخطة للتعديل',
                          path: `${base}/versions/${v.id}/actions`,
                          body: { action: 'return', expectedRevision: v.revision },
                        })
                      }
                    >
                      إعادة للتعديل
                    </Button>
                  </>
                ) : null}
              </div>
            </Card>
          </section>
        ))}
      {query.hasNextPage ? (
        <Button loading={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
          خطط أقدم
        </Button>
      ) : null}
      {editing ? (
        <Editor
          key={`${actor}:${editing.id}`}
          initial={editing}
          base={base}
          serviceId={id}
          branchId={group.data.branchId}
          actor={actor}
          refresh={refresh}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {action ? (
        <Action key={action.title} {...action} refresh={refresh} onClose={() => setAction(null)} />
      ) : null}
    </div>
  )
}
function OfferSummary({ version: v }: { version: ServiceOfferVersion }) {
  const d = v.definition
  return (
    <div className="min-w-0 space-y-2 text-sm">
      <p>
        المستوى: {d.levelName || 'غير محدد'} · السعة: {d.capacity ?? 'غير محددة'}
      </p>
      <p>
        فترة التشغيل: {d.startsOn ? formatDate(d.startsOn) : 'غير محددة'} —{' '}
        {d.endsOn ? formatDate(d.endsOn) : 'نهاية غير محددة'}
      </p>
      <p>
        قياس السن: {d.ageOn ? formatDate(d.ageOn) : 'غير محدد'} · من {d.minAgeMonths ?? 'غير محدد'}{' '}
        شهر إلى {d.ageMaxMode === 'unbounded' ? 'بدون حد أعلى' : (d.maxAgeMonths ?? 'غير محدد')} شهر
        مكتمل
      </p>
      <p>خيارات السداد: {labels[d.paymentOptions ?? ''] ?? 'غير محددة'}</p>
      <AgreementSummary value={d.agreement} />
      {v.policySnapshot ? (
        <details>
          <summary>سياسة التسجيل المحفوظة: {v.policySnapshot.name}</summary>
          <RegistrationRulesSummary rules={v.policySnapshot.registrationRules} />
          <p className="whitespace-pre-wrap wrap-break-word">{v.policySnapshot.content}</p>
        </details>
      ) : null}
    </div>
  )
}
function Editor({
  initial,
  base,
  serviceId,
  branchId,
  actor,
  refresh,
  onClose,
}: {
  initial: ServiceOfferVersion
  base: string
  serviceId: string
  branchId: string
  actor: string
  refresh: () => Promise<void>
  onClose: () => void
}) {
  const initialValue = {
    ...initial.definition,
    startsOn: initial.definition.startsOn ?? '',
    endsOn: initial.definition.endsOn ?? '',
    ageOn: initial.definition.ageOn ?? '',
    minAgeMonths: initial.definition.minAgeMonths?.toString() ?? '',
    maxAgeMonths: initial.definition.maxAgeMonths?.toString() ?? '',
    capacity: initial.definition.capacity?.toString() ?? '',
    ageMaxMode: initial.definition.ageMaxMode ?? '',
    paymentOptions: initial.definition.paymentOptions ?? '',
    agreement: agreementForm(initial.definition.agreement),
    policyId: initial.policyId ?? '',
    policyVersionId: initial.policyVersionId ?? '',
    effectiveFrom: initial.effectiveFrom ?? '',
    reason: '',
  }
  const [value, setValue] = useState(initialValue),
    [revision, setRevision] = useState(initial.revision),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null),
    [conflict, setConflict] = useState(false),
    [locked, setLocked] = useState(false),
    [discard, setDiscard] = useState(false)
  const policies = useQuery({
    queryKey: ['offer-policies', serviceId, actor],
    queryFn: ({ signal }) =>
      readAllPages<ServicePolicy>(`/services/${serviceId}/policies`, {}, signal),
    gcTime: 0,
  })
  const versions = useInfiniteQuery({
    queryKey: ['offer-policy-versions', serviceId, value.policyId, actor],
    queryFn: ({ pageParam, signal }) =>
      api<ServicePolicyDetail>(`/services/${serviceId}/policies/${value.policyId}`, {
        query: { cursor: pageParam, limit: 20 },
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: !!value.policyId,
    gcTime: 0,
  })
  const dirty = JSON.stringify(value) !== JSON.stringify(initialValue),
    failed = policies.isError || versions.isError
  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      const number = (v: string) => {
        if (!v) return null
        if (!/^\d+$/.test(v)) throw new Error('اكتب السن والسعة بأعداد صحيحة.')
        return Number(v)
      }
      const parsed = serviceOfferDraftSchema.safeParse({
        expectedRevision: revision,
        reason: value.reason,
        policyId: value.policyId || null,
        policyVersionId: value.policyVersionId || null,
        effectiveFrom: value.effectiveFrom || null,
        definition: {
          levelName: value.levelName,
          startsOn: value.startsOn || null,
          endsOn: value.endsOn || null,
          ageOn: value.ageOn || null,
          minAgeMonths: number(value.minAgeMonths),
          maxAgeMonths: number(value.maxAgeMonths),
          ageMaxMode: value.ageMaxMode || null,
          capacity: number(value.capacity),
          paymentOptions: value.paymentOptions || null,
          agreement: agreementInput(value.agreement),
        },
      })
      if (!parsed.success)
        throw new Error('راجع حدود السن والسعة والتواريخ وخيارات السداد والسياسة وسبب الإجراء.')
      await api(`${base}/versions/${initial.id}`, { method: 'PUT', body: parsed.data })
      await refresh()
      toast.success('حُفظت مسودة الخطة')
      onClose()
    } catch (e) {
      setError(e instanceof Error && !(e instanceof ApiError) ? e.message : errorMessage(e))
      setConflict(e instanceof ApiError && e.status === 409)
      throw e
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <DraftGuard
        dirty={dirty && !busy}
        save={save}
        discard={onClose}
        canSave={!locked && !failed}
      />
      <Dialog
        open
        title="تعديل مسودة الخطة"
        onOpenChange={(open) => !open && !busy && (dirty ? setDiscard(true) : onClose())}
        footer={
          <Button
            loading={busy}
            disabled={locked || failed}
            onClick={() => void save().catch(() => undefined)}
          >
            حفظ مسودة الخطة
          </Button>
        }
      >
        <div className="min-w-0 space-y-4">
          {error ? <Alert tone="danger">{error}</Alert> : null}
          {failed ? (
            <Alert tone="danger">
              {errorMessage(policies.error ?? versions.error)}
              <Button
                onClick={() => {
                  void policies.refetch()
                  if (value.policyId) void versions.refetch()
                }}
              >
                إعادة تحميل السياسات
              </Button>
            </Alert>
          ) : null}
          {conflict ? (
            <Button
              loading={busy}
              onClick={async () => {
                setBusy(true)
                try {
                  const fresh = await api<ServiceOfferDetail>(base),
                    v = fresh.versions.find((v) => v.id === initial.id)
                  if (!v) throw new Error('الإصدار غير متاح')
                  setRevision(v.revision)
                  setLocked(!['draft', 'returned'].includes(v.status))
                  setConflict(false)
                  setError('حُمّلت أحدث حالة مع حفظ مسودتك. راجعها قبل الحفظ.')
                  await refresh()
                } catch (e) {
                  setError(errorMessage(e))
                } finally {
                  setBusy(false)
                }
              }}
            >
              تحميل أحدث حالة مع حفظ المسودة
            </Button>
          ) : null}
          <fieldset disabled={busy || locked} className="min-w-0 space-y-4">
            <Field label="المستوى">
              {(p) => (
                <Input
                  {...p}
                  value={value.levelName}
                  maxLength={100}
                  onChange={(e) => setValue({ ...value, levelName: e.target.value })}
                />
              )}
            </Field>
            {(['startsOn', 'endsOn', 'ageOn', 'effectiveFrom'] as const).map((key) => (
              <Field
                key={key}
                label={
                  {
                    startsOn: 'بداية تشغيل المجموعة',
                    endsOn: 'نهاية تشغيل المجموعة',
                    ageOn: 'تاريخ قياس السن',
                    effectiveFrom: 'تاريخ سريان الخطة',
                  }[key]
                }
              >
                {(p) => (
                  <Input
                    {...p}
                    type="date"
                    className={styles.date}
                    value={value[key]}
                    onChange={(e) => setValue({ ...value, [key]: e.target.value })}
                  />
                )}
              </Field>
            ))}
            {(['minAgeMonths', 'capacity'] as const).map((key) => (
              <Field
                key={key}
                label={key === 'capacity' ? 'سعة المجموعة' : 'الحد الأدنى للسن بالشهور'}
              >
                {(p) => (
                  <Input
                    {...p}
                    dir="ltr"
                    inputMode="numeric"
                    value={value[key]}
                    onChange={(e) => setValue({ ...value, [key]: e.target.value })}
                  />
                )}
              </Field>
            ))}
            <Field label="نوع الحد الأعلى للسن">
              {(p) => (
                <Select
                  {...p}
                  value={value.ageMaxMode}
                  onChange={(e) =>
                    setValue({
                      ...value,
                      ageMaxMode: e.target.value,
                      maxAgeMonths: e.target.value === 'bounded' ? value.maxAgeMonths : '',
                    })
                  }
                >
                  <option value="">غير محدد</option>
                  <option value="unbounded">بدون حد أعلى</option>
                  <option value="bounded">حد محدد بالشهور المكتملة</option>
                </Select>
              )}
            </Field>
            {value.ageMaxMode === 'bounded' ? (
              <Field label="الحد الأعلى للسن بالشهور">
                {(p) => (
                  <Input
                    {...p}
                    dir="ltr"
                    inputMode="numeric"
                    value={value.maxAgeMonths}
                    onChange={(e) => setValue({ ...value, maxAgeMonths: e.target.value })}
                  />
                )}
              </Field>
            ) : null}
            <Field label="خيارات السداد المتاحة">
              {(p) => (
                <Select
                  {...p}
                  value={value.paymentOptions}
                  onChange={(e) => setValue({ ...value, paymentOptions: e.target.value })}
                >
                  <option value="">غير محددة</option>
                  {['full_only', 'installments_only', 'full_or_installments'].map((k) => (
                    <option key={k} value={k}>
                      {labels[k]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Alert>
              لخيار «كامل أو دفعات» جهّز جدول الدفعات أدناه؛ يبقى نفس الإجمالي عند اختيار السداد
              الكامل. للاشتراك الشهري اختر «دفعة كاملة فقط» لكل فترة شهرية.
            </Alert>
            <AgreementFields
              value={value.agreement}
              disabled={busy || locked}
              onChange={(agreement) => setValue({ ...value, agreement })}
            />
            <Field label="سياسة تسجيل الخطة">
              {(p) => (
                <Select
                  {...p}
                  value={value.policyId}
                  onChange={(e) =>
                    setValue({ ...value, policyId: e.target.value, policyVersionId: '' })
                  }
                >
                  <option value="">غير محددة</option>
                  {policies.data
                    ?.filter(
                      (p) =>
                        p.category === 'registration' && (!p.branchId || p.branchId === branchId),
                    )
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </Select>
              )}
            </Field>
            <Field label="نسخة سياسة الخطة">
              {(p) => (
                <Select
                  {...p}
                  value={value.policyVersionId}
                  disabled={!value.policyId || versions.isPending}
                  onChange={(e) => setValue({ ...value, policyVersionId: e.target.value })}
                >
                  <option value="">غير محددة</option>
                  {value.policyVersionId &&
                  !versions.data?.pages.some((p) =>
                    p.versions.some((v) => v.id === value.policyVersionId),
                  ) ? (
                    <option value={value.policyVersionId}>النسخة المحفوظة سابقًا</option>
                  ) : null}
                  {versions.data?.pages
                    .flatMap((p) => p.versions)
                    .map((v) => (
                      <option key={v.id} value={v.id}>
                        الإصدار {v.versionNumber} · {labels[v.status]}
                      </option>
                    ))}
                </Select>
              )}
            </Field>
            {versions.hasNextPage ? (
              <Button
                loading={versions.isFetchingNextPage}
                onClick={() => void versions.fetchNextPage()}
              >
                نسخ سياسة أقدم
              </Button>
            ) : null}
            <Field label="سبب الإجراء" required>
              {(p) => (
                <Input
                  {...p}
                  value={value.reason}
                  maxLength={1000}
                  onChange={(e) => setValue({ ...value, reason: e.target.value })}
                />
              )}
            </Field>
          </fieldset>
        </div>
      </Dialog>
      <Dialog
        open={discard}
        title="تجاهل المسودة غير المحفوظة؟"
        onOpenChange={(open) => !open && setDiscard(false)}
        footer={
          <Button variant="danger" onClick={onClose}>
            تجاهل المسودة
          </Button>
        }
      >
        <Button onClick={() => setDiscard(false)}>البقاء</Button>
      </Dialog>
    </>
  )
}
function Action({
  title,
  path,
  body,
  refresh,
  onClose,
}: {
  title: string
  path: string
  body: Record<string, unknown>
  refresh: () => Promise<void>
  onClose: () => void
}) {
  const [reason, setReason] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null)
  return (
    <Dialog
      open
      title={title}
      onOpenChange={(open) => !open && !busy && onClose()}
      footer={
        <Button
          loading={busy}
          onClick={async () => {
            setBusy(true)
            setError(null)
            try {
              await api(path, { method: 'POST', body: { ...body, reason } })
              await refresh()
              onClose()
            } catch (e) {
              setError(errorMessage(e))
            } finally {
              setBusy(false)
            }
          }}
        >
          {title}
        </Button>
      }
    >
      <div className="space-y-4">
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <Field label="سبب الإجراء" required>
          {(p) => (
            <Input
              {...p}
              value={reason}
              disabled={busy}
              maxLength={1000}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </Field>
      </div>
    </Dialog>
  )
}
