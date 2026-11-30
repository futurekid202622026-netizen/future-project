import { Link } from 'react-router-dom'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import type { ButtonSize, ButtonVariant } from '@/types'

type CommonProps = {
  variant?: ButtonVariant
  size?: ButtonSize
  children: ReactNode
  className?: string
}

type ButtonAsButton = CommonProps &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, keyof CommonProps> & {
    to?: undefined
  }

type ButtonAsLink = CommonProps & {
  to: string
  onClick?: () => void
}

export type ButtonProps = ButtonAsButton | ButtonAsLink

const variantStyles: Record<ButtonVariant, string> = {
  primary:
    'bg-primary text-white shadow-[0_10px_24px_-8px_rgb(255_122_69_/_0.75)] hover:bg-primary-dark',
  outline:
    'border border-navy/12 bg-white text-navy shadow-sm hover:border-navy/25 hover:bg-white',
  ghost: 'bg-transparent text-navy hover:bg-navy/6',
}

const sizeStyles: Record<ButtonSize, string> = {
  sm: 'min-h-11 px-4 py-2 text-sm',
  md: 'min-h-11 px-5 py-3 text-base sm:px-6',
  lg: 'min-h-12 px-6 py-3.5 text-base sm:px-8 md:text-lg',
}

function cx(...parts: Array<string | false | undefined>) {
  return parts.filter(Boolean).join(' ')
}

function buttonClasses(
  variant: ButtonVariant,
  size: ButtonSize,
  className?: string,
) {
  return cx(
    'inline-flex items-center justify-center gap-2 rounded-2xl font-display font-semibold transition-all duration-200 ease-out',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2',
    'disabled:pointer-events-none disabled:opacity-50 active:scale-[0.98]',
    variantStyles[variant],
    sizeStyles[size],
    className,
  )
}

export function Button(props: ButtonProps) {
  const variant = props.variant ?? 'primary'
  const size = props.size ?? 'md'
  const classes = buttonClasses(variant, size, props.className)

  if (typeof props.to === 'string') {
    return (
      <Link to={props.to} className={classes} onClick={props.onClick}>
        {props.children}
      </Link>
    )
  }

  const { children, className: _className, variant: _variant, size: _size, type = 'button', ...rest } =
    props

  return (
    <button type={type} className={classes} {...rest}>
      {children}
    </button>
  )
}
