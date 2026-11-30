import type * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'

const badgeVariants = cva(
  'inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-semibold tracking-wide whitespace-nowrap',
  {
    variants: {
      tone: {
        neutral: 'bg-navy/8 text-navy',
        success: 'bg-pastel-green text-navy',
        warning: 'bg-pastel-yellow text-navy',
        danger: 'bg-pastel-pink text-navy',
        info: 'bg-pastel-blue text-navy',
        soft: 'bg-pastel-purple/70 text-navy',
      },
    },
    defaultVariants: {
      tone: 'neutral',
    },
  },
)

export type BadgeTone = NonNullable<VariantProps<typeof badgeVariants>['tone']>

export function Badge({
  className,
  tone,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return (
    <span className={cn(badgeVariants({ tone }), className)} {...props} />
  )
}

const STATUS_TONES: Record<string, BadgeTone> = {
  active: 'success',
  present: 'success',
  paid: 'success',
  inactive: 'neutral',
  withdrawn: 'soft',
  pending: 'warning',
  due: 'warning',
  late: 'warning',
  overdue: 'danger',
  absent: 'danger',
}

export function StatusBadge({
  status,
  label,
  className,
}: {
  status: string
  label?: string
  className?: string
}) {
  return (
    <Badge
      tone={STATUS_TONES[status] ?? 'neutral'}
      className={className}
    >
      {label ?? status}
    </Badge>
  )
}
