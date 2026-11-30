import type { ReactNode } from 'react'

type BadgeProps = {
  children: ReactNode
  className?: string
  tone?: 'primary' | 'blue' | 'pink' | 'yellow' | 'purple' | 'green'
}

const toneStyles = {
  primary: 'bg-primary/10 text-primary',
  blue: 'bg-pastel-blue text-navy',
  pink: 'bg-pastel-pink text-navy',
  yellow: 'bg-pastel-yellow text-navy',
  purple: 'bg-pastel-purple text-navy',
  green: 'bg-pastel-green text-navy',
} as const

export function Badge({ children, className = '', tone = 'primary' }: BadgeProps) {
  return (
    <span
      className={`inline-flex max-w-full items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold sm:gap-2 sm:px-4 sm:text-sm ${toneStyles[tone]} ${className}`}
    >
      {children}
    </span>
  )
}
