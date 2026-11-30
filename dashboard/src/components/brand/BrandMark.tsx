import { ORG_NAME_AR, ORG_NAME_EN, ORG_SYSTEM_LABEL } from '@/lib/brand'
import { cn } from '@/lib/utils'

type Props = {
  compact?: boolean
  inverted?: boolean | 'sidebar'
  subtitle?: string
  className?: string
}

export function BrandMark({
  compact,
  inverted = false,
  subtitle = ORG_SYSTEM_LABEL,
  className,
}: Props) {
  const titleTone =
    inverted === true
      ? 'text-white'
      : inverted === 'sidebar'
        ? 'text-navy lg:text-white'
        : 'text-navy'
  const enTone =
    inverted === true
      ? 'text-white/70'
      : inverted === 'sidebar'
        ? 'text-muted lg:text-white/70'
        : 'text-muted'
  const subTone =
    inverted === true
      ? 'text-white/55'
      : inverted === 'sidebar'
        ? 'text-muted lg:text-white/55'
        : 'text-muted'

  return (
    <div
      className={cn(
        'flex min-w-0 items-center gap-x-2.5',
        compact
          ? 'flex-col items-start gap-y-0.5'
          : 'flex-wrap gap-y-1 lg:flex-nowrap lg:whitespace-nowrap',
        className,
      )}
    >
      <p
        className={cn(
          'whitespace-nowrap font-display font-semibold leading-none',
          compact ? 'text-base lg:text-lg' : 'text-xl',
          titleTone,
        )}
      >
        {ORG_NAME_AR}
      </p>
      <p
        className={cn(
          'font-semibold tracking-[0.08em]',
          compact ? 'text-[10px] lg:text-[11px]' : 'text-xs',
          enTone,
        )}
        dir="ltr"
      >
        {ORG_NAME_EN}
      </p>
      {subtitle ? (
        <p className={cn(compact ? 'text-[11px]' : 'text-xs', subTone)}>{subtitle}</p>
      ) : null}
    </div>
  )
}

export function BranchName({
  name,
  nameEn,
  className,
}: {
  name: string
  nameEn?: string | null
  className?: string
}) {
  return (
    <span className={cn('flex flex-col leading-tight', className)}>
      <span>{name}</span>
      {nameEn ? (
        <span className="text-xs text-muted" dir="ltr">
          {nameEn}
        </span>
      ) : null}
    </span>
  )
}

export function branchOptionLabel(name: string, nameEn?: string | null) {
  return nameEn ? `${name} — ${nameEn}` : name
}
