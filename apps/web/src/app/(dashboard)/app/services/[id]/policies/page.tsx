'use client'

import {
  SERVICE_POLICY_CATEGORIES,
  type ServicePolicy,
  type ServicePolicyDetail,
  type ServicePolicyVersion,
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
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { useState } from 'react'
import { toast } from 'sonner'
import { api, ApiError } from '@/lib/api'
import { useBranch } from '@/lib/branch'
import { readAllPages } from '@/lib/hooks'
import { errorMessage } from '@/lib/errors'
import { formatDate, formatDateTime } from '@/lib/format'
import { useMe } from '@/lib/session'
import { serviceActorKey, useServiceList } from '@/lib/service-scopes'
import { DraftGuard } from '@/components/draft-guard'
import {
  RegistrationRulesEditor,
  RegistrationRulesSummary,
} from '@/components/registration-policy-rules'
import styles from '@/components/staff-service-assignments.module.css'
import { QuickRegistrationSettings } from '@/components/quick-registration-settings'

const labels: Record<string, string> = {
  registration: 'التسجيل',
  billing: 'الفوترة',
  attendance: 'الحضور',
  family_access: 'حقوق الأسرة',
  report_publishing: 'نشر التقارير',
  documents: 'المستندات',
  other: 'أخرى',
  draft: 'مسودة',
  submitted: 'بانتظار الاعتماد',
  returned: 'معادة للتعديل',
  approved: 'معتمدة',
}
type Owner = { id: string; name: string; status: string }
const textArea =
  'min-h-40 w-full resize-y rounded-(--radius-control) border border-border bg-surface px-3 py-2 text-sm text-fg focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60'
export default function PoliciesPage() {
  const { id } = useParams<{ id: string }>(),
    me = useMe(),
    actor = serviceActorKey(me)
  const admin = me.role === 'super_admin',
    client = useQueryClient(),
    { branches } = useBranch()
  const [selected, setSelected] = useState<ServicePolicy | null>(null),
    [creating, setCreating] = useState(false),
    [quick, setQuick] = useState<{ policy: ServicePolicy | null } | null>(null)
  const service = useQuery({
    queryKey: ['policy-service', id, actor],
    queryFn: ({ signal }) => api<{ id: string; name: string }>(`/services/${id}`, { signal }),
    enabled: admin,
    staleTime: 0,
    refetchOnWindowFocus: 'always',
  })
  const list = useServiceList<ServicePolicy>(
    ['service-policies', id, actor],
    `/services/${id}/policies`,
    {},
    admin,
  )
  const owners = useQuery({
    queryKey: ['policy-owners', actor],
    queryFn: ({ signal }) => readAllPages<Owner>('/users', {}, signal),
    enabled: admin && !!selected,
    staleTime: 0,
  })
  const refresh = async () => {
    await client.invalidateQueries({ queryKey: ['service-policies', id] })
  }
  const registrationPolicies = list.items.filter((p) => p.category === 'registration')
  const singleRegistration =
    !list.hasNextPage && registrationPolicies.length === 1 ? registrationPolicies[0]! : null
  if (!admin) return <Alert tone="danger">إدارة سياسات الخدمات متاحة لمدير النظام فقط.</Alert>
  if (service.isPending) return <Spinner label="جارٍ تحميل الخدمة…" />
  if (service.isError || list.isError || (!!selected && owners.isError))
    return (
      <Alert tone="danger">
        {errorMessage(service.error ?? list.error ?? owners.error)}
        <Button
          variant="outline"
          onClick={() => {
            void service.refetch()
            void list.refetch()
            void owners.refetch()
          }}
        >
          إعادة المحاولة
        </Button>
      </Alert>
    )
  return (
    <div className="min-w-0">
      <Link href="/app/services" className="mb-3 inline-block text-link underline">
        العودة للخدمات والمجموعات
      </Link>
      <PageHeader
        title={`إعدادات ${service.data.name}`}
        description="قواعد الاشتراك بثلاثة اختيارات وحفظ مباشر."
        actions={
          <Button
            disabled={list.isPending || list.isError}
            onClick={() => setQuick({ policy: singleRegistration })}
          >
            {registrationPolicies.length > 1 ? 'إضافة قواعد اشتراك' : 'ضبط قواعد الاشتراك'}
          </Button>
        }
      />
      <Alert tone="info" className="mb-5">
        تحفظ هنا وثائق السياسات واختيارات تسجيل الكورس. اعتمادها لا يغيّر رسومًا أو تسجيلًا أو
        حقوقًا قائمة تلقائيًا؛ يتحقق التسجيل الفعلي من الإصدار والاتفاق والسعة وشروطه عند تنفيذه.
      </Alert>
      <details className="mb-5 rounded-xl border border-border bg-surface p-4 text-sm">
        <summary className="cursor-pointer font-bold">كيفية إعداد قواعد الاشتراك</summary>
        <ol className="mt-3 list-inside list-decimal space-y-2 leading-relaxed">
          <li>اضغط «ضبط قواعد الاشتراك»، وحدد اختيار المجموعة وتأكيد المقعد ودخول المتعلم.</li>
          <li>اضغط «حفظ وتفعيل». يحفظ النظام النسخة والمسؤول وتاريخ التفعيل تلقائيًا.</li>
          <li>حدد السعر والسن والسعة من خطة المجموعة. لا تحتاج خطوات إرسال واعتماد منفصلة هنا.</li>
        </ol>
        <p className="mt-3 text-muted">
          يمكنك إنشاء المجموعة أولًا. لا يلزم إنشاء باقي أنواع السياسات لتجهيز خطة التسجيل، والسعر
          والدفعات يحددان في خطة المجموعة.
        </p>
      </details>
      <details className="mb-5 rounded-xl border border-border p-3 text-sm">
        <summary className="cursor-pointer text-muted">سياسات متقدمة</summary>
        <p className="my-3 text-muted">
          للوثائق الأخرى أو المراجعة اليدوية وتحديد مواعيد مستقبلية.
        </p>
        <Button variant="outline" onClick={() => setCreating(true)}>
          إضافة سياسة
        </Button>
      </details>
      {list.isPending ? (
        <Spinner />
      ) : !list.items.length ? (
        <Card>لم تضبط قواعد الاشتراك بعد. ابدأ من «ضبط قواعد الاشتراك».</Card>
      ) : (
        <div className="grid min-w-0 gap-3 md:grid-cols-2">
          {list.items.map((policy) => (
            <Card key={policy.id} className="min-w-0">
              <h2 className="break-words font-bold">{policy.name}</h2>
              <p className="my-2 text-sm text-muted">
                {labels[policy.category]} ·{' '}
                {policy.branchId
                  ? (branches.find((b) => b.id === policy.branchId)?.name ?? 'فرع محدد')
                  : 'على مستوى الخدمة'}
              </p>
              {policy.category === 'registration' ? (
                <Button className="me-2 mb-2" onClick={() => setQuick({ policy })}>
                  تعديل قواعد الاشتراك
                </Button>
              ) : null}
              <Button
                variant="outline"
                onClick={() => setSelected(policy)}
                aria-label={`عرض إصدارات ${policy.name}`}
              >
                عرض الإصدارات
              </Button>
            </Card>
          ))}
        </div>
      )}
      {list.hasNextPage ? (
        <Button
          className="mt-4"
          variant="outline"
          loading={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          تحميل سياسات أخرى
        </Button>
      ) : null}
      {selected ? (
        <PolicyDetail
          key={`${actor}:${selected.id}`}
          serviceId={id}
          policy={selected}
          owners={owners.data ?? []}
          onClose={() => setSelected(null)}
        />
      ) : null}
      {creating ? (
        <NewPolicy
          serviceId={id}
          branches={branches}
          onClose={() => setCreating(false)}
          onSaved={async (policy) => {
            await refresh()
            setSelected(policy)
            setCreating(false)
          }}
        />
      ) : null}
      {quick ? (
        <QuickRegistrationSettings
          key={`${actor}:${quick.policy?.id ?? 'new'}`}
          serviceId={id}
          serviceName={service.data.name}
          policy={quick.policy}
          actor={actor}
          branches={branches}
          onClose={() => setQuick(null)}
          onSaved={refresh}
        />
      ) : null}
    </div>
  )
}
function NewPolicy({
  serviceId,
  branches,
  onClose,
  onSaved,
}: {
  serviceId: string
  branches: { id: string; name: string }[]
  onClose: () => void
  onSaved: (policy: ServicePolicy) => Promise<void>
}) {
  const [value, setValue] = useState({ name: '', category: 'other', branchId: '', reason: '' }),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null),
    [discarding, setDiscarding] = useState(false)
  const dirty = !!(value.name || value.branchId || value.reason || value.category !== 'other')
  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      const result = await api<{ policy: ServicePolicy }>(`/services/${serviceId}/policies`, {
        method: 'POST',
        body: { ...value, branchId: value.branchId || null },
      })
      toast.success('أُنشئت السياسة ومسودتها الأولى')
      await onSaved(result.policy)
    } catch (err) {
      setError(errorMessage(err))
      throw err
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <DraftGuard dirty={dirty && !busy} save={save} discard={onClose} />
      <Dialog
        open
        onOpenChange={(open) => !open && !busy && (dirty ? setDiscarding(true) : onClose())}
        title="إضافة سياسة"
        description="نطاق السياسة واسمها ثابتان بعد الإنشاء. يبدأ المحتوى بمسودة قابلة للاستكمال."
        footer={
          <Button loading={busy} onClick={() => void save().catch(() => undefined)}>
            إنشاء المسودة
          </Button>
        }
      >
        <div className="grid gap-4">
          {error ? <Alert tone="danger">{error}</Alert> : null}
          <Field label="اسم السياسة" required>
            {(p) => (
              <Input
                {...p}
                value={value.name}
                maxLength={200}
                disabled={busy}
                onChange={(e) => setValue({ ...value, name: e.target.value })}
              />
            )}
          </Field>
          <Field label="نوع السياسة" required>
            {(p) => (
              <Select
                {...p}
                value={value.category}
                disabled={busy}
                onChange={(e) => setValue({ ...value, category: e.target.value })}
              >
                {SERVICE_POLICY_CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {labels[category]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="نطاق الفرع">
            {(p) => (
              <Select
                {...p}
                value={value.branchId}
                disabled={busy}
                onChange={(e) => setValue({ ...value, branchId: e.target.value })}
              >
                <option value="">على مستوى الخدمة</option>
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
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
      <Discard open={discarding} onStay={() => setDiscarding(false)} onDiscard={onClose} />
    </>
  )
}
function PolicyDetail({
  serviceId,
  policy,
  owners,
  onClose,
}: {
  serviceId: string
  policy: ServicePolicy
  owners: Owner[]
  onClose: () => void
}) {
  const me = useMe(),
    actor = serviceActorKey(me),
    base = `/services/${serviceId}/policies/${policy.id}`
  const query = useInfiniteQuery({
    queryKey: ['policy-versions', policy.id, actor],
    queryFn: ({ pageParam, signal }) =>
      api<ServicePolicyDetail>(base, { query: { limit: 20, cursor: pageParam }, signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
    refetchInterval: 30000,
  })
  const [editor, setEditor] = useState<ServicePolicyVersion | null>(null),
    [action, setAction] = useState<{
      version: ServicePolicyVersion
      kind: 'submit' | 'return' | 'approve'
    } | null>(null),
    [newVersion, setNewVersion] = useState(false)
  const refresh = async () => {
    await query.refetch()
  }
  if (query.isPending) return <Spinner />
  if (query.isError)
    return (
      <Alert tone="danger">
        {errorMessage(query.error)}
        <Button variant="outline" onClick={() => void query.refetch()}>
          إعادة المحاولة
        </Button>
      </Alert>
    )
  const detail = query.data.pages[0]!,
    versions = query.data.pages.flatMap((page) => page.versions),
    latest = versions[0]
  const ownerName = (id: string | null) =>
    owners.find((owner) => owner.id === id)?.name ?? 'غير محدد أو غير متاح'
  return (
    <section className="mt-7 min-w-0" aria-label={`إصدارات ${policy.name}`}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="break-words text-lg font-bold">{policy.name}</h2>
        <div className="flex flex-wrap gap-2">
          {latest?.status === 'approved' ? (
            <Button onClick={() => setNewVersion(true)}>إصدار جديد</Button>
          ) : null}
          <Button variant="ghost" onClick={onClose}>
            إغلاق الإصدارات
          </Button>
        </div>
      </div>
      <Alert tone="info" className="mb-4">
        {detail.effectiveVersionId
          ? 'توجد نسخة معتمدة سارية حسب تاريخ المؤسسة.'
          : 'لا توجد نسخة معتمدة سارية حاليًا.'}{' '}
        الإصدار الأحدث الموافق لتاريخ السريان يسبق الإصدارات الأقدم، حتى لو كانت مجدولة. نطاق الخدمة
        ونطاق الفرع سجلان مستقلان؛ لا يوجد دمج تلقائي بين سياساتهما.
      </Alert>
      <div className="grid min-w-0 gap-4">
        {versions.map((version) => (
          <Card
            key={version.id}
            className="min-w-0"
            role="region"
            aria-label={`الإصدار ${version.versionNumber}`}
          >
            <div className="flex flex-wrap justify-between gap-2">
              <h3 className="font-bold">الإصدار {version.versionNumber}</h3>
              <div className="flex flex-wrap gap-2">
                <Badge>{labels[version.status]}</Badge>
                {version.id === detail.effectiveVersionId ? (
                  <Badge tone="success">ساري الآن</Badge>
                ) : null}
              </div>
            </div>
            <p className="my-2 text-sm text-muted">
              المسؤول: {ownerName(version.ownerUserId)} · يبدأ:{' '}
              {version.effectiveFrom ? formatDate(version.effectiveFrom) : 'غير محدد'}
            </p>
            <p className="whitespace-pre-wrap break-words text-sm">
              {version.content || 'المحتوى غير محدد بعد.'}
            </p>
            {policy.category === 'registration' ? (
              <RegistrationRulesSummary rules={version.registrationRules} />
            ) : null}
            <p className="mt-3 break-words text-xs text-muted">
              آخر تغيير: {formatDateTime(version.updatedAt)} · {ownerName(version.updatedBy)} ·
              السبب: {version.reason}
            </p>
            {version.approvedAt ? (
              <p className="mt-2 text-xs text-muted">
                اعتمدها {ownerName(version.approvedBy)} في {formatDateTime(version.approvedAt)}
              </p>
            ) : null}
            <div className="mt-4 flex flex-wrap gap-2">
              {['draft', 'returned'].includes(version.status) ? (
                <>
                  <Button variant="outline" onClick={() => setEditor(version)}>
                    تعديل المسودة
                  </Button>
                  <Button onClick={() => setAction({ version, kind: 'submit' })}>
                    إرسال للاعتماد
                  </Button>
                </>
              ) : version.status === 'submitted' ? (
                <>
                  <Button onClick={() => setAction({ version, kind: 'approve' })}>
                    اعتماد الإصدار
                  </Button>
                  <Button variant="outline" onClick={() => setAction({ version, kind: 'return' })}>
                    إعادة للتعديل
                  </Button>
                </>
              ) : null}
            </div>
          </Card>
        ))}
      </div>
      {query.hasNextPage ? (
        <Button
          className="mt-4"
          variant="outline"
          loading={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          تحميل إصدارات أقدم
        </Button>
      ) : null}
      {editor ? (
        <DraftEditor
          base={base}
          initial={editor}
          registrationPolicy={policy.category === 'registration'}
          owners={owners}
          onClose={() => setEditor(null)}
          refresh={refresh}
        />
      ) : null}
      {action ? (
        <PolicyAction
          title={
            { submit: 'إرسال للاعتماد', return: 'إعادة للتعديل', approve: 'اعتماد الإصدار' }[
              action.kind
            ]
          }
          onClose={() => setAction(null)}
          apply={async (reason) => {
            await api(`${base}/versions/${action.version.id}/actions`, {
              method: 'POST',
              body: { action: action.kind, expectedRevision: action.version.revision, reason },
            })
            await refresh()
            setAction(null)
          }}
        />
      ) : null}
      {newVersion && latest ? (
        <PolicyAction
          title="إصدار جديد"
          onClose={() => setNewVersion(false)}
          apply={async (reason) => {
            await api(`${base}/versions`, {
              method: 'POST',
              body: { expectedLatestVersion: latest.versionNumber, reason },
            })
            await refresh()
            setNewVersion(false)
          }}
        />
      ) : null}
    </section>
  )
}
function DraftEditor({
  base,
  initial,
  registrationPolicy,
  owners,
  onClose,
  refresh,
}: {
  base: string
  initial: ServicePolicyVersion
  registrationPolicy: boolean
  owners: Owner[]
  onClose: () => void
  refresh: () => Promise<void>
}) {
  const initialValue = {
    content: initial.content,
    registrationRules: initial.registrationRules,
    ownerUserId: initial.ownerUserId ?? '',
    effectiveFrom: initial.effectiveFrom ?? '',
    reason: '',
  }
  const [value, setValue] = useState(initialValue),
    [revision, setRevision] = useState(initial.revision),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null),
    [conflict, setConflict] = useState(false),
    [locked, setLocked] = useState(false),
    [discarding, setDiscarding] = useState(false)
  const dirty = JSON.stringify(value) !== JSON.stringify(initialValue)
  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      await api(`${base}/versions/${initial.id}`, {
        method: 'PUT',
        body: {
          ...value,
          ownerUserId: value.ownerUserId || null,
          effectiveFrom: value.effectiveFrom || null,
          expectedRevision: revision,
        },
      })
      await refresh()
      toast.success('حُفظت مسودة السياسة')
      onClose()
    } catch (err) {
      setError(errorMessage(err))
      setConflict(err instanceof ApiError && err.status === 409)
      throw err
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <DraftGuard dirty={dirty && !busy} save={save} discard={onClose} canSave={!locked} />
      <Dialog
        open
        onOpenChange={(open) => !open && !busy && (dirty ? setDiscarding(true) : onClose())}
        title="تعديل مسودة السياسة"
        description="يمكن حفظ محتوى غير مكتمل. يلزم المحتوى والمسؤول وتاريخ السريان قبل الإرسال للاعتماد."
        footer={
          <Button
            loading={busy}
            disabled={locked}
            onClick={() => void save().catch(() => undefined)}
          >
            حفظ المسودة
          </Button>
        }
      >
        <div className="grid min-w-0 gap-4">
          {error ? <Alert tone="danger">{error}</Alert> : null}
          {conflict ? (
            <Button
              variant="outline"
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                try {
                  const current = await api<ServicePolicyDetail>(base)
                  const latest = current.versions.find((version) => version.id === initial.id)
                  if (!latest) throw new Error('الإصدار غير متاح في القائمة الحالية')
                  setRevision(latest.revision)
                  setLocked(!['draft', 'returned'].includes(latest.status))
                  setConflict(false)
                  setError(
                    ['draft', 'returned'].includes(latest.status)
                      ? 'حُمّلت أحدث حالة. راجع مسودتك ثم احفظها؛ النص الذي كتبته محفوظ.'
                      : 'الإصدار لم يعد قابلًا للتعديل. مسودتك ما زالت هنا لنسخها عند الحاجة.',
                  )
                  await refresh()
                } catch (err) {
                  setError(errorMessage(err))
                } finally {
                  setBusy(false)
                }
              }}
            >
              تحميل أحدث حالة مع حفظ المسودة
            </Button>
          ) : null}
          <Field label="محتوى السياسة">
            {(p) => (
              <textarea
                {...p}
                className={textArea}
                maxLength={20000}
                value={value.content}
                disabled={busy || locked}
                onChange={(e) => setValue({ ...value, content: e.target.value })}
              />
            )}
          </Field>
          <Field label="مسؤول السياسة">
            {(p) => (
              <Select
                {...p}
                value={value.ownerUserId}
                disabled={busy || locked}
                onChange={(e) => setValue({ ...value, ownerUserId: e.target.value })}
              >
                <option value="">غير محدد</option>
                {value.ownerUserId && !owners.some((owner) => owner.id === value.ownerUserId) ? (
                  <option value={value.ownerUserId}>المسؤول المسجل سابقًا</option>
                ) : null}
                {owners.map((owner) => (
                  <option key={owner.id} value={owner.id} disabled={owner.status !== 'active'}>
                    {owner.name}
                    {owner.status !== 'active' ? ' (موقوف)' : ''}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="تاريخ السريان">
            {(p) => (
              <Input
                {...p}
                className={styles.date}
                type="date"
                value={value.effectiveFrom}
                disabled={busy || locked}
                onChange={(e) => setValue({ ...value, effectiveFrom: e.target.value })}
              />
            )}
          </Field>
          {registrationPolicy ? (
            <RegistrationRulesEditor
              rules={value.registrationRules}
              disabled={busy || locked}
              onChange={(registrationRules) => setValue({ ...value, registrationRules })}
            />
          ) : null}
          <Reason
            value={value.reason}
            disabled={busy || locked}
            onChange={(reason) => setValue({ ...value, reason })}
          />
        </div>
      </Dialog>
      <Discard open={discarding} onStay={() => setDiscarding(false)} onDiscard={onClose} />
    </>
  )
}
function PolicyAction({
  title,
  apply,
  onClose,
}: {
  title: string
  apply: (reason: string) => Promise<void>
  onClose: () => void
}) {
  const [reason, setReason] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null)
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && !busy && onClose()}
      title={title}
      description="الاعتماد يحفظ نسخة ثابتة. يتحدد سريانها بتاريخ المؤسسة؛ إصدار أحدث ساري يسبق النسخ الأقدم، ولا يعيد حساب رسوم أو يغيّر اتفاقًا سابقًا."
      footer={
        <Button
          loading={busy}
          onClick={async () => {
            setBusy(true)
            setError(null)
            try {
              await apply(reason)
              toast.success('تم تسجيل الإجراء')
            } catch (err) {
              setError(errorMessage(err))
            } finally {
              setBusy(false)
            }
          }}
        >
          {title}
        </Button>
      }
    >
      <div className="grid gap-4">
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <Reason value={reason} disabled={busy} onChange={setReason} />
      </div>
    </Dialog>
  )
}
function Reason({
  value,
  disabled,
  onChange,
}: {
  value: string
  disabled: boolean
  onChange: (value: string) => void
}) {
  return (
    <Field label="سبب الإجراء" required>
      {(p) => (
        <Input
          {...p}
          maxLength={1000}
          value={value}
          disabled={disabled}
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
      onOpenChange={(value) => !value && onStay()}
      title="تجاهل المسودة غير المحفوظة؟"
      footer={
        <>
          <Button variant="outline" onClick={onStay}>
            البقاء
          </Button>
          <Button onClick={onDiscard}>تجاهل المسودة</Button>
        </>
      }
    >
      <p>لم تُحفظ التغييرات الحالية بعد.</p>
    </Dialog>
  )
}
