'use client'

import { zodResolver } from '@hookform/resolvers/zod'
import { canAdmitLearner, canResource, type LearnerIdentityDetail } from '@fk/shared'
import { Alert, Button, Card, Checkbox, Field, Input, PageHeader, Select, Textarea } from '@fk/ui'
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useFieldArray, useForm, useWatch, type FieldPath } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { api, ApiError } from '@/lib/api'
import { useBranch } from '@/lib/branch'
import { errorMessage, fieldErrors } from '@/lib/errors'
import { formatDate, today, toMinor } from '@/lib/format'
import { readClassOptions, useClasses, useCommandKey } from '@/lib/hooks'
import { DraftGuard } from '@/components/draft-guard'
import { requestNavigation } from '@/lib/navigation'
import { can, canWrite, useMe } from '@/lib/session'

const money = z
  .string()
  .trim()
  .refine(
    (value) => value === '' || (/^\d+(\.\d{1,2})?$/.test(value) && Number(value) < 1e9),
    'مبلغ غير صالح',
  )

const schema = z.object({
  branchId: z.string().min(1, 'اختر الفرع'),
  classId: z.string(),
  name: z.string().trim().min(2, 'اكتب اسم الطفل كاملاً').max(200),
  dob: z.string().min(1, 'أدخل تاريخ الميلاد'),
  gender: z.enum(['', 'boy', 'girl']),
  address: z.string().trim().max(500),
  enrollmentDate: z.string(),
  guardians: z
    .array(
      z.object({
        name: z.string().trim().min(2, 'اكتب الاسم').max(200),
        phone: z.string().trim().min(8, 'أدخل رقم الهاتف'),
        relation: z.enum(['father', 'mother', 'guardian', 'other']),
        email: z.string().trim().max(254),
        job: z.string().trim().max(200),
        qualification: z.string().trim().max(200),
        nationalId: z
          .string()
          .trim()
          .refine((value) => value === '' || /^[0-9A-Za-z]{6,30}$/.test(value), 'رقم غير صالح'),
        canPickup: z.boolean(),
      }),
    )
    .min(1),
  primary: z.number().int().min(0),
  diseases: z.string().max(2000),
  allergies: z.string().max(2000),
  notes: z.string().max(4000),
  feeCycle: z.enum(['', 'monthly', 'annual']),
  shift: z.enum(['', 'morning', 'evening', 'both']),
  monthlyFee: money,
  annualFee: money,
  deliveryMethod: z.enum(['', 'nursery', 'guardian']),
  enrollmentPaymentMethod: z.enum(['', 'cash', 'wallet']),
  birthCertificateReceived: z.boolean(),
  receivedUniform: z.boolean(),
  receivedBooks: z.boolean(),
  pickups: z.array(
    z.object({
      name: z.string().trim().min(2, 'اكتب الاسم'),
      relation: z.string().trim().max(100),
      phone: z.string().trim(),
    }),
  ),
  consent: z.literal(true, { error: 'يجب الموافقة على تعليمات التسجيل' }),
})

type Values = z.input<typeof schema>

const INSTRUCTIONS = [
  'تسدد الرسوم من تاريخ 1 إلى 3 من كل شهر.',
  'في حالة الالتحاق منتصف الشهر تحتسب الرسوم شهراً كاملاً.',
  'الإجازات الرسمية لا تخصم من الرسوم، والحضانة غير مسؤولة عن أيام الغياب.',
  'لا ترحّل الرسوم للشهر التالي بسبب الغياب.',
  'الالتزام بمواعيد الحضانة: الصباحية 7:30–1:00 والمسائية 1:00–4:00.',
]

const emptyGuardian = (relation: 'father' | 'mother') => ({
  name: '',
  phone: '',
  relation,
  email: '',
  job: '',
  qualification: '',
  nationalId: '',
  canPickup: true,
})

const or = <T,>(value: T | '') => (value === '' ? undefined : value)

function registrationDetails(values: Values, access: { fees: boolean; health: boolean }) {
  return {
    branchId: values.branchId,
    classId: values.classId || null,
    enrollmentDate: values.enrollmentDate || undefined,
    guardians: values.guardians.map((guardian, index) => ({
      name: guardian.name,
      phone: guardian.phone,
      relation: guardian.relation,
      email: guardian.email || null,
      job: guardian.job,
      qualification: guardian.qualification,
      nationalId: guardian.nationalId || null,
      isPrimary: index === values.primary,
      canPickup: guardian.canPickup,
    })),
    ...(access.health
      ? { health: { diseases: values.diseases, allergies: values.allergies, notes: values.notes } }
      : {}),
    enrollment: {
      consent: values.consent,
      shift: or(values.shift) ?? null,
      deliveryMethod: or(values.deliveryMethod) ?? null,
      ...(access.fees
        ? {
            feeCycle: or(values.feeCycle) ?? null,
            monthlyFeeMinor: values.monthlyFee ? toMinor(values.monthlyFee) : 0,
            annualFeeMinor: values.annualFee ? toMinor(values.annualFee) : 0,
            enrollmentPaymentMethod: or(values.enrollmentPaymentMethod) ?? null,
          }
        : {}),
      birthCertificateReceived: values.birthCertificateReceived,
      receivedUniform: values.receivedUniform,
      receivedBooks: values.receivedBooks,
    },
    pickups: values.pickups.map((pickup) => ({
      name: pickup.name,
      relation: pickup.relation,
      phone: pickup.phone || null,
    })),
  }
}

export function StudentRegistrationForm({
  existingLearner,
}: {
  existingLearner?: { learner: LearnerIdentityDetail; query: UseQueryResult<LearnerIdentityDetail> }
}) {
  const router = useRouter()
  const client = useQueryClient()
  const me = useMe()
  const { branches, defaultBranchId } = useBranch()
  const [error, setError] = useState<string | null>(null)
  const [identity, setIdentity] = useState(existingLearner?.learner ?? null)
  const [conflict, setConflict] = useState(false)
  const [forbidden, setForbidden] = useState(false)
  const [saved, setSaved] = useState(false)
  const commandKey = useCommandKey()
  const lock = useRef(false)
  const focusAfterSave = useRef<FieldPath<Values> | null>(null)
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  const nursery = existingLearner?.query.data?.nurseryEnrollment
  const freshIdentity =
    !existingLearner ||
    (existingLearner.query.isSuccess &&
      !existingLearner.query.isFetching &&
      !existingLearner.query.isPaused)
  const allowed = identity ? canAdmitLearner(me.role, me.permissions) : canWrite(me, 'students')
  const canSave = allowed && freshIdentity && !conflict && !forbidden && !nursery
  const canReadClasses = canResource(me.role, me.permissions, 'classes', 'read')
  const registrationAccess = {
    fees: can(me, 'students.enrollment.fees'),
    health: me.role !== 'custom_staff' || can(me, 'students.health.write'),
  }

  const form = useForm<Values>({
    resolver: zodResolver(identity ? schema.extend({ name: z.string(), dob: z.string() }) : schema),
    defaultValues: {
      branchId: defaultBranchId ?? '',
      classId: '',
      name: identity?.name ?? '',
      dob: identity?.dob ?? '',
      gender: identity?.gender ?? '',
      address: identity?.address ?? '',
      enrollmentDate: today(),
      guardians: [emptyGuardian('father'), emptyGuardian('mother')],
      primary: 0,
      diseases: '',
      allergies: '',
      notes: '',
      feeCycle: 'monthly',
      shift: '',
      monthlyFee: '',
      annualFee: '',
      deliveryMethod: '',
      enrollmentPaymentMethod: '',
      birthCertificateReceived: false,
      receivedUniform: false,
      receivedBooks: false,
      pickups: [],
      consent: false as unknown as true,
    },
  })
  const { register, control, formState } = form
  const errors = formState.errors
  const guardians = useFieldArray({ control, name: 'guardians' })
  const pickups = useFieldArray({ control, name: 'pickups' })
  const branchId = useWatch({ control, name: 'branchId' })
  const primary = useWatch({ control, name: 'primary' })
  const legacyClasses = useClasses(branchId || null, !identity && Boolean(branchId))
  const admissionClasses = useQuery({
    queryKey: [
      'learner-admission-classes',
      branchId,
      me.id,
      me.role,
      me.customRoleId,
      me.scopeMode,
      me.permissions,
      me.branchIds,
      me.classIds,
    ],
    queryFn: ({ signal }) => readClassOptions({ branchId, status: 'active' }, signal),
    enabled: Boolean(identity) && allowed && canReadClasses && Boolean(branchId),
    refetchOnReconnect: 'always',
  })
  const classes = identity ? admissionClasses : legacyClasses
  const classChoicesReady =
    !identity || !canReadClasses || (classes.isSuccess && !classes.isFetching && !classes.isPaused)

  const create = useMutation({
    mutationFn: async (values: Values) => {
      if (!canSave) throw new ApiError(403, 'FORBIDDEN', 'Forbidden')
      if (identity) {
        if (!classChoicesReady)
          throw new ApiError(400, 'VALIDATION_FAILED', 'Wait for class choices before saving')
        if (
          !branches.some((branch) => branch.id === values.branchId) ||
          (values.classId &&
            (!canReadClasses ||
              !classes.data?.some(
                (item) => item.id === values.classId && item.branchId === values.branchId,
              )))
        )
          throw new ApiError(400, 'VALIDATION_FAILED', 'Choose an available branch and class')
        const body = {
          ...registrationDetails(values, registrationAccess),
          expectedRevision: identity.revision,
        }
        const result = await api<LearnerIdentityDetail>(
          `/learners/${identity.id}/nursery-enrollment`,
          {
            method: 'POST',
            body,
            idempotencyKey: commandKey(body),
          },
        )
        if (result.id !== identity.id || result.nurseryEnrollment?.id !== identity.id)
          throw new ApiError(502, 'INTERNAL', 'Registration response could not be confirmed')
        return { id: result.id }
      }
      return api<{ id: string }>('/students', {
        method: 'POST',
        body: {
          ...registrationDetails(values, registrationAccess),
          name: values.name,
          dob: values.dob,
          gender: or(values.gender) ?? null,
          address: values.address,
        },
      })
    },
    onSuccess: async (student) => {
      if (active.current) {
        setSaved(true)
        form.reset(form.getValues())
      }
      await client.invalidateQueries({ queryKey: ['students'] })
      await client.invalidateQueries({ queryKey: ['dashboard'] })
      if (identity) {
        await client.invalidateQueries({ queryKey: ['learners'] })
        await client.invalidateQueries({ queryKey: ['learner', identity.id] })
        await client.invalidateQueries({ queryKey: ['classes'] })
        await client.invalidateQueries({ queryKey: ['learner-admission-classes'] })
      }
      if (!active.current) return
      toast.success('تم تسجيل الطفل')
      router.replace(`/app/students/${student.id}`)
    },
    onError: (err) => {
      if (!active.current) return
      if (identity && err instanceof ApiError && err.status === 403) setForbidden(true)
      if (identity && err instanceof ApiError && err.status === 409) setConflict(true)
      const fields = fieldErrors(err)
      const messages: string[] = []
      let first: FieldPath<Values> | null = null
      const inputs = Array.from(
        document.querySelectorAll<HTMLInputElement>('input[name], select[name], textarea[name]'),
      )
      for (const [path, message] of Object.entries(fields)) {
        const target = path
          .replace(/^enrollment\./, '')
          .replace(/^health\./, '')
          .replace(/^monthlyFeeMinor$/, 'monthlyFee')
          .replace(/^annualFeeMinor$/, 'annualFee') as FieldPath<Values>
        const visible = inputs.some((input) => input.name === target)
        if (visible) {
          form.setError(target, { message })
          first ??= target
        }
        const section = path.startsWith('guardians')
          ? 'أولياء الأمور'
          : path.startsWith('pickups')
            ? 'الأشخاص المسموح لهم بالاستلام'
            : path.startsWith('enrollment')
              ? 'الرسوم والتسجيل'
              : path.startsWith('health')
                ? 'الصحة'
                : 'بيانات الطفل'
        messages.push(`${section}: ${message}`)
      }
      setError(messages.length ? messages.join(' · ') : errorMessage(err))
      // The mutation still disables the fieldset while onError runs.
      // Restore focus after the pending state releases those controls.
      focusAfterSave.current = first
      window.scrollTo({ top: 0, behavior: 'smooth' })
    },
  })

  const { setFocus } = form
  useEffect(() => {
    if (create.isPending || forbidden || !active.current) return
    const target = focusAfterSave.current
    if (!target) return
    focusAfterSave.current = null
    const frame = requestAnimationFrame(() => {
      if (active.current) setFocus(target)
    })
    return () => cancelAnimationFrame(frame)
  }, [create.isPending, forbidden, setFocus])

  const save = async () => {
    if (lock.current) throw new Error('A save is already in progress')
    lock.current = true
    try {
      const valid = await form.trigger()
      if (!valid) {
        setError('تحقق من الحقول المظللة.')
        throw new Error('Invalid enrollment form')
      }
      setError(null)
      await create.mutateAsync(form.getValues())
    } finally {
      lock.current = false
    }
  }
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void save().catch(() => undefined)
  }

  if (forbidden)
    return (
      <Alert tone="danger">
        لم تعد لديك صلاحية تسجيل هذا المتعلم في الحضانة. أعد تحميل الصفحة للتحقق من الصلاحيات.
      </Alert>
    )

  return (
    <>
      <PageHeader
        title={identity ? 'تسجيل المتعلم في الحضانة' : 'تسجيل طفل جديد'}
        description="الحقول المعلّمة بـ * مطلوبة."
      />
      {identity ? (
        <Alert className="mb-5">
          سيضاف قيد الحضانة إلى هوية المتعلم الموجودة. بيانات الرسوم هنا للتسجيل؛ السداد يُسجل من
          الحسابات.
        </Alert>
      ) : null}
      {nursery ? (
        <Alert tone="warning" className="mb-5">
          <p>يوجد الآن قيد حضانة لهذا المتعلم. احتفظنا بمسودة التسجيل ولن ننشئ قيداً آخر.</p>
          <Link
            className="mt-2 inline-flex min-h-11 items-center text-link underline"
            href={`/app/students/${nursery.id}`}
          >
            فتح ملف الحضانة الموجود
          </Link>
        </Alert>
      ) : null}
      {identity && conflict && !nursery ? (
        <Alert tone="warning" className="mb-5 space-y-3">
          <p>تغيرت هوية المتعلم. احتفظنا بمسودة التسجيل؛ حمّل الهوية الأحدث قبل الحفظ.</p>
          <Button
            variant="outline"
            loading={existingLearner?.query.isFetching}
            onClick={async () => {
              const result = await existingLearner?.query.refetch()
              if (!result?.isSuccess || !result.data) return
              setIdentity(result.data)
              if (!result.data.nurseryEnrollment) {
                form.setValue('name', result.data.name)
                form.setValue('dob', result.data.dob)
                form.setValue('gender', result.data.gender ?? '')
                form.setValue('address', result.data.address)
                setConflict(false)
                setError(null)
              }
            }}
          >
            تحميل أحدث هوية ومتابعة المسودة
          </Button>
        </Alert>
      ) : null}
      <DraftGuard
        dirty={formState.isDirty && !saved}
        canSave={canSave && classChoicesReady && !create.isPending}
        save={save}
        discard={() => form.reset()}
      />
      <form onSubmit={submit} className="flex flex-col gap-6" noValidate>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <fieldset disabled={create.isPending || !allowed || Boolean(nursery)} className="contents">
          <Card>
            <h2 className="mb-4 font-bold">
              {identity ? 'هوية المتعلم المحفوظة وقيد الحضانة' : 'بيانات الطفل'}
            </h2>
            {identity ? (
              <dl className="mb-5 grid gap-3 rounded-xl border border-border bg-bg p-4 sm:grid-cols-2">
                {[
                  ['اسم المتعلم', identity.name],
                  ['تاريخ الميلاد', formatDate(identity.dob)],
                  [
                    'النوع',
                    identity.gender === 'boy'
                      ? 'ولد'
                      : identity.gender === 'girl'
                        ? 'بنت'
                        : 'غير محدد',
                  ],
                  ['العنوان', identity.address || 'غير مسجل'],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-xs text-muted">{label}</dt>
                    <dd className="mt-1 wrap-break-word font-medium">{value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            <div className="grid gap-4 sm:grid-cols-2">
              {!identity ? (
                <>
                  <Field
                    label="اسم الطفل"
                    error={errors.name?.message}
                    required
                    className="sm:col-span-2"
                  >
                    {(props) => <Input {...props} {...register('name')} autoComplete="off" />}
                  </Field>
                  <Field label="تاريخ الميلاد" error={errors.dob?.message} required>
                    {(props) => <Input {...props} type="date" max={today()} {...register('dob')} />}
                  </Field>
                  <Field label="النوع">
                    {(props) => (
                      <Select {...props} {...register('gender')}>
                        <option value="">—</option>
                        <option value="boy">ولد</option>
                        <option value="girl">بنت</option>
                      </Select>
                    )}
                  </Field>
                </>
              ) : null}
              <Field
                label={identity ? 'فرع الحضانة' : 'الفرع'}
                error={errors.branchId?.message}
                required
              >
                {(props) => (
                  <Select
                    {...props}
                    {...register('branchId', { onChange: () => form.setValue('classId', '') })}
                  >
                    <option value="">اختر الفرع</option>
                    {branches.map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field
                label="الفصل"
                error={errors.classId?.message}
                hint={
                  identity && !canReadClasses
                    ? 'عرض الفصول غير متاح لهذا الحساب؛ يمكن حفظ القيد بدون فصل.'
                    : 'يمكن تحديده لاحقاً'
                }
              >
                {(props) => (
                  <Select
                    {...props}
                    {...register('classId')}
                    disabled={
                      !branchId ||
                      (Boolean(identity) &&
                        (!canReadClasses ||
                          !classes.isSuccess ||
                          classes.isFetching ||
                          classes.isPaused))
                    }
                  >
                    <option value="">بدون فصل</option>
                    {(!identity || (canReadClasses && !classes.isError)
                      ? (classes.data ?? [])
                      : []
                    ).map((cls) => (
                      <option key={cls.id} value={cls.id}>
                        {cls.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              {!identity ? (
                <Field label="العنوان" error={errors.address?.message} className="sm:col-span-2">
                  {(props) => <Input {...props} {...register('address')} />}
                </Field>
              ) : null}
              <Field label="تاريخ الالتحاق">
                {(props) => <Input {...props} type="date" {...register('enrollmentDate')} />}
              </Field>
            </div>
            {identity && canReadClasses && (classes.isError || classes.isPaused) ? (
              <Alert
                tone="danger"
                className="mt-4 flex flex-wrap items-center justify-between gap-3"
              >
                <span>تعذر تحميل الفصول المتاحة. تحقق من الصلاحيات والاتصال قبل الحفظ.</span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void classes.refetch()}
                  loading={classes.isFetching}
                >
                  إعادة تحميل الفصول
                </Button>
              </Alert>
            ) : null}
          </Card>

          <Card>
            <div className="mb-4 flex items-center justify-between gap-2">
              <h2 className="font-bold">أولياء الأمور</h2>
              {guardians.fields.length < 4 ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    guardians.append({ ...emptyGuardian('father'), relation: 'guardian' })
                  }
                >
                  <Plus className="size-4" aria-hidden />
                  إضافة
                </Button>
              ) : null}
            </div>
            <div className="flex flex-col gap-6">
              {guardians.fields.map((field, index) => {
                const e = errors.guardians?.[index]
                return (
                  <fieldset
                    key={field.id}
                    className="rounded-(--radius-control) border border-border p-4"
                  >
                    <legend className="px-2 text-sm font-medium">ولي أمر {index + 1}</legend>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field label="الصلة" required>
                        {(props) => (
                          <Select {...props} {...register(`guardians.${index}.relation`)}>
                            <option value="father">الأب</option>
                            <option value="mother">الأم</option>
                            <option value="guardian">ولي الأمر</option>
                            <option value="other">آخر</option>
                          </Select>
                        )}
                      </Field>
                      <Field label="الاسم" error={e?.name?.message} required>
                        {(props) => <Input {...props} {...register(`guardians.${index}.name`)} />}
                      </Field>
                      <Field label="رقم الهاتف" error={e?.phone?.message} required>
                        {(props) => (
                          <Input
                            {...props}
                            type="tel"
                            dir="ltr"
                            className="text-start"
                            inputMode="tel"
                            {...register(`guardians.${index}.phone`)}
                          />
                        )}
                      </Field>
                      <Field label="البريد الإلكتروني" error={e?.email?.message}>
                        {(props) => (
                          <Input
                            {...props}
                            type="email"
                            dir="ltr"
                            className="text-start"
                            {...register(`guardians.${index}.email`)}
                          />
                        )}
                      </Field>
                      <Field label="الوظيفة">
                        {(props) => <Input {...props} {...register(`guardians.${index}.job`)} />}
                      </Field>
                      <Field label="المؤهل">
                        {(props) => (
                          <Input {...props} {...register(`guardians.${index}.qualification`)} />
                        )}
                      </Field>
                      <Field
                        label="الرقم القومي"
                        error={e?.nationalId?.message}
                        hint="يُحفظ مشفراً، ولا يظهر إلا للإدارة."
                      >
                        {(props) => (
                          <Input
                            {...props}
                            dir="ltr"
                            inputMode="numeric"
                            className="text-start"
                            {...register(`guardians.${index}.nationalId`)}
                          />
                        )}
                      </Field>
                      <div className="flex flex-col justify-end gap-1">
                        <label className="flex min-h-11 items-center gap-3 text-sm">
                          <input
                            type="radio"
                            name="primaryGuardian"
                            className="size-5"
                            checked={primary === index}
                            onChange={() => form.setValue('primary', index)}
                          />
                          ولي الأمر الأساسي
                        </label>
                        <Checkbox
                          label="مسموح له باستلام الطفل"
                          {...register(`guardians.${index}.canPickup`)}
                        />
                      </div>
                    </div>
                    {guardians.fields.length > 1 ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="mt-2 text-danger-fg"
                        onClick={() => {
                          guardians.remove(index)
                          form.setValue('primary', 0)
                        }}
                      >
                        <Trash2 className="size-4" aria-hidden />
                        حذف
                      </Button>
                    ) : null}
                  </fieldset>
                )
              })}
            </div>
          </Card>

          {registrationAccess.health ? (
            <Card>
              <h2 className="mb-4 font-bold">الحالة الصحية</h2>
              <p className="mb-4 text-sm text-muted">
                تُحفظ مشفرة، وتظهر للإدارة ولمعلمة الفصل فقط.
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="هل يعاني من أي مرض؟">
                  {(props) => <Textarea {...props} {...register('diseases')} />}
                </Field>
                <Field label="هل لديه حساسية؟">
                  {(props) => <Textarea {...props} {...register('allergies')} />}
                </Field>
                <Field label="ملاحظات أخرى" className="sm:col-span-2">
                  {(props) => <Textarea {...props} {...register('notes')} />}
                </Field>
              </div>
            </Card>
          ) : null}

          <Card>
            <h2 className="mb-4 font-bold">
              {registrationAccess.fees ? 'الرسوم والمستندات' : 'بيانات التسجيل'}
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              {registrationAccess.fees ? (
                <Field label="نوع الرسوم">
                  {(props) => (
                    <Select {...props} {...register('feeCycle')}>
                      <option value="monthly">شهري</option>
                      <option value="annual">سنوي</option>
                      <option value="">—</option>
                    </Select>
                  )}
                </Field>
              ) : null}
              <Field label="الفترة">
                {(props) => (
                  <Select {...props} {...register('shift')}>
                    <option value="">—</option>
                    <option value="morning">صباحية (7:30–1:00)</option>
                    <option value="evening">مسائية (1:00–4:00)</option>
                    <option value="both">الفترتان</option>
                  </Select>
                )}
              </Field>
              {registrationAccess.fees ? (
                <>
                  <Field label="الاشتراك الشهري (ج.م)" error={errors.monthlyFee?.message}>
                    {(props) => (
                      <Input
                        {...props}
                        inputMode="decimal"
                        dir="ltr"
                        className="text-start"
                        {...register('monthlyFee')}
                      />
                    )}
                  </Field>
                  <Field label="الاشتراك السنوي (ج.م)" error={errors.annualFee?.message}>
                    {(props) => (
                      <Input
                        {...props}
                        inputMode="decimal"
                        dir="ltr"
                        className="text-start"
                        {...register('annualFee')}
                      />
                    )}
                  </Field>
                </>
              ) : null}
              <Field label="توصيل الطفل">
                {(props) => (
                  <Select {...props} {...register('deliveryMethod')}>
                    <option value="">—</option>
                    <option value="nursery">باص الحضانة</option>
                    <option value="guardian">بمعرفة ولي الأمر</option>
                  </Select>
                )}
              </Field>
              {registrationAccess.fees ? (
                <Field label="طريقة دفع رسوم الالتحاق">
                  {(props) => (
                    <Select {...props} {...register('enrollmentPaymentMethod')}>
                      <option value="">—</option>
                      <option value="cash">نقدي</option>
                      <option value="wallet">محفظة إلكترونية</option>
                    </Select>
                  )}
                </Field>
              ) : null}
              <div className="sm:col-span-2 grid gap-1 sm:grid-cols-3">
                <Checkbox
                  label="تم استلام شهادة الميلاد"
                  {...register('birthCertificateReceived')}
                />
                <Checkbox label="استلم الزي" {...register('receivedUniform')} />
                <Checkbox label="استلم الكتب" {...register('receivedBooks')} />
              </div>
            </div>
          </Card>

          <Card>
            <div className="mb-4 flex items-center justify-between gap-2">
              <h2 className="font-bold">أشخاص آخرون مسموح لهم بالاستلام</h2>
              <Button
                variant="outline"
                size="sm"
                onClick={() => pickups.append({ name: '', relation: '', phone: '' })}
              >
                <Plus className="size-4" aria-hidden />
                إضافة
              </Button>
            </div>
            {pickups.fields.length === 0 ? (
              <p className="text-sm text-muted">لا أحد غير أولياء الأمور.</p>
            ) : null}
            <div className="flex flex-col gap-3">
              {pickups.fields.map((field, index) => (
                <div
                  key={field.id}
                  className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end"
                >
                  <Field label="الاسم" error={errors.pickups?.[index]?.name?.message} required>
                    {(props) => <Input {...props} {...register(`pickups.${index}.name`)} />}
                  </Field>
                  <Field label="الصلة">
                    {(props) => <Input {...props} {...register(`pickups.${index}.relation`)} />}
                  </Field>
                  <Field label="الهاتف">
                    {(props) => (
                      <Input
                        {...props}
                        type="tel"
                        dir="ltr"
                        className="text-start"
                        {...register(`pickups.${index}.phone`)}
                      />
                    )}
                  </Field>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="حذف"
                    className="text-danger-fg"
                    onClick={() => pickups.remove(index)}
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                </div>
              ))}
            </div>
          </Card>

          <Card>
            <h2 className="mb-3 font-bold">تعليمات التسجيل</h2>
            <ul className="mb-4 list-disc space-y-1 ps-5 text-sm text-muted">
              {INSTRUCTIONS.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <Checkbox label="ولي الأمر اطلع على التعليمات ووافق عليها" {...register('consent')} />
            {errors.consent ? (
              <p role="alert" className="text-sm text-danger-fg">
                {errors.consent.message}
              </p>
            ) : null}
          </Card>

          <div className="sticky bottom-20 z-10 flex justify-end gap-2 rounded-(--radius-card) border border-border bg-surface/95 p-3 backdrop-blur lg:bottom-4">
            <Button
              variant="outline"
              disabled={create.isPending}
              onClick={() => requestNavigation(() => router.back())}
            >
              إلغاء
            </Button>
            <Button
              type="submit"
              loading={create.isPending}
              disabled={!canSave || !classChoicesReady}
            >
              حفظ التسجيل
            </Button>
          </div>
        </fieldset>
      </form>
    </>
  )
}
