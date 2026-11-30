import type { ReactNode } from 'react'

type CardProps = {
  children: ReactNode
  className?: string
  as?: 'div' | 'article' | 'li'
}

export function Card({ children, className = '', as: Tag = 'div' }: CardProps) {
  return (
    <Tag
      className={`rounded-3xl border border-navy/8 bg-surface p-6 shadow-[0_1px_2px_rgb(22_35_63_/_0.04),0_16px_40px_-20px_rgb(22_35_63_/_0.18)] ${className}`}
    >
      {children}
    </Tag>
  )
}
