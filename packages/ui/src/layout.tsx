import { Inbox, Loader2 } from 'lucide-react'
import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from './cn'

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'rounded-(--radius-card) border border-border bg-surface p-4 shadow-soft sm:p-6',
        className,
      )}
      {...props}
    />
  )
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
}) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold text-fg">{title}</h1>
        {description ? <p className="mt-1 text-sm text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  )
}

const tones = {
  neutral: 'bg-fg/8 text-fg',
  success: 'bg-success/12 text-success-fg',
  warning: 'bg-warning/15 text-warning-fg',
  danger: 'bg-danger/12 text-danger-fg',
  info: 'bg-info/12 text-info-fg',
  brand: 'bg-primary/15 text-link',
} as const

export function Badge({
  tone = 'neutral',
  className,
  ...props
}: HTMLAttributes<HTMLSpanElement> & { tone?: keyof typeof tones }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium',
        tones[tone],
        className,
      )}
      {...props}
    />
  )
}

export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  icon?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-(--radius-card) border border-dashed border-border px-6 py-12 text-center">
      <div className="text-muted" aria-hidden>
        {icon ?? <Inbox className="size-10" />}
      </div>
      <p className="font-medium text-fg">{title}</p>
      {description ? <p className="max-w-sm text-sm text-muted">{description}</p> : null}
      {action}
    </div>
  )
}

export function Spinner({
  label = 'جارٍ التحميل…',
  className,
}: {
  label?: string
  className?: string
}) {
  return (
    <div
      role="status"
      className={cn('flex items-center justify-center gap-2 py-10 text-muted', className)}
    >
      <Loader2 className="size-5 animate-spin" aria-hidden />
      <span className="text-sm">{label}</span>
    </div>
  )
}

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cn('animate-pulse rounded-(--radius-control) bg-fg/8', className)}
    />
  )
}

export function Stat({
  label,
  value,
  hint,
  tone = 'neutral',
}: {
  label: ReactNode
  value: ReactNode
  hint?: ReactNode
  tone?: 'neutral' | 'success' | 'warning' | 'danger'
}) {
  return (
    <div className="rounded-(--radius-card) border border-border bg-surface p-4">
      <p className="text-sm text-muted">{label}</p>
      <p
        className={cn(
          'mt-1 text-2xl font-bold tabular-nums',
          tone === 'success' && 'text-success-fg',
          tone === 'warning' && 'text-warning-fg',
          tone === 'danger' && 'text-danger-fg',
        )}
      >
        {value}
      </p>
      {hint ? <p className="mt-1 text-xs text-muted">{hint}</p> : null}
    </div>
  )
}

export function Alert({
  tone = 'info',
  children,
  className,
}: {
  tone?: 'info' | 'warning' | 'danger' | 'success'
  children: ReactNode
  className?: string
}) {
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cn(
        'rounded-(--radius-control) border px-4 py-3 text-sm',
        tone === 'info' && 'border-info/30 bg-info/8 text-fg',
        tone === 'warning' && 'border-warning/40 bg-warning/10 text-fg',
        tone === 'danger' && 'border-danger/30 bg-danger/8 text-danger-fg',
        tone === 'success' && 'border-success/30 bg-success/8 text-fg',
        className,
      )}
    >
      {children}
    </div>
  )
}
