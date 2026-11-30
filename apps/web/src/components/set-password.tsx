'use client'

import { zodResolver } from '@hookform/resolvers/zod'
import { Alert, Button, Field } from '@fk/ui'
import { CheckCircle2 } from 'lucide-react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { z } from 'zod'
import { AuthShell } from './auth-shell'
import { PasswordInput, PasswordRules } from './password-input'
import { api } from '@/lib/api'
import { errorMessage, fieldErrors } from '@/lib/errors'

const schema = z
  .object({
    password: z.string().min(10, 'كلمة المرور قصيرة جداً (10 أحرف على الأقل)').max(128),
    confirm: z.string(),
  })
  .refine((value) => value.password === value.confirm, {
    path: ['confirm'],
    message: 'كلمتا المرور غير متطابقتين',
  })

/** Choose a password from a one-time link (activation or reset). */
export function SetPasswordFromLink({
  endpoint,
  title,
  subtitle,
}: {
  endpoint: '/auth/activate' | '/auth/password-reset/complete'
  title: string
  subtitle: string
}) {
  const token = useSearchParams().get('token') ?? ''
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: { password: '', confirm: '' },
  })
  const password = useWatch({ control: form.control, name: 'password' })

  const submit = form.handleSubmit(async ({ password: value }) => {
    setError(null)
    try {
      await api(endpoint, { method: 'POST', body: { token, password: value } })
      setDone(true)
    } catch (err) {
      const fields = fieldErrors(err)
      if (fields.password) form.setError('password', { message: fields.password })
      else setError(errorMessage(err))
    }
  })

  if (!/^[A-Za-z0-9_-]{20,}$/.test(token)) {
    return (
      <AuthShell title={title}>
        <Alert tone="danger">
          الرابط غير مكتمل. افتح الرابط كما وصلك تماماً، أو اطلب رابطاً جديداً.
        </Alert>
      </AuthShell>
    )
  }

  if (done) {
    return (
      <AuthShell title="تم بنجاح">
        <div className="flex flex-col items-center gap-4 text-center">
          <CheckCircle2 className="size-12 text-success-fg" aria-hidden />
          <p>تم حفظ كلمة المرور. يمكنك الآن تسجيل الدخول.</p>
          <Link href="/login" className="font-medium text-link underline">
            الذهاب لتسجيل الدخول
          </Link>
        </div>
      </AuthShell>
    )
  }

  return (
    <AuthShell title={title} subtitle={subtitle}>
      <form method="post" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <Field label="كلمة المرور الجديدة" error={form.formState.errors.password?.message} required>
          {(props) => (
            <>
              <PasswordInput
                {...props}
                {...form.register('password')}
                autoComplete="new-password"
                autoFocus
              />
              <PasswordRules value={password} />
            </>
          )}
        </Field>
        <Field label="تأكيد كلمة المرور" error={form.formState.errors.confirm?.message} required>
          {(props) => (
            <PasswordInput {...props} {...form.register('confirm')} autoComplete="new-password" />
          )}
        </Field>
        <Button type="submit" loading={form.formState.isSubmitting} className="w-full">
          حفظ كلمة المرور
        </Button>
      </form>
    </AuthShell>
  )
}
