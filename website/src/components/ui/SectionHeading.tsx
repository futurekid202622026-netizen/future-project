import type { ReactNode } from 'react'
import { Badge } from './Badge'

type SectionHeadingProps = {
  eyebrow?: string
  title: string
  description?: string
  align?: 'left' | 'center'
  children?: ReactNode
  className?: string
  id?: string
  eyebrowTone?: 'primary' | 'blue' | 'pink' | 'yellow' | 'purple' | 'green'
}

export function SectionHeading({
  eyebrow,
  title,
  description,
  align = 'left',
  children,
  className = '',
  id,
  eyebrowTone = 'primary',
}: SectionHeadingProps) {
  const alignment =
    align === 'center' ? 'mx-auto text-center items-center' : 'items-start text-start'

  return (
    <div className={`flex w-full max-w-2xl flex-col gap-3 md:gap-4 ${alignment} ${className}`}>
      {eyebrow ? <Badge tone={eyebrowTone}>{eyebrow}</Badge> : null}
      <h2 id={id} className="text-balance">
        {title}
      </h2>
      {description ? (
        <p className="text-base text-muted md:text-lg">{description}</p>
      ) : null}
      {children}
    </div>
  )
}
