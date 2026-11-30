'use client'

import { zodResolver } from '@hookform/resolvers/zod'
import type { LoginResponse } from '@fk/shared'
import { Alert, Button, Field, Input } from '@fk/ui'
import { Copy, Download, KeyRound, ShieldCheck } from 'lucide-react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import QRCode from 'qrcode'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useForm } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { AuthShell } from '@/components/auth-shell'
import { PasswordInput } from '@/components/password-input'
import { api, type Session } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { homeFor, safeNext, useSession } from '@/lib/session'

type Step =
  | { kind: 'password' }
  | { kind: 'code'; challengeToken: string }
  | { kind: 'setup'; setupToken: string }
  | { kind: 'recovery'; codes: string[]; session: Session }

const credentialsSchema = z.object({
  identifier: z.string().trim().min(3, 'أدخل البريد الإلكتروني أو رقم الهاتف'),
  password: z.string().min(1, 'أدخل كلمة المرور'),
})

const codeSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(
      /^(\d{6}|[a-z0-9]{4}(-[a-z0-9]{4}){3})$/i,
      'أدخل الرمز المكوّن من 6 أرقام أو رمز استرداد',
    ),
})

const setupCodeSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'أدخل الرمز المكوّن من 6 أرقام من التطبيق'),
})

export function LoginFlow() {
  const [step, setStep] = useState<Step>({ kind: 'password' })
  const { state, signIn } = useSession()
  const router = useRouter()
  const params = useSearchParams()

  // Already signed in: go straight to the right place.
  useEffect(() => {
    if (state.status === 'authenticated' && step.kind !== 'recovery') {
      router.replace(safeNext(params.get('next'), homeFor(state.me)))
    }
  }, [state, step.kind, router, params])

  async function finish(session: Session) {
    const me = await signIn(session)
    router.replace(
      me.mustChangePassword ? '/change-password' : safeNext(params.get('next'), homeFor(me)),
    )
  }

  if (step.kind === 'code')
    return (
      <CodeStep
        challengeToken={step.challengeToken}
        onDone={finish}
        onBack={() => setStep({ kind: 'password' })}
      />
    )
  if (step.kind === 'setup') {
    return (
      <SetupStep
        setupToken={step.setupToken}
        onDone={(session, codes) => setStep({ kind: 'recovery', session, codes })}
      />
    )
  }
  if (step.kind === 'recovery')
    return <RecoveryCodes codes={step.codes} onContinue={() => finish(step.session)} />
  return (
    <PasswordStep
      onResult={async (result) => {
        if (result.status === 'authenticated') await finish(result)
        else if (result.status === 'mfa_required')
          setStep({ kind: 'code', challengeToken: result.challengeToken })
        else setStep({ kind: 'setup', setupToken: result.setupToken })
      }}
    />
  )
}

const subscribeHydration = () => () => {}
const clientReady = () => true
const serverReady = () => false

function PasswordStep({ onResult }: { onResult: (result: LoginResponse) => Promise<void> }) {
  // Do not accept credentials before the browser has attached the form handlers.
  const hydrated = useSyncExternalStore(subscribeHydration, clientReady, serverReady)
  const [error, setError] = useState<string | null>(null)
  const form = useForm({
    resolver: zodResolver(credentialsSchema),
    defaultValues: { identifier: '', password: '' },
  })
  const { errors, isSubmitting } = form.formState

  const submit = form.handleSubmit(async (values) => {
    setError(null)
    try {
      await onResult(await api<LoginResponse>('/auth/login', { method: 'POST', body: values }))
    } catch (err) {
      setError(errorMessage(err))
      form.setValue('password', '')
      form.setFocus('password')
    }
  })

  return (
    <AuthShell
      title="تسجيل الدخول"
      subtitle="للموظفين وأولياء الأمور"
      footer={
        <Link
          href="/forgot-password"
          className="font-medium text-fg underline-offset-4 hover:underline"
        >
          نسيت كلمة المرور؟
        </Link>
      }
    >
      <form method="post" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <Field label="البريد الإلكتروني أو رقم الهاتف" error={errors.identifier?.message} required>
          {(props) => (
            <Input
              {...props}
              {...form.register('identifier')}
              autoComplete="username"
              disabled={!hydrated}
              inputMode="email"
              dir="ltr"
              className="text-start"
              autoFocus
            />
          )}
        </Field>
        <Field label="كلمة المرور" error={errors.password?.message} required>
          {(props) => (
            <PasswordInput
              {...props}
              {...form.register('password')}
              autoComplete="current-password"
              disabled={!hydrated}
            />
          )}
        </Field>
        <Button type="submit" loading={isSubmitting} disabled={!hydrated} className="mt-2 w-full">
          دخول
        </Button>
        <noscript>
          <p>فعّل JavaScript لتسجيل الدخول بأمان.</p>
        </noscript>
      </form>
    </AuthShell>
  )
}

function CodeStep({
  challengeToken,
  onDone,
  onBack,
}: {
  challengeToken: string
  onDone: (session: Session) => Promise<void>
  onBack: () => void
}) {
  const [error, setError] = useState<string | null>(null)
  const form = useForm({ resolver: zodResolver(codeSchema), defaultValues: { code: '' } })
  const submit = form.handleSubmit(async ({ code }) => {
    setError(null)
    try {
      await onDone(
        await api<Session>('/auth/mfa/verify', { method: 'POST', body: { challengeToken, code } }),
      )
    } catch (err) {
      setError(errorMessage(err))
      form.setValue('code', '')
    }
  })
  return (
    <AuthShell title="التحقق بخطوتين" subtitle="افتح تطبيق المصادقة على هاتفك وأدخل الرمز الظاهر.">
      <form method="post" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <Field
          label="رمز التحقق"
          error={form.formState.errors.code?.message}
          hint="فقدت هاتفك؟ أدخل أحد رموز الاسترداد التي حفظتها."
        >
          {(props) => (
            <Input
              {...props}
              {...form.register('code')}
              autoComplete="one-time-code"
              inputMode="numeric"
              dir="ltr"
              className="text-center text-xl tracking-[0.3em]"
              autoFocus
            />
          )}
        </Field>
        <Button type="submit" loading={form.formState.isSubmitting} className="w-full">
          <ShieldCheck className="size-4" aria-hidden />
          تأكيد
        </Button>
        <Button variant="ghost" onClick={onBack}>
          رجوع
        </Button>
      </form>
    </AuthShell>
  )
}

function SetupStep({
  setupToken,
  onDone,
}: {
  setupToken: string
  onDone: (session: Session, codes: string[]) => void
}) {
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const form = useForm({ resolver: zodResolver(setupCodeSchema), defaultValues: { code: '' } })

  useEffect(() => {
    let cancelled = false
    api<{ secret: string; otpauthUri: string }>('/auth/mfa/setup/start', {
      method: 'POST',
      body: { setupToken },
    })
      .then(async ({ secret, otpauthUri }) => {
        const qr = await QRCode.toDataURL(otpauthUri, { margin: 1, width: 220 })
        if (!cancelled) setSetup({ secret, qr })
      })
      .catch((err: unknown) => !cancelled && setLoadError(errorMessage(err)))
    return () => {
      cancelled = true
    }
  }, [setupToken])

  const submit = form.handleSubmit(async ({ code }) => {
    setError(null)
    try {
      const session = await api<Session & { recoveryCodes: string[] }>('/auth/mfa/setup/confirm', {
        method: 'POST',
        body: { setupToken, code },
      })
      onDone(session, session.recoveryCodes)
    } catch (err) {
      setError(errorMessage(err))
      form.setValue('code', '')
    }
  })

  return (
    <AuthShell
      title="تفعيل التحقق بخطوتين"
      subtitle="مطلوب لحسابات الإدارة لحماية بيانات الأطفال والأسر."
    >
      {loadError ? (
        <Alert tone="danger">
          {loadError}{' '}
          <Link href="/login" className="underline">
            ابدأ من جديد
          </Link>
        </Alert>
      ) : (
        <form method="post" onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <ol className="list-decimal space-y-1 ps-5 text-sm text-muted">
            <li>
              ثبّت تطبيق مصادقة على هاتفك (مثل Google Authenticator أو Microsoft Authenticator).
            </li>
            <li>امسح الرمز أدناه من داخل التطبيق.</li>
            <li>أدخل الرمز المكوّن من 6 أرقام الذي يظهر في التطبيق.</li>
          </ol>
          <div className="flex flex-col items-center gap-2 rounded-(--radius-control) bg-white p-4">
            {setup ? (
              // eslint-disable-next-line @next/next/no-img-element -- generated data URL, not a remote image
              <img
                src={setup.qr}
                alt="رمز QR لإضافة الحساب إلى تطبيق المصادقة"
                width={220}
                height={220}
              />
            ) : (
              <div
                className="size-[220px] animate-pulse rounded bg-fg/8"
                aria-label="جارٍ التحميل"
              />
            )}
          </div>
          {setup ? (
            <details className="text-sm">
              <summary className="cursor-pointer text-muted">
                لا يمكنك مسح الرمز؟ أدخل المفتاح يدوياً
              </summary>
              <code
                dir="ltr"
                className="mt-2 block break-all rounded bg-fg/5 p-2 text-center font-mono"
              >
                {setup.secret}
              </code>
            </details>
          ) : null}
          {error ? <Alert tone="danger">{error}</Alert> : null}
          <Field label="الرمز من التطبيق" error={form.formState.errors.code?.message} required>
            {(props) => (
              <Input
                {...props}
                {...form.register('code')}
                autoComplete="one-time-code"
                inputMode="numeric"
                dir="ltr"
                maxLength={6}
                className="text-center text-xl tracking-[0.3em]"
              />
            )}
          </Field>
          <Button
            type="submit"
            loading={form.formState.isSubmitting}
            disabled={!setup}
            className="w-full"
          >
            تفعيل
          </Button>
        </form>
      )}
    </AuthShell>
  )
}

function RecoveryCodes({
  codes,
  onContinue,
}: {
  codes: string[]
  onContinue: () => Promise<void>
}) {
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const text = codes.join('\n')
  return (
    <AuthShell
      title="احفظ رموز الاسترداد"
      subtitle="تظهر مرة واحدة فقط. كل رمز يُستخدم مرة واحدة إذا فقدت هاتفك."
    >
      <div className="flex flex-col gap-4">
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <ul
          dir="ltr"
          className="grid grid-cols-2 gap-2 rounded-(--radius-control) bg-fg/5 p-3 font-mono text-sm"
        >
          {codes.map((code) => (
            <li key={code} className="text-center">
              {code}
            </li>
          ))}
        </ul>
        <div className="flex gap-2">
          <Button
            variant="outline"
            className="flex-1"
            onClick={() => {
              void navigator.clipboard
                .writeText(text)
                .then(() => toast.success('تم النسخ'))
                .catch(() => toast.error('تعذر النسخ. استخدم تنزيل الرموز.'))
            }}
          >
            <Copy className="size-4" aria-hidden />
            نسخ
          </Button>
          <Button
            variant="outline"
            className="flex-1"
            onClick={() => {
              const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
              const link = document.createElement('a')
              link.href = url
              link.download = 'future-kid-recovery-codes.txt'
              link.click()
              URL.revokeObjectURL(url)
            }}
          >
            <Download className="size-4" aria-hidden />
            تنزيل
          </Button>
        </div>
        <label className="flex items-center gap-3 text-sm">
          <input
            type="checkbox"
            className="size-5"
            checked={saved}
            onChange={(event) => setSaved(event.target.checked)}
          />
          حفظت الرموز في مكان آمن
        </label>
        <Button
          disabled={!saved}
          loading={busy}
          onClick={async () => {
            setBusy(true)
            setError(null)
            try {
              await onContinue()
            } catch (err) {
              setError(errorMessage(err))
            } finally {
              setBusy(false)
            }
          }}
          className="w-full"
        >
          <KeyRound className="size-4" aria-hidden />
          متابعة
        </Button>
      </div>
    </AuthShell>
  )
}
