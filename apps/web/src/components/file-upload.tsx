'use client'

import { Button } from '@fk/ui'
import { canCustomFilePurpose, type FilePurpose } from '@fk/shared'
import { useQuery } from '@tanstack/react-query'
import { Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { api, ApiError } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { useMe } from '@/lib/session'

export type UploadedFile = { id: string; scanStatus: string }

/** Uploads one file for a purpose and branch; the server checks the real type and inspects it before release. */
export function FileUploadButton({
  purpose,
  branchId,
  accept,
  label,
  onUploaded,
  onUploadingChange,
}: {
  purpose: string
  branchId: string
  accept: string
  label: string
  onUploaded: (file: UploadedFile) => void | Promise<void>
  onUploadingChange?: (uploading: boolean) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const me = useMe()
  const [busy, setBusy] = useState(false)
  const [savedId, setSavedId] = useState<string | null>(null)
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={accept}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={async (event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (!file) return
          if (file.size > 15 * 1024 * 1024) {
            toast.error('حجم الملف أكبر من 15 ميجابايت')
            return
          }
          setBusy(true)
          onUploadingChange?.(true)
          try {
            const form = new FormData()
            form.set('purpose', purpose)
            form.set('branchId', branchId)
            form.set('file', file)
            const uploaded = await api<UploadedFile>('/files', { method: 'POST', form })
            await onUploaded(uploaded)
          } catch (err) {
            const receipt =
              err instanceof ApiError && err.status === 503
                ? err.details.find((detail) => detail.path === 'fileId')?.message
                : undefined
            if (receipt && /^[0-9a-f-]{36}$/i.test(receipt)) {
              setSavedId(receipt)
              toast.info('حُفظ الملف بأمان وينتظر استئناف الفحص. تحقق منه قبل رفع نسخة أخرى.')
            } else toast.error(errorMessage(err))
          } finally {
            setBusy(false)
            onUploadingChange?.(false)
          }
        }}
      />
      <Button
        variant="outline"
        size="sm"
        loading={busy}
        disabled={
          Boolean(savedId) ||
          (me.role === 'custom_staff' && !canCustomFilePurpose(me, purpose as FilePurpose, true))
        }
        onClick={() => input.current?.click()}
      >
        <Upload className="size-4" aria-hidden />
        {label}
      </Button>
      {savedId ? (
        <Button
          variant="outline"
          size="sm"
          loading={busy}
          onClick={async () => {
            setBusy(true)
            onUploadingChange?.(true)
            try {
              const file = await api<UploadedFile>(`/files/${savedId}`)
              await onUploaded(file)
              setSavedId(null)
              toast.info('تم ربط الملف المحفوظ. سيُتاح بعد اكتمال الفحص.')
            } catch (err) {
              toast.error(errorMessage(err))
            } finally {
              setBusy(false)
              onUploadingChange?.(false)
            }
          }}
        >
          التحقق من الملف المحفوظ
        </Button>
      ) : null}
    </>
  )
}

/**
 * Shows a protected image through a short-lived signed link. While the file is still
 * being inspected the API answers 409; we retry a few times.
 */
export function ProtectedImage({
  fileId,
  alt,
  className,
}: {
  fileId: string
  alt: string
  className?: string
}) {
  const link = useQuery({
    queryKey: ['file-url', fileId],
    queryFn: ({ signal }) =>
      api<{ url: string; expiresAt: string }>(`/files/${fileId}/url`, { signal }),
    retry: 6,
    retryDelay: 2_000,
    staleTime: 45_000,
  })
  if (!link.data) {
    return (
      <div
        className={className}
        aria-label={link.isError ? 'الصورة غير متاحة' : 'جارٍ تحميل الصورة'}
      />
    )
  }
  // eslint-disable-next-line @next/next/no-img-element -- signed, expiring URL; not optimisable
  return <img src={link.data.url} alt={alt} className={className} />
}
