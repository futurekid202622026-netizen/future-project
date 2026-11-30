import { useMemo, useState } from 'react'
import { Copy, Send } from 'lucide-react'
import { createStudentApplicationShare, getStudent } from '@/lib/api'
import {
  formatEnrollmentContractMessage,
  openExternalShare,
  parentPhoneOptions,
  telegramShareUrl,
  whatsappShareUrl,
} from '@/lib/share'
import type { Student } from '@/types/nursery'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'

type Props = {
  student?: Student | null
  studentId?: string
  compact?: boolean
}

export function StudentContractShare({ student, studentId, compact }: Props) {
  const [busy, setBusy] = useState<'whatsapp' | 'telegram' | 'copy' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [phoneKey, setPhoneKey] = useState<string | null>(null)
  const [loaded, setLoaded] = useState<Student | null>(null)

  const resolved = student ?? loaded
  const phones = useMemo(() => parentPhoneOptions(resolved ?? null), [resolved])
  const selected = phones.find((p) => p.key === phoneKey) ?? phones[0] ?? null

  async function resolveStudent() {
    if (student) return student
    if (loaded) return loaded
    const id = studentId
    if (!id) throw new Error('لا يوجد عقد للمشاركة')
    const next = await getStudent(id)
    setLoaded(next)
    return next
  }

  async function share(kind: 'whatsapp' | 'telegram' | 'copy') {
    setError(null)
    setCopied(false)
    setBusy(kind)
    try {
      const next = await resolveStudent()
      const options = parentPhoneOptions(next)
      const phone = options.find((p) => p.key === phoneKey) ?? options[0] ?? selected
      const contractUrl = await createStudentApplicationShare(next.id)
      const text = formatEnrollmentContractMessage(next, contractUrl)

      if (kind === 'copy') {
        await navigator.clipboard.writeText(text)
        setCopied(true)
        window.setTimeout(() => setCopied(false), 2500)
        return
      }

      if (kind === 'whatsapp') {
        if (!phone?.phone) {
          setError('لا يوجد رقم هاتف لولي الأمر لإرسال واتساب')
          return
        }
        openExternalShare(whatsappShareUrl(phone.phone, text))
        return
      }

      openExternalShare(telegramShareUrl(text, contractUrl))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر مشاركة العقد')
    } finally {
      setBusy(null)
    }
  }

  const actions = (
    <div className="flex flex-wrap gap-2">
      <Button
        type="button"
        size={compact ? 'sm' : 'default'}
        className="bg-[#25D366] text-white hover:bg-[#1ebe5d]"
        disabled={busy !== null}
        onClick={() => void share('whatsapp')}
      >
        <Send className="size-4" aria-hidden />
        {busy === 'whatsapp' ? 'جارٍ التحضير…' : 'واتساب'}
      </Button>
      <Button
        type="button"
        size={compact ? 'sm' : 'default'}
        className="bg-[#229ED9] text-white hover:bg-[#1b8fc4]"
        disabled={busy !== null}
        onClick={() => void share('telegram')}
      >
        <Send className="size-4" aria-hidden />
        {busy === 'telegram' ? 'جارٍ التحضير…' : 'تيليجرام'}
      </Button>
      <Button
        type="button"
        size={compact ? 'sm' : 'default'}
        variant="outline"
        disabled={busy !== null}
        onClick={() => void share('copy')}
      >
        <Copy className="size-4" aria-hidden />
        {copied ? 'تم النسخ' : 'نسخ النص'}
      </Button>
    </div>
  )

  if (compact) {
    return (
      <div className="print:hidden">
        {actions}
        {error ? <p className="mt-1 text-xs text-red-700">{error}</p> : null}
      </div>
    )
  }

  return (
    <Card className="print:hidden">
      <CardHeader>
        <CardTitle>إرسال عقد الالتحاق لولي الأمر</CardTitle>
        <CardDescription>
          الرسالة تتضمن رابط العقد. ولي الأمر يفتح الرابط ويحمّل ملف PDF من غير تسجيل دخول.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {phones.length > 0 ? (
          <label className="block space-y-1 text-sm">
            <span className="font-medium">إرسال إلى</span>
            <select
              className="fk-select w-full max-w-md"
              value={selected?.key ?? ''}
              onChange={(e) => setPhoneKey(e.target.value)}
            >
              {phones.map((option) => (
                <option key={option.key} value={option.key}>
                  {option.label} — {option.phone}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p className="rounded-xl bg-pastel-yellow/70 px-4 py-3 text-sm">
            لا يوجد رقم مسجّل. يمكنك نسخ الرسالة مع رابط العقد أو المشاركة عبر تيليجرام.
          </p>
        )}
        {actions}
        {error ? <p className="text-sm text-red-700">{error}</p> : null}
      </CardContent>
    </Card>
  )
}
