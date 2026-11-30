'use client'

import { PASSWORD_MIN, passwordProblems } from '@fk/shared'
import { cn, Input } from '@fk/ui'
import { Check, Eye, EyeOff, X } from 'lucide-react'
import { forwardRef, useState, type InputHTMLAttributes } from 'react'

/** Password input with a show/hide toggle (helps people typing on phones). */
export const PasswordInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function PasswordInput({ className, ...props }, ref) {
    const [visible, setVisible] = useState(false)
    // The toggle and its reserved padding must share the password's LTR direction.
    return (
      <div className="relative" dir="ltr">
        <Input
          {...props}
          ref={ref}
          type={visible ? 'text' : 'password'}
          dir="ltr"
          className={cn(className, 'pe-12 text-start [&::-ms-reveal]:hidden')}
        />
        <button
          type="button"
          onClick={() => setVisible((value) => !value)}
          disabled={props.disabled}
          className="absolute inset-y-0 end-0 grid w-11 cursor-pointer place-items-center rounded-(--radius-control) text-muted hover:text-fg disabled:cursor-not-allowed disabled:opacity-60"
          aria-controls={props.id}
          aria-label={visible ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
          aria-pressed={visible}
        >
          {visible ? (
            <EyeOff className="size-5" aria-hidden />
          ) : (
            <Eye className="size-5" aria-hidden />
          )}
        </button>
      </div>
    )
  },
)

/** Live checklist of the password policy (the server enforces it too, with the person's own details). */
export function PasswordRules({ value }: { value: string }) {
  const problems = passwordProblems(value)
  const rules = [
    {
      ok: value.length >= PASSWORD_MIN,
      label: `${PASSWORD_MIN} أحرف على الأقل — يُفضّل جملة يسهل تذكرها`,
    },
    { ok: value.length > 0 && !problems.includes('too_common'), label: 'ليست كلمة مرور شائعة' },
    { ok: false, label: 'لا تحتوي على اسمك أو بريدك أو رقم هاتفك', neutral: true },
  ]
  return (
    <ul className="mt-2 flex flex-col gap-1 text-xs" aria-label="شروط كلمة المرور">
      {rules.map((rule) => (
        <li
          key={rule.label}
          className={rule.neutral ? 'text-muted' : rule.ok ? 'text-success-fg' : 'text-muted'}
        >
          <span className="inline-flex items-center gap-1.5">
            {rule.neutral ? null : rule.ok ? (
              <Check className="size-3.5" aria-hidden />
            ) : (
              <X className="size-3.5" aria-hidden />
            )}
            {rule.label}
          </span>
        </li>
      ))}
    </ul>
  )
}
