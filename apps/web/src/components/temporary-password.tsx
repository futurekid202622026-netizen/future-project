'use client'

import { Alert, Button, Dialog, Field } from '@fk/ui'
import { useMutation } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { toast } from 'sonner'
import { PasswordInput, PasswordRules } from './password-input'
import { api, ApiError } from '@/lib/api'
import { errorMessage, fieldErrors } from '@/lib/errors'

export function TemporaryPasswordFields({
  password,
  confirm,
  onPassword,
  onConfirm,
  errors,
  disabled,
}: {
  password: string
  confirm: string
  onPassword: (value: string) => void
  onConfirm: (value: string) => void
  errors: Record<string, string>
  disabled?: boolean
}) {
  return (
    <div className="grid gap-4 sm:col-span-2">
      <Field label="كلمة المرور المؤقتة" required error={errors.temporaryPassword}>
        {(props) => (
          <>
            <PasswordInput
              {...props}
              autoComplete="new-password"
              maxLength={128}
              value={password}
              disabled={disabled}
              onChange={(event) => onPassword(event.target.value)}
            />
            <PasswordRules value={password} />
          </>
        )}
      </Field>
      <Field label="تأكيد كلمة المرور المؤقتة" required error={errors.temporaryPasswordConfirm}>
        {(props) => (
          <PasswordInput
            {...props}
            autoComplete="new-password"
            maxLength={128}
            value={confirm}
            disabled={disabled}
            onChange={(event) => onConfirm(event.target.value)}
          />
        )}
      </Field>
      <Alert tone="info">
        سيُطلب من الموظف تغيير كلمة المرور عند أول دخول قبل استخدام المنصة. سلّمه الكلمة المؤقتة
        مباشرة؛ لا يحتاج إلى تفعيل بالبريد.
      </Alert>
    </div>
  )
}

export function confirmTemporaryPassword(password: string, confirm: string) {
  if (password !== confirm)
    throw new ApiError(400, 'VALIDATION_FAILED', 'كلمتا المرور غير متطابقتين', [
      { path: 'temporaryPasswordConfirm', message: 'كلمتا المرور غير متطابقتين' },
    ])
}

export function TemporaryPasswordDialog({
  userId,
  name,
  onClose,
  onSaved,
}: {
  userId: string
  name: string
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const formId = useId()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: () => {
      confirmTemporaryPassword(password, confirm)
      return api(`/users/${userId}/temporary-password`, {
        method: 'PUT',
        body: { temporaryPassword: password },
      })
    },
    onSuccess: async () => {
      setPassword('')
      setConfirm('')
      toast.success('تم تعيين كلمة مرور مؤقتة؛ يجب تغييرها عند أول دخول')
      await onSaved()
      onClose()
    },
    onError: (err) => {
      const fields = fieldErrors(err)
      setErrors(fields)
      setError(Object.keys(fields).length ? null : errorMessage(err))
    },
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && !save.isPending && onClose()}
      title="تعيين كلمة مرور مؤقتة"
      description={`لحساب ${name}. حفظ الكلمة ينهي جلساته الحالية ويلغي روابط التفعيل والاستعادة السابقة. يظل التحقق بخطوتين كما هو.`}
      footer={
        <Button type="submit" form={formId} loading={save.isPending}>
          تعيين كلمة المرور
        </Button>
      }
    >
      <form
        id={formId}
        method="post"
        onSubmit={(event) => {
          event.preventDefault()
          setError(null)
          setErrors({})
          save.mutate()
        }}
        noValidate
        className="grid gap-4"
      >
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <TemporaryPasswordFields
          password={password}
          confirm={confirm}
          onPassword={setPassword}
          onConfirm={setConfirm}
          errors={errors}
          disabled={save.isPending}
        />
      </form>
    </Dialog>
  )
}
