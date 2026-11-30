'use client'

import { cn } from '@fk/ui'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

export function FinanceMetric({
  label,
  value,
  hint,
  icon: Icon,
  tone = 'neutral',
}: {
  label: string
  value: ReactNode
  hint?: string
  icon: LucideIcon
  tone?: 'neutral' | 'brand' | 'success' | 'warning' | 'danger'
}) {
  return (
    <div className="min-w-0 rounded-2xl border border-border bg-surface p-4 sm:p-5">
      <div className="flex items-start justify-between gap-2">
        <p className="pt-1 text-sm font-medium text-muted">{label}</p>
        <span
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-xl',
            tone === 'neutral' && 'bg-fg/5 text-muted',
            tone === 'brand' && 'bg-primary/12 text-link',
            tone === 'success' && 'bg-success/10 text-success-fg',
            tone === 'warning' && 'bg-warning/12 text-warning-fg',
            tone === 'danger' && 'bg-danger/10 text-danger-fg',
          )}
        >
          <Icon className="size-4.5" aria-hidden />
        </span>
      </div>
      <p className="mt-3 break-words text-2xl leading-snug font-bold tracking-tight tabular-nums sm:text-3xl">
        {value}
      </p>
      {hint ? <p className="mt-2 text-xs leading-relaxed text-muted">{hint}</p> : null}
    </div>
  )
}
