'use client'

import { X } from 'lucide-react'
import { Dialog as D, Tabs as T } from 'radix-ui'
import { useRef, type ReactNode, type RefObject } from 'react'
import { Button } from './button'
import { cn } from './cn'

/**
 * Modal dialog. On phones it becomes a bottom sheet (full width, scrollable),
 * on larger screens a centered card. Focus is trapped and Escape closes it.
 */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  wide = false,
  placement = 'center',
  returnFocusRef,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  description?: ReactNode
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
  placement?: 'center' | 'side'
  returnFocusRef?: RefObject<HTMLElement | null>
}) {
  const previousFocus = useRef<HTMLElement | null>(null)
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[1px]" />
        <D.Content
          dir="rtl"
          onOpenAutoFocus={() => {
            previousFocus.current =
              document.activeElement instanceof HTMLElement ? document.activeElement : null
          }}
          onCloseAutoFocus={(event) => {
            const target = returnFocusRef?.current ?? previousFocus.current
            if (target?.isConnected && target !== document.body) {
              event.preventDefault()
              target.focus({ preventScroll: true })
            }
          }}
          className={cn(
            'fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] flex-col rounded-t-(--radius-card) bg-surface text-fg shadow-soft',
            placement === 'side'
              ? 'sm:inset-x-auto sm:inset-y-4 sm:left-4 sm:w-[calc(100%-2rem)] sm:max-h-none sm:rounded-(--radius-card)'
              : 'sm:inset-auto sm:top-1/2 sm:left-1/2 sm:w-[calc(100%-2rem)] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-(--radius-card)',
            wide ? 'sm:max-w-3xl' : 'sm:max-w-lg',
          )}
        >
          <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
            <div>
              <D.Title className="text-lg font-bold">{title}</D.Title>
              {description ? (
                <D.Description className="mt-1 text-sm text-muted">{description}</D.Description>
              ) : (
                <D.Description className="sr-only">{title}</D.Description>
              )}
            </div>
            <D.Close asChild>
              <Button variant="ghost" size="icon" aria-label="إغلاق">
                <X className="size-5" aria-hidden />
              </Button>
            </D.Close>
          </div>
          <div className="overflow-y-auto px-5 py-4">{children}</div>
          {footer ? (
            <div className="flex flex-wrap justify-end gap-2 border-t border-border px-5 py-3">
              {footer}
            </div>
          ) : null}
        </D.Content>
      </D.Portal>
    </D.Root>
  )
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = 'تأكيد',
  danger = false,
  loading = false,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  description?: ReactNode
  confirmLabel?: string
  danger?: boolean
  loading?: boolean
  onConfirm: () => void
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            إلغاء
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} loading={loading} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="text-sm text-muted">{description}</p>
    </Dialog>
  )
}

export function Tabs({
  value,
  onValueChange,
  items,
  children,
}: {
  value: string
  onValueChange: (value: string) => void
  items: { value: string; label: ReactNode }[]
  children: ReactNode
}) {
  return (
    <T.Root value={value} onValueChange={onValueChange} dir="rtl">
      <T.List
        className="-mx-4 mb-4 flex gap-1 overflow-x-auto border-b border-border px-4 sm:mx-0 sm:px-0"
        aria-label="الأقسام"
      >
        {items.map((item) => (
          <T.Trigger
            key={item.value}
            value={item.value}
            className={cn(
              'min-h-11 shrink-0 border-b-2 border-transparent px-3 text-sm font-medium text-muted',
              'data-[state=active]:border-primary data-[state=active]:text-fg',
            )}
          >
            {item.label}
          </T.Trigger>
        ))}
      </T.List>
      {children}
    </T.Root>
  )
}

export const TabPanel = T.Content
