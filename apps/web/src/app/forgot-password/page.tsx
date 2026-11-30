'use client'

import { Alert, Button, Field, Input } from '@fk/ui'
import { MailCheck } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'
import { AuthShell } from '@/components/auth-shell'
import { api } from '@/lib/api'
import { errorMessage } from '@/lib/errors'

export default function ForgotPasswordPage() {
  const [identifier, setIdentifier] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (identifier.trim().length < 3) {
      setError('أدخل البريد الإلكتروني أو رقم الهاتف')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await api('/auth/password-reset/request', {
        method: 'POST',
        body: { identifier: identifier.trim() },
      })
      setSent(true)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell
      title="نسيت كلمة المرور"
      subtitle="أرسل طلب إعادة تعيين كلمة المرور."
      footer={
        <Link href="/login" className="font-medium text-fg hover:underline">
          العودة لتسجيل الدخول
        </Link>
      }
    >
      {sent ? (
        <div className="flex flex-col items-center gap-3 text-center">
          <MailCheck className="size-12 text-success-fg" aria-hidden />
          <p>
            تم استلام الطلب. إن كان الحساب موجوداً فسيتم إنشاء رابط لإعادة تعيين كلمة المرور،
            وإرساله إذا كانت خدمة البريد مفعّلة. الرابط صالح لمدة ساعة.
          </p>
          <p className="text-sm text-muted">لم يصلك شيء؟ تواصل مع إدارة الحضانة.</p>
        </div>
      ) : (
        <form method="post" onSubmit={submit} className="flex flex-col gap-4" noValidate>
          {error ? <Alert tone="danger">{error}</Alert> : null}
          <Field label="البريد الإلكتروني أو رقم الهاتف" required>
            {(props) => (
              <Input
                {...props}
                value={identifier}
                onChange={(event) => setIdentifier(event.target.value)}
                autoComplete="username"
                dir="ltr"
                className="text-start"
                autoFocus
              />
            )}
          </Field>
          <Button type="submit" loading={busy} className="w-full">
            إرسال الرابط
          </Button>
        </form>
      )}
    </AuthShell>
  )
}
