'use client'

import { Button, Dialog } from '@fk/ui'
import { useRouter } from 'next/navigation'
import { useLayoutEffect, useState } from 'react'
import { toast } from 'sonner'
import { errorMessage } from '@/lib/errors'
import { requestNavigation } from '@/lib/navigation'
import { guardHistoryDraft } from '@/lib/history-draft'

/** Save/discard/stay for scope changes and internal links; browser exit also warns. */
export function DraftGuard({
  dirty,
  save,
  discard,
  canSave = true,
}: {
  dirty: boolean
  save: () => Promise<unknown>
  discard: () => void
  canSave?: boolean
}) {
  const router = useRouter()
  const [next, setNext] = useState<{ proceed: () => void } | null>(null)
  const [busy, setBusy] = useState(false)
  useLayoutEffect(() => {
    if (!dirty) return
    const navigation = (event: Event) => {
      event.preventDefault()
      setNext((event as CustomEvent<{ proceed: () => void }>).detail)
    }
    const leaving = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    const click = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return
      const link = (event.target as Element).closest<HTMLAnchorElement>('a[href]')
      if (!link || link.target === '_blank' || link.hasAttribute('download')) return
      const url = new URL(link.href, window.location.href)
      if (url.origin !== window.location.origin || url.href === window.location.href) return
      event.preventDefault()
      requestNavigation(() => router.push(`${url.pathname}${url.search}${url.hash}`))
    }
    window.addEventListener('fk:before-navigation', navigation)
    window.addEventListener('beforeunload', leaving)
    document.addEventListener('click', click, true)
    const stopHistoryGuard = guardHistoryDraft(requestNavigation)
    return () => {
      window.removeEventListener('fk:before-navigation', navigation)
      window.removeEventListener('beforeunload', leaving)
      document.removeEventListener('click', click, true)
      stopHistoryGuard()
    }
  }, [dirty, router])
  return (
    <Dialog
      open={Boolean(next)}
      onOpenChange={(open) => !open && !busy && setNext(null)}
      title="تغييرات غير محفوظة"
      description="احفظ التغييرات قبل الانتقال، أو تجاهلها، أو ابقَ لمتابعة العمل."
      footer={
        <>
          <Button variant="outline" disabled={busy} onClick={() => setNext(null)}>
            البقاء
          </Button>
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => {
              discard()
              const action = next
              setNext(null)
              action?.proceed()
            }}
          >
            تجاهل التغييرات
          </Button>
          <Button
            loading={busy}
            disabled={!canSave}
            onClick={async () => {
              setBusy(true)
              try {
                await save()
                const action = next
                setNext(null)
                action?.proceed()
              } catch (err) {
                toast.error(errorMessage(err))
              } finally {
                setBusy(false)
              }
            }}
          >
            حفظ ثم الانتقال
          </Button>
        </>
      }
    >
      <p className="text-sm text-muted">ستبقى المسودة مفتوحة إذا تعذر الحفظ.</p>
    </Dialog>
  )
}
