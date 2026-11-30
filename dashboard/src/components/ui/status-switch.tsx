import { cn } from '@/lib/utils'

type Props = {
  checked: boolean
  onCheckedChange: (next: boolean) => void
  activeLabel?: string
  inactiveLabel?: string
  disabled?: boolean
  id?: string
}

export function StatusSwitch({
  checked,
  onCheckedChange,
  activeLabel = 'نشط',
  inactiveLabel = 'معطّل',
  disabled,
  id,
}: Props) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        'inline-flex items-center gap-3 rounded-full border px-2 py-1.5 text-sm transition',
        checked
          ? 'border-emerald-200 bg-pastel-green/70'
          : 'border-navy/10 bg-navy/5',
        disabled && 'cursor-not-allowed opacity-60',
      )}
    >
      <span
        dir="ltr"
        className={cn(
          'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition',
          checked ? 'bg-emerald-500' : 'bg-navy/25',
        )}
      >
        <span
          className={cn(
            'inline-block size-5 rounded-full bg-white shadow transition',
            checked ? 'translate-x-[22px]' : 'translate-x-0.5',
          )}
        />
      </span>
      <span className="min-w-12 font-medium">{checked ? activeLabel : inactiveLabel}</span>
    </button>
  )
}
