'use client'

import { zodResolver } from '@hookform/resolvers/zod'
import { uuidSchema } from '@fk/shared'
import { Alert, Button, Card, Field, PageHeader, Select } from '@fk/ui'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, UserRoundPlus } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { useForm, type FieldPath } from 'react-hook-form'
import { toast } from 'sonner'
import { DraftGuard } from '@/components/draft-guard'
import { QueryState } from '@/components/query-state'
import { api, ApiError } from '@/lib/api'
import { errorMessage, fieldErrors } from '@/lib/errors'
import { useCommandKey } from '@/lib/hooks'
import { IdentityFields, identityValuesSchema, type IdentityValues } from '../identity-fields'
import { useLearnerContext } from '../learner-context'

export default function NewLearnerPage() {
  const context = useLearnerContext()
  if (!context.create) return <Alert tone="danger">ليست لديك صلاحية إنشاء متعلم.</Alert>
  if (!context.branchReady) return <QueryState query={context.branchQuery}>{() => null}</QueryState>
  if (!context.createBranches.length)
    return (
      <Alert tone="warning">
        لا توجد فروع مسموح لك بإنشاء متعلم فيها. راجع أماكن العمل أو تكليفات الخدمات مع مدير النظام.
      </Alert>
    )
  return <NewLearnerForm key={`${context.actor}:${context.branchId ?? 'all'}`} />
}

function NewLearnerForm() {
  const router = useRouter()
  const client = useQueryClient()
  const {
    createBranches: branches,
    defaultBranchId,
    create: canCreate,
    endpoint,
  } = useLearnerContext()
  const [registrationBranchId, setBranch] = useState(defaultBranchId ?? '')
  const [branchError, setBranchError] = useState<string | undefined>()
  const [error, setError] = useState<string | null>(null)
  const [forbidden, setForbidden] = useState(false)
  const [saved, setSaved] = useState(false)
  const lock = useRef(false)
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  const commandKey = useCommandKey()
  const form = useForm<IdentityValues>({
    resolver: zodResolver(identityValuesSchema),
    defaultValues: { name: '', dob: '', gender: '', address: '' },
  })
  const create = useMutation({
    mutationFn: async (values: IdentityValues) => {
      if (!canCreate || forbidden) throw new ApiError(403, 'FORBIDDEN', 'Forbidden')
      if (
        !uuidSchema.safeParse(registrationBranchId).success ||
        !branches.some((item) => item.id === registrationBranchId)
      ) {
        setBranchError('اختر فرع إنشاء الملف')
        throw new ApiError(400, 'VALIDATION_FAILED', 'Choose a branch')
      }
      const body = { ...values, gender: values.gender || null, registrationBranchId }
      return api<{ id: string }>(endpoint, {
        method: 'POST',
        body,
        idempotencyKey: commandKey(body),
      })
    },
    onSuccess: async (learner) => {
      await client.invalidateQueries({ queryKey: ['learners'] })
      if (!active.current) return
      setSaved(true)
      form.reset()
      toast.success('تم إنشاء هوية المتعلم')
      router.push(`/app/learners/${learner.id}`)
    },
    onError: (err) => {
      if (!active.current) return
      if (err instanceof ApiError && err.status === 403) setForbidden(true)
      setError(errorMessage(err))
      const fields = fieldErrors(err)
      for (const key of ['name', 'dob', 'gender', 'address'] as FieldPath<IdentityValues>[]) {
        if (fields[key]) form.setError(key, { message: fields[key] })
      }
      if (fields.registrationBranchId) setBranchError(fields.registrationBranchId)
    },
  })
  const submit = async () => {
    if (lock.current) throw new Error('A save is already in progress')
    lock.current = true
    try {
      const valid = await form.trigger()
      if (!valid) throw new ApiError(400, 'VALIDATION_FAILED', 'Invalid identity')
      setError(null)
      setBranchError(undefined)
      await create.mutateAsync(form.getValues())
    } finally {
      lock.current = false
    }
  }
  const dirty =
    !saved &&
    !forbidden &&
    (form.formState.isDirty || registrationBranchId !== (defaultBranchId ?? ''))
  return (
    <div className="mx-auto min-w-0 max-w-4xl">
      <Link
        href="/app/learners"
        className="mb-3 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-link hover:underline"
      >
        <ArrowRight className="size-4" aria-hidden />
        العودة للمتعلمين
      </Link>
      <PageHeader title="إنشاء متعلم خارجي" description="أنشئ هوية المتعلم قبل تسجيله في خدمة." />
      <Alert className="mb-5">
        هذه الخطوة تحفظ الهوية فقط. لا تنشئ قيد حضانة أو تسجيل كورس أو فاتورة، ولا تمنح الأسرة حق
        الوصول.
      </Alert>
      {forbidden ? (
        <Alert tone="danger">
          لم تعد لديك صلاحية إنشاء المتعلم. أعد تحميل الصفحة للتحقق من الصلاحيات.
        </Alert>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void submit().catch(() => undefined)
          }}
          className="space-y-5"
        >
          <Card className="rounded-2xl! shadow-none!">
            <div className="mb-4 flex items-center gap-2">
              <UserRoundPlus className="size-5 text-link" aria-hidden />
              <h2 className="font-bold">هوية المتعلم</h2>
            </div>
            <IdentityFields form={form} disabled={create.isPending} />
          </Card>
          <Card className="rounded-2xl! shadow-none!">
            <Field
              label="فرع إنشاء الملف"
              required
              error={branchError}
              hint="فرع إداري لحفظ الهوية المستقلة؛ لا يعني قيد المتعلم في الحضانة أو إسناده لخدمة."
            >
              {(props) => (
                <Select
                  {...props}
                  value={registrationBranchId}
                  disabled={create.isPending}
                  onChange={(event) => {
                    setBranch(event.target.value)
                    setBranchError(undefined)
                  }}
                >
                  <option value="">اختر الفرع</option>
                  {branches.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </Card>
          {error ? <Alert tone="danger">{error}</Alert> : null}
          <div className="flex flex-wrap justify-end gap-3">
            <Button type="submit" loading={create.isPending} disabled={!canCreate}>
              إنشاء الهوية
            </Button>
          </div>
        </form>
      )}
      <DraftGuard
        dirty={dirty}
        canSave={canCreate && !create.isPending && !forbidden}
        save={submit}
        discard={() => {
          form.reset()
          setBranch(defaultBranchId ?? '')
        }}
      />
    </div>
  )
}
