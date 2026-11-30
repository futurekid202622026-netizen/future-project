'use client'
import {
  quickRegistrationPolicySchema,
  registrationRulesComplete,
  type CourseRegistrationRules,
  type ServicePolicy,
  type ServicePolicyDetail,
  type ServicePolicyVersion,
} from '@fk/shared'
import { Alert, Button, Dialog, Field, Input, Select, Spinner } from '@fk/ui'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { api, ApiError } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { DraftGuard } from '@/components/draft-guard'
const fields = [
  {
    key: 'groupSelection',
    label: 'اختيار المجموعة',
    options: [
      ['family_choice', 'ولي الأمر يختار المجموعة'],
      ['staff_assignment', 'الإدارة تحدد المجموعة'],
    ],
  },
  {
    key: 'seatConfirmation',
    label: 'تأكيد المقعد',
    options: [
      ['before_payment', 'فور التسجيل، مع الدفع لاحقًا'],
      ['after_payment', 'بعد السداد'],
    ],
  },
  {
    key: 'learnerAccess',
    label: 'دخول المتعلم',
    options: [
      ['family_only', 'من حساب ولي الأمر فقط'],
      ['learner_allowed', 'السماح بحساب مستقل للمتعلم وفق شروط الخدمة'],
    ],
  },
] as const
export function QuickRegistrationSettings({
  serviceId,
  serviceName,
  policy,
  actor,
  branches,
  onClose,
  onSaved,
}: {
  serviceId: string
  serviceName: string
  policy: ServicePolicy | null
  actor: string
  branches: { id: string; name: string }[]
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const query = useQuery({
    queryKey: ['quick-registration', serviceId, policy?.id, actor],
    queryFn: ({ signal }) =>
      api<ServicePolicyDetail>(`/services/${serviceId}/policies/${policy!.id}`, { signal }),
    enabled: !!policy,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: 'always',
  })
  if (policy && (query.isPending || query.isError))
    return (
      <Dialog open title="قواعد الاشتراك" onOpenChange={(open) => !open && onClose()}>
        {query.isError ? (
          <Alert tone="danger">
            {errorMessage(query.error)}
            <Button onClick={() => void query.refetch()}>إعادة المحاولة</Button>
          </Alert>
        ) : (
          <Spinner />
        )}
      </Dialog>
    )
  return (
    <Editor
      key={`${actor}:${policy?.id ?? 'new'}`}
      serviceId={serviceId}
      serviceName={serviceName}
      policy={policy}
      initial={query.data?.versions[0] ?? null}
      branches={branches}
      onClose={onClose}
      onSaved={onSaved}
    />
  )
}
function Editor({
  serviceId,
  serviceName,
  policy,
  initial,
  branches,
  onClose,
  onSaved,
}: {
  serviceId: string
  serviceName: string
  policy: ServicePolicy | null
  initial: ServicePolicyVersion | null
  branches: { id: string; name: string }[]
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const [policyId] = useState(() => policy?.id ?? crypto.randomUUID())
  const [baseline] = useState(() => ({
    name: policy?.name ?? `قواعد اشتراك ${serviceName}`.slice(0, 200),
    branchId: policy?.branchId ?? '',
    content: initial?.content ?? '',
    registrationRules:
      initial?.registrationRules ??
      ({
        schemaVersion: 1,
        groupSelection: null,
        seatConfirmation: null,
        learnerAccess: null,
      } as CourseRegistrationRules),
  }))
  const [value, setValue] = useState(baseline),
    [expected, setExpected] = useState(initial),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [conflict, setConflict] = useState(false),
    [discard, setDiscard] = useState(false)
  const dirty = JSON.stringify(value) !== JSON.stringify(baseline),
    canSave =
      registrationRulesComplete(value.registrationRules) &&
      !!value.name.trim() &&
      expected?.status !== 'submitted'
  const close = () => !busy && (dirty ? setDiscard(true) : onClose())
  const save = async () => {
    setBusy(true)
    setError('')
    try {
      const parsed = quickRegistrationPolicySchema.safeParse({
        policyId,
        name: value.name,
        branchId: value.branchId || null,
        content: value.content,
        registrationRules: value.registrationRules,
        expectedVersionId: expected?.id ?? null,
        expectedRevision: expected?.revision ?? null,
      })
      if (!parsed.success) throw new Error('حدد اختيارات الاشتراك الثلاثة قبل الحفظ.')
      await api(`/services/${serviceId}/policies/quick-registration`, {
        method: 'POST',
        body: parsed.data,
      })
      await onSaved()
      toast.success('حُفظت قواعد الاشتراك وتفعّلت')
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
        canSave={canSave && !conflict}
      />
      <Dialog
        open
        title="قواعد الاشتراك"
        description="اختر القواعد ثم احفظها بخطوة واحدة. النسخ القديمة تظل محفوظة."
        onOpenChange={(open) => !open && close()}
        footer={
          <Button
            loading={busy}
            disabled={!canSave || conflict}
            onClick={() => void save().catch(() => undefined)}
          >
            حفظ وتفعيل
          </Button>
        }
      >
        <div className="min-w-0 space-y-4">
          <p className="text-sm text-muted">
            التطبيق:{' '}
            {value.branchId
              ? (branches.find((b) => b.id === value.branchId)?.name ?? 'الفرع المحدد')
              : 'الخدمة كلها'}
            . تتفعل القواعد اليوم بواسطة حسابك؛ حفظها لا يسجل متعلمًا أو ينشئ فاتورة.
          </p>
          {error ? <Alert tone="danger">{error}</Alert> : null}
          {expected?.status === 'submitted' ? (
            <Alert>
              هذه القواعد قيد مراجعة حالية. افتح التفاصيل لإكمال المراجعة أو إعادتها للتعديل.
            </Alert>
          ) : null}
          {conflict ? (
            <Button
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                try {
                  const fresh = await api<ServicePolicyDetail>(
                    `/services/${serviceId}/policies/${policyId}`,
                  )
                  setExpected(fresh.versions[0] ?? null)
                  setConflict(false)
                  setError('تم تحميل آخر حفظ. اختياراتك محفوظة هنا؛ راجعها قبل الحفظ.')
                } catch (e) {
                  setError(errorMessage(e))
                } finally {
                  setBusy(false)
                }
              }}
            >
              تحميل آخر حفظ مع الاحتفاظ باختياراتي
            </Button>
          ) : null}
          {fields.map((field) => (
            <Field key={field.key} label={field.label} required>
              {(p) => (
                <Select
                  {...p}
                  disabled={busy || expected?.status === 'submitted'}
                  value={value.registrationRules[field.key] ?? ''}
                  onChange={(e) =>
                    setValue({
                      ...value,
                      registrationRules: {
                        ...value.registrationRules,
                        [field.key]: e.target.value || null,
                      },
                    })
                  }
                >
                  <option value="">اختر</option>
                  {field.options.map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          ))}
          <details className="rounded-lg border border-border p-3 text-sm">
            <summary className="cursor-pointer">تفاصيل إضافية</summary>
            <div className="mt-3 space-y-3">
              <Field label="اسم القواعد">
                {(p) => (
                  <Input
                    {...p}
                    value={value.name}
                    maxLength={200}
                    disabled={busy || !!policy}
                    onChange={(e) => setValue({ ...value, name: e.target.value })}
                  />
                )}
              </Field>
              <Field label="نطاق التطبيق">
                {(p) => (
                  <Select
                    {...p}
                    value={value.branchId}
                    disabled={busy || !!policy}
                    onChange={(e) => setValue({ ...value, branchId: e.target.value })}
                  >
                    <option value="">الخدمة كلها</option>
                    {value.branchId && !branches.some((b) => b.id === value.branchId) ? (
                      <option value={value.branchId}>الفرع المسجل</option>
                    ) : null}
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="تعليمات إضافية (اختياري)">
                {(p) => (
                  <textarea
                    {...p}
                    className="min-h-24 w-full rounded-lg border border-border bg-surface p-2"
                    maxLength={20000}
                    disabled={busy || expected?.status === 'submitted'}
                    value={value.content}
                    onChange={(e) => setValue({ ...value, content: e.target.value })}
                  />
                )}
              </Field>
            </div>
          </details>
        </div>
      </Dialog>
      <Dialog
        open={discard}
        title="تجاهل التغييرات؟"
        onOpenChange={setDiscard}
        footer={
          <Button variant="danger" onClick={onClose}>
            تجاهل وإغلاق
          </Button>
        }
      >
        <Button onClick={() => setDiscard(false)}>متابعة التعديل</Button>
      </Dialog>
    </>
  )
}
