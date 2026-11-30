import { Loader2 } from 'lucide-react'
import { forwardRef, type ButtonHTMLAttributes } from 'react'
import { cn } from './cn'

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'outline' | 'ghost' | 'danger' | 'secondary'
  size?: 'md' | 'sm' | 'icon'
  /** Shows a spinner and disables the button while an action runs. */
  loading?: boolean
}

export const buttonClasses = (
  variant: ButtonProps['variant'] = 'primary',
  size: ButtonProps['size'] = 'md',
) =>
  cn(
    'inline-flex shrink-0 items-center justify-center gap-2 rounded-(--radius-control) font-medium transition-colors',
    'disabled:pointer-events-none disabled:opacity-50',
    size === 'md' && 'min-h-11 px-4 text-sm',
    size === 'sm' && 'min-h-9 px-3 text-sm',
    size === 'icon' && 'size-11',
    variant === 'primary' && 'bg-primary text-primary-fg hover:bg-primary-hover',
    variant === 'secondary' && 'bg-fg text-bg hover:opacity-90',
    variant === 'outline' && 'border border-control-border bg-surface text-fg hover:bg-bg',
    variant === 'ghost' && 'text-fg hover:bg-fg/5',
    variant === 'danger' && 'bg-danger text-white hover:opacity-90',
  )

/** Touch-friendly button (44px minimum height). */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'primary',
    size = 'md',
    loading = false,
    className,
    type = 'button',
    children,
    disabled,
    ...props
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(buttonClasses(variant, size), className)}
      {...props}
    >
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
      {children}
    </button>
  )
})
