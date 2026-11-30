import { useState, type FormEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '@/auth/AuthContext'
import { BrandMark } from '@/components/brand/BrandMark'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ORG_NAME_EN } from '@/lib/brand'

export function LoginPage() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const from =
    (location.state as { from?: string } | null)?.from &&
    (location.state as { from: string }).from !== '/login'
      ? (location.state as { from: string }).from
      : '/'

  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setSubmitting(true)
    try {
      const loggedIn = await login(identifier.trim(), password)
      const dest =
        loggedIn.role === 'parent'
          ? '/parent'
          : from.startsWith('/parent')
            ? '/'
            : from
      navigate(dest, { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسجيل الدخول')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="relative flex min-h-dvh">
      <div className="pointer-events-none absolute inset-0 -z-10 bg-navy" />
      <div className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top_right,_#ff7a45_0%,_transparent_42%),radial-gradient(ellipse_at_bottom_left,_#d6eafb_0%,_transparent_46%)] opacity-40" />

      <div className="hidden flex-1 flex-col justify-between p-10 text-white lg:flex">
        <div className="flex items-center gap-3">
          <img src="/logo.png" alt="" width={64} height={64} className="size-14 shrink-0 object-contain" />
          <BrandMark inverted />
        </div>
        <div className="max-w-md">
          <p className="font-display text-4xl font-semibold leading-tight">
            يوم الحضانة…
            <br />
            أوضح وأهدى.
          </p>
          <p className="mt-4 text-sm leading-7 text-white/70">
            الطلاب، الحضور، المالية، والصلاحيات في لوحة واحدة بتصميم هادئ وسهل
            على الفريق.
          </p>
        </div>
        <p className="text-xs text-white/40" dir="ltr">
          {ORG_NAME_EN}
        </p>
      </div>

      <div className="flex w-full items-center justify-center bg-bg px-4 py-10 lg:w-[520px] lg:bg-white">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <img src="/logo.png" alt="" width={56} height={56} className="size-12 shrink-0 object-contain" />
            <BrandMark />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">تسجيل الدخول</h1>
          <p className="mt-2 text-sm text-muted">
            أدخل البريد أو الهاتف وكلمة المرور للمتابعة
          </p>

          <form className="mt-8 space-y-4" onSubmit={(e) => void onSubmit(e)}>
            <div className="space-y-2">
              <label htmlFor="identifier" className="text-sm font-medium">
                البريد أو الهاتف
              </label>
              <Input
                id="identifier"
                type="text"
                autoComplete="username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="name@example.com / 01xxxxxxxxx"
                dir="ltr"
                required
              />
            </div>
            <div className="space-y-2">
              <label htmlFor="password" className="text-sm font-medium">
                كلمة المرور
              </label>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                required
              />
            </div>

            {error && (
              <div className="rounded-2xl bg-pastel-pink/80 px-4 py-3 text-sm text-navy">
                {error}
              </div>
            )}

            <Button type="submit" className="mt-2 h-11 w-full" disabled={submitting}>
              {submitting ? 'جارٍ الدخول…' : 'دخول'}
            </Button>
          </form>
        </div>
      </div>
    </div>
  )
}
