'use client'

import { zodResolver } from '@hookform/resolvers/zod'
import { Alert, Button, Field } from '@fk/ui'
import { useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { PasswordInput, PasswordRules } from './password-input'
import { api, type Session } from '@/lib/api'
import { errorMessage, fieldErrors } from '@/lib/errors'
import { useSession } from '@/lib/session'

const schema = z
  .object({
    currentPassword: z.string().min(1, 'أدخل كلمة المرور الحالية'),
    newPassword: z.string().min(10, 'كلمة المرور قصيرة جداً (10 أحرف على الأقل)').max(128),
    confirm: z.string(),
  })
  .refine((value) => value.newPassword === value.confirm, {
    path: ['confirm'],
    message: 'كلمتا المرور غير متطابقتين',
  })

/** Changes the password; every other session of this person ends (ADR-032). */
export function ChangePasswordForm({ onDone }: { onDone?: () => void }) {
  const { signIn } = useSession()
  const [error, setError] = useState<string | null>(null)
  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: { currentPassword: '', newPassword: '', confirm: '' },
  })
  const newPassword = useWatch({ control: form.control, name: 'newPassword' })

  const submit = form.handleSubmit(async ({ currentPassword, newPassword: value }) => {
    setError(null)
    try {
      const session = await api<Session>('/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword: value },
      })
      await signIn(session)
      form.reset()
      toast.success('تم تغيير كلمة المرور، وتم تسجيل الخروج من الأجهزة الأخرى')
      onDone?.()
    } catch (err) {
      const fields = fieldErrors(err)
      if (fields.currentPassword)
        form.setError('currentPassword', { message: 'كلمة المرور الحالية غير صحيحة' })
      if (fields.newPassword) form.setError('newPassword', { message: fields.newPassword })
      if (!fields.currentPassword && !fields.newPassword) setError(errorMessage(err))
    }
  })

  return (
    <form method="post" onSubmit={submit} className="flex flex-col gap-4" noValidate>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Field
        label="كلمة المرور الحالية"
        error={form.formState.errors.currentPassword?.message}
        required
      >
        {(props) => (
          <PasswordInput
            {...props}
            {...form.register('currentPassword')}
            autoComplete="current-password"
          />
        )}
      </Field>
      <Field
        label="كلمة المرور الجديدة"
        error={form.formState.errors.newPassword?.message}
        required
      >
        {(props) => (
          <>
            <PasswordInput
              {...props}
              {...form.register('newPassword')}
              autoComplete="new-password"
            />
            <PasswordRules value={newPassword} />
          </>
        )}
      </Field>
      <Field
        label="تأكيد كلمة المرور الجديدة"
        error={form.formState.errors.confirm?.message}
        required
      >
        {(props) => (
          <PasswordInput {...props} {...form.register('confirm')} autoComplete="new-password" />
        )}
      </Field>
      <Button type="submit" loading={form.formState.isSubmitting} className="w-full sm:w-auto">
        تغيير كلمة المرور
      </Button>
    </form>
  )
}
