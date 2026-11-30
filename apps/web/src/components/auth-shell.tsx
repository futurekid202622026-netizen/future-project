import Link from 'next/link'
import type { ReactNode } from 'react'

/** Centered card used by every sign-in screen. */
export function AuthShell({
  title,
  subtitle,
  children,
  footer,
}: {
  title: ReactNode
  subtitle?: ReactNode
  children: ReactNode
  footer?: ReactNode
}) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 px-4 py-10">
      <Link href="/" className="flex items-center gap-3" aria-label="الصفحة الرئيسية">
        <span className="grid size-12 place-items-center rounded-2xl bg-primary text-2xl font-bold text-primary-fg">
          F
        </span>
        <span className="text-lg font-bold">أكاديمية فيوتشر كيد</span>
      </Link>
      <div className="w-full max-w-md rounded-(--radius-card) border border-border bg-surface p-6 shadow-soft sm:p-8">
        <h1 className="text-xl font-bold">{title}</h1>
        {subtitle ? <p className="mt-1 text-sm text-muted">{subtitle}</p> : null}
        <div className="mt-6">{children}</div>
      </div>
      {footer ? <div className="text-sm text-muted">{footer}</div> : null}
    </main>
  )
}
