'use client'

import { zodResolver } from '@hookform/resolvers/zod'
import {
  canAdmitLearner,
  type LearnerIdentityDetail,
  type LearnerRegistryRecord,
  uuidSchema,
} from '@fk/shared'
import { Alert, Badge, Button, buttonClasses, Card, PageHeader, Skeleton } from '@fk/ui'
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { ArrowRight, Building2, GraduationCap, Pencil, UserRound } from 'lucide-react'
import Link from 'next/link'
import { useParams, useSearchParams } from 'next/navigation'
import { useRef, useState } from 'react'
import { useForm, type FieldPath } from 'react-hook-form'
import { toast } from 'sonner'
import { DraftGuard } from '@/components/draft-guard'
import { QueryState } from '@/components/query-state'
import { BillingNotificationContactCard } from '@/components/billing-notification-contact'
import { api, ApiError } from '@/lib/api'
import { errorMessage, fieldErrors } from '@/lib/errors'
import { age, formatDate, STATUS_LABELS } from '@/lib/format'
import { safeListReturn } from '@/lib/list-context'
import { requestNavigation } from '@/lib/navigation'
import { can } from '@/lib/session'
import { IdentityFields, identityValuesSchema, type IdentityValues } from '../identity-fields'
import { useLearnerContext } from '../learner-context'

type LearnerRecord = LearnerIdentityDetail | LearnerRegistryRecord
type FullLearner =
  LearnerIdentityDetail | Extract<LearnerRegistryRecord, { accessLevel: 'identity' }>
const isIdentity = (learner: LearnerRecord): learner is FullLearner =>
  !('accessLevel' in learner) || learner.accessLevel === 'identity'

export default function LearnerPage() {
  const { id } = useParams<{ id: string }>()
  const params = useSearchParams()
  const context = useLearnerContext()
  const returnTo = safeListReturn(params.get('returnTo'), '/app/learners')
  const validId = uuidSchema.safeParse(id).success
  const query = useQuery({
    queryKey: ['learner', id, context.actor, context.branchId],
    queryFn: ({ signal }) => api<LearnerRecord>(`${context.endpoint}/${id}`, { signal }),
    enabled: context.read && context.branchReady && validId,
    refetchOnWindowFocus: true,
    refetchOnReconnect: 'always',
    refetchInterval: context.adminRegistry ? false : 30000,
  })
  return (
    <div className="min-w-0">
      <Link
        href={returnTo}
        className="mb-3 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-link hover:underline"
      >
        <ArrowRight className="size-4" aria-hidden />
        العودة للمتعلمين
      </Link>
      <PageHeader
        title="ملف المتعلم"
        description="بيانات الهوية والخدمات الفعلية المتاحة ضمن الصلاحيات."
      />
      {!context.read ? (
        <Alert tone="danger">ليست لديك صلاحية عرض ملف المتعلم.</Alert>
      ) : !validId ? (
        <Alert tone="warning">رابط المتعلم غير صالح.</Alert>
      ) : !context.branchReady ? (
        <QueryState query={context.branchQuery}>{() => <Skeleton className="h-64" />}</QueryState>
      ) : (
        <QueryState query={query} loading={<Skeleton className="h-64" />}>
          {(learner) => (
            <LearnerProfile
              key={`${id}:${context.actor}:${context.branchId ?? 'all'}`}
              learner={learner}
              query={query}
            />
          )}
        </QueryState>
      )}
    </div>
  )
}

function LearnerProfile({
  learner,
  query,
}: {
  learner: LearnerRecord
  query: UseQueryResult<LearnerRecord>
}) {
  const { me, write, adminRegistry } = useLearnerContext()
  const [editing, setEditing] = useState(false)
  const [forbidden, setForbidden] = useState(false)
  const fresh = query.isSuccess && !query.isFetching && !query.isPaused
  if (forbidden)
    return (
      <Alert tone="danger" className="flex flex-wrap items-center justify-between gap-3">
        <span>تعذر الوصول إلى ملف المتعلم بعد محاولة الحفظ. تحقق من الصلاحيات قبل المتابعة.</span>
        <Button
          variant="outline"
          size="sm"
          loading={query.isFetching}
          onClick={async () => {
            const result = await query.refetch()
            if (result.isSuccess) {
              setEditing(false)
              setForbidden(false)
            }
          }}
        >
          إعادة المحاولة
        </Button>
      </Alert>
    )
  if (!isIdentity(learner)) return <BasicLearnerProfile learner={learner} />
  const nursery = learner.nurseryEnrollment
  const canEdit = write && (!('canEdit' in learner) || learner.canEdit)
  return (
    <div className="space-y-5">
      <Card className="rounded-2xl! shadow-none!">
        <div className="flex flex-wrap items-center gap-3">
          <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-primary/10 text-link">
            <UserRound className="size-6" aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 className="wrap-break-word text-xl font-bold">{learner.name}</h2>
            <p className="mt-1 text-sm text-muted">{age(learner.dob)}</p>
          </div>
          <Badge tone="neutral">
            {learner.origin === 'legacy_nursery' ? 'أنشئت من ملف حضانة' : 'أنشئت كهوية مستقلة'}
          </Badge>
        </div>
      </Card>
      <Card className="rounded-2xl! shadow-none!">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-bold">بيانات الهوية</h2>
          {canEdit && !editing ? (
            <Button variant="outline" size="sm" disabled={!fresh} onClick={() => setEditing(true)}>
              <Pencil className="size-4" aria-hidden />
              تعديل الهوية
            </Button>
          ) : null}
        </div>
        {editing && canEdit ? (
          <IdentityEditor
            learner={learner}
            query={query}
            onClose={() => setEditing(false)}
            onForbidden={() => setForbidden(true)}
          />
        ) : (
          <dl className="grid gap-4 sm:grid-cols-2">
            {[
              ['تاريخ الميلاد', formatDate(learner.dob)],
              [
                'النوع',
                learner.gender === 'boy' ? 'ولد' : learner.gender === 'girl' ? 'بنت' : 'غير محدد',
              ],
              ['العنوان', learner.address || 'غير مسجل'],
              ...(learner.origin === 'independent'
                ? [['فرع إنشاء الملف', learner.registrationBranchName ?? 'غير مسجل']]
                : []),
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-muted">{label}</dt>
                <dd className="mt-1 wrap-break-word font-medium">{value}</dd>
              </div>
            ))}
          </dl>
        )}
        {'editRestriction' in learner && learner.editRestriction ? (
          <p className="mt-4 text-sm text-muted">
            {learner.editRestriction === 'shared_branches'
              ? 'هذه الهوية مشتركة بين فروع مختلفة. تعديل بياناتها متاح لمدير النظام فقط.'
              : learner.editRestriction === 'outside_edit_scope'
                ? 'عرض الهوية متاح ضمن تكليفك الحالي، وتعديلها يحتاج نطاق عمل يسمح بذلك.'
                : 'لديك صلاحية عرض البيانات؛ تعديل الهوية يحتاج صلاحية مستقلة.'}
          </p>
        ) : null}
        {learner.origin === 'independent' ? (
          <p className="mt-4 text-xs leading-relaxed text-muted">
            فرع إنشاء الملف إداري، ولا يحدد فرع خدمة أو استحقاق مالي.
          </p>
        ) : null}
      </Card>
      {adminRegistry ? <BillingNotificationContactCard learnerId={learner.id} /> : null}
      {adminRegistry ? (
        <Card className="rounded-2xl! shadow-none!">
          <h2 className="font-bold">طلبات تسجيل الخدمات</h2>
          <p className="mt-2 text-sm text-muted">
            طلب مستقل ومسودة اتفاق سعر بتاريخ محفوظ؛ المقعد والاستحقاق يعرضان منفصلين.
          </p>
          <Link
            href={`/app/learners/${learner.id}/service-requests`}
            className="mt-3 inline-flex min-h-11 items-center text-link underline"
          >
            إدارة طلبات الخدمات
          </Link>
        </Card>
      ) : null}
      {adminRegistry ? (
        <Card className="rounded-2xl! shadow-none!">
          <h2 className="font-bold">روابط الأسرة وحقوق الخدمات</h2>
          <p className="mt-2 text-sm text-muted">
            ضبط علاقة ولي الأمر وحقوقه للخدمات خارج الحضانة بصورة مستقلة. لا ينشئ تسجيل كورس أو يغير
            حقوق الحضانة.
          </p>
          <Link
            href={`/app/learners/${learner.id}/family`}
            className={`${buttonClasses('outline', 'sm')} mt-4`}
          >
            إدارة روابط الأسرة
          </Link>
        </Card>
      ) : null}
      {nursery ? (
        <Card className="rounded-2xl! shadow-none!">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="inline-flex items-center gap-2 font-bold">
              <GraduationCap className="size-5 text-link" aria-hidden />
              قيد الحضانة
            </h2>
            <Badge tone={nursery.status === 'active' ? 'success' : 'neutral'}>
              {STATUS_LABELS[nursery.status] ?? nursery.status}
            </Badge>
          </div>
          <dl className="grid gap-4 sm:grid-cols-2">
            {[
              ['الفرع', nursery.branchName ?? 'غير مسجل'],
              ['الفصل', nursery.className ?? 'بدون فصل'],
              ['تاريخ الالتحاق', formatDate(nursery.enrollmentDate)],
              ...(nursery.withdrawnOn ? [['تاريخ الانسحاب', formatDate(nursery.withdrawnOn)]] : []),
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-muted">{label}</dt>
                <dd className="mt-1 wrap-break-word font-medium">{value}</dd>
              </div>
            ))}
          </dl>
          {nursery.deletedAt ? (
            <Alert tone="warning" className="mt-4">
              قيد الحضانة مؤرشف؛ الهوية محفوظة ولا تعني استمرار القيد.
            </Alert>
          ) : null}
          {can(me, 'students') && !nursery.deletedAt ? (
            <Link
              href={`/app/students/${nursery.id}`}
              className={`${buttonClasses('outline', 'sm')} mt-4`}
            >
              <Building2 className="size-4" aria-hidden />
              فتح ملف الحضانة
            </Link>
          ) : null}
        </Card>
      ) : adminRegistry ? (
        <Card className="rounded-2xl! shadow-none!">
          <h2 className="font-bold">الخدمات المسجلة</h2>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            لا يوجد قيد حضانة لهذا المتعلم. إنشاء الهوية لا يسجله في الحضانة أو أي كورس.
          </p>
          {canAdmitLearner(me.role, me.permissions) && !editing ? (
            <Link
              href={`/app/learners/${learner.id}/nursery/new`}
              aria-disabled={!fresh}
              onClick={(event) => {
                if (!fresh) event.preventDefault()
              }}
              className={`${buttonClasses('primary', 'sm')} mt-4 ${!fresh ? 'pointer-events-none opacity-50' : ''}`}
            >
              تسجيل في الحضانة
            </Link>
          ) : null}
        </Card>
      ) : (
        <p className="text-sm text-muted">قيد الحضانة غير معروض ضمن نطاق عملك الحالي.</p>
      )}
    </div>
  )
}

function BasicLearnerProfile({
  learner,
}: {
  learner: Extract<LearnerRegistryRecord, { accessLevel: 'basic' }>
}) {
  return (
    <Card className="rounded-2xl! shadow-none!">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <UserRound className="size-6 text-link" aria-hidden />
        <h2 className="wrap-break-word text-xl font-bold">{learner.name}</h2>
        <Badge>بيانات تعليمية أساسية</Badge>
      </div>
      <dl className="grid gap-4 sm:grid-cols-2">
        <div>
          <dt className="text-xs text-muted">العمر</dt>
          <dd className="mt-1 font-medium">{learner.ageYears} سنة</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">النوع</dt>
          <dd className="mt-1 font-medium">
            {learner.gender === 'boy' ? 'ولد' : learner.gender === 'girl' ? 'بنت' : 'غير محدد'}
          </dd>
        </div>
      </dl>
      <p className="mt-4 text-sm leading-relaxed text-muted">
        المتعلم ضمن الفصول أو المجموعات المسندة إليك. البيانات الخاصة وتعديل الهوية تحتاج صلاحيات
        مستقلة.
      </p>
    </Card>
  )
}

function IdentityEditor({
  learner,
  query,
  onClose,
  onForbidden,
}: {
  learner: FullLearner
  query: UseQueryResult<LearnerRecord>
  onClose: () => void
  onForbidden: () => void
}) {
  const client = useQueryClient()
  const { write, actor, branchId, endpoint } = useLearnerContext()
  const [baseline, setBaseline] = useState(learner)
  const [error, setError] = useState<string | null>(null)
  const [conflict, setConflict] = useState(false)
  const lock = useRef(false)
  const form = useForm<IdentityValues>({
    resolver: zodResolver(identityValuesSchema),
    defaultValues: {
      name: learner.name,
      dob: learner.dob,
      gender: learner.gender ?? '',
      address: learner.address,
    },
  })
  const fresh = query.isSuccess && !query.isFetching && !query.isPaused
  const save = useMutation({
    mutationFn: (values: IdentityValues) => {
      if (!write || !fresh || conflict || ('canEdit' in learner && !learner.canEdit))
        throw new ApiError(403, 'FORBIDDEN', 'Forbidden')
      return api<LearnerRecord>(`${endpoint}/${learner.id}`, {
        method: 'PATCH',
        body: { ...values, gender: values.gender || null, expectedRevision: baseline.revision },
      })
    },
    onSuccess: async () => {
      form.reset(form.getValues())
      toast.success('تم حفظ هوية المتعلم')
      for (const key of [
        'learner',
        'learners',
        'student',
        'students',
        'attendance',
        'report-students',
        'report-attendance',
      ])
        await client.invalidateQueries({ queryKey: [key] })
      onClose()
    },
    onError: (err) => {
      if (err instanceof ApiError && [403, 404].includes(err.status)) onForbidden()
      if (err instanceof ApiError && err.status === 409) setConflict(true)
      setError(errorMessage(err))
      const fields = fieldErrors(err)
      for (const key of ['name', 'dob', 'gender', 'address'] as FieldPath<IdentityValues>[])
        if (fields[key]) form.setError(key, { message: fields[key] })
    },
  })
  const submit = async () => {
    if (lock.current) throw new Error('A save is already in progress')
    lock.current = true
    try {
      if (!(await form.trigger())) throw new ApiError(400, 'VALIDATION_FAILED', 'Invalid identity')
      setError(null)
      await save.mutateAsync(form.getValues())
    } finally {
      lock.current = false
    }
  }
  return (
    <>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void submit().catch(() => undefined)
        }}
        className="space-y-4"
      >
        <IdentityFields form={form} disabled={save.isPending} />
        {conflict ? (
          <Alert tone="warning" className="space-y-3">
            <p>توجد نسخة أحدث من الهوية. احتفظنا بمسودتك ولم نستبدل بيانات الخادم.</p>
            <Button
              variant="outline"
              size="sm"
              loading={query.isFetching}
              onClick={async () => {
                const result = await query.refetch()
                if (!result.isSuccess || !result.data) return
                const latest = result.data
                if (!isIdentity(latest) || ('canEdit' in latest && !latest.canEdit)) {
                  onForbidden()
                  return
                }
                client.setQueryData(['learner', learner.id, actor, branchId], latest)
                setBaseline(latest)
                form.reset({
                  name: latest.name,
                  dob: latest.dob,
                  gender: latest.gender ?? '',
                  address: latest.address,
                })
                setConflict(false)
                setError(null)
              }}
            >
              تحميل أحدث نسخة وتجاهل المسودة
            </Button>
          </Alert>
        ) : error ? (
          <Alert tone="danger">{error}</Alert>
        ) : null}
        <div className="flex flex-wrap justify-end gap-3">
          <Button
            variant="ghost"
            disabled={save.isPending}
            onClick={() => requestNavigation(onClose)}
          >
            إلغاء التعديل
          </Button>
          <Button
            type="submit"
            loading={save.isPending}
            disabled={!write || !fresh || conflict || !form.formState.isDirty}
          >
            حفظ الهوية
          </Button>
        </div>
      </form>
      <DraftGuard
        dirty={form.formState.isDirty}
        canSave={write && fresh && !save.isPending && !conflict}
        save={submit}
        discard={() => form.reset()}
      />
    </>
  )
}
