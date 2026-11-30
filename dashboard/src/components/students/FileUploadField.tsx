import { useState } from 'react'
import { Upload, X } from 'lucide-react'
import { uploadFile } from '@/lib/api'
import { cn } from '@/lib/utils'
import { SecureImg } from '@/components/ui/secure-img'
import { SecureMediaLink } from '@/components/ui/secure-media-link'

type Props = {
  id: string
  value: string
  onChange: (url: string) => void
  accept?: string
  previewAlt?: string
  showPreview?: boolean
  compact?: boolean
}

export function FileUploadField({
  id,
  value,
  onChange,
  accept = 'image/*,application/pdf',
  previewAlt = 'مرفق',
  showPreview = true,
  compact = false,
}: Props) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const isImage = Boolean(value) && !value.toLowerCase().endsWith('.pdf')

  async function onPick(file?: File) {
    if (!file) return
    setBusy(true)
    setError(null)
    try {
      const url = await uploadFile(file)
      onChange(url)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر رفع الملف')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2">
      <div className={cn('flex items-start gap-3', compact && 'flex-col gap-2')}>
        {showPreview &&
          (value ? (
            isImage ? (
              <SecureImg
                path={value}
                alt={previewAlt}
                className="h-24 w-24 rounded-xl object-cover ring-1 ring-navy/10"
              />
            ) : (
              <SecureMediaLink
                path={value}
                className="text-sm text-navy underline"
              >
                عرض الملف
              </SecureMediaLink>
            )
          ) : null)}
        <label
          htmlFor={id}
          className={cn(
            'flex cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed px-3 py-3 text-sm transition',
            busy
              ? 'border-navy/10 bg-bg text-muted'
              : 'border-navy/15 bg-bg/70 text-navy hover:border-primary/50 hover:bg-pastel-yellow/50',
            compact ? 'w-full' : 'min-h-24 min-w-40 flex-1',
          )}
        >
          <Upload className="size-4 shrink-0" aria-hidden />
          <span>{busy ? 'جارٍ الرفع…' : value ? 'تغيير الملف' : 'اضغط لرفع الملف'}</span>
          <input
            id={id}
            type="file"
            accept={accept}
            className="sr-only"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              void onPick(file)
            }}
          />
        </label>
        {value && (
          <button
            type="button"
            className="inline-flex h-9 items-center gap-1 rounded-lg px-2 text-xs text-muted hover:bg-pastel-pink/70 hover:text-navy"
            onClick={() => onChange('')}
          >
            <X className="size-3.5" aria-hidden />
            حذف
          </button>
        )}
      </div>
      {error && <p className="text-xs text-red-700">{error}</p>}
    </div>
  )
}
