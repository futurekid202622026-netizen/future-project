import { useMemo, useState } from 'react'
import { Copy, Send } from 'lucide-react'
import { fetchStudentReport } from '@/lib/api'
import {
  formatStudentReportMessage,
  openExternalShare,
  parentPhoneOptions,
  telegramShareUrl,
  whatsappShareUrl,
} from '@/lib/share'
import type { Student, StudentReport } from '@/types/nursery'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'

type Props = {
  report?: StudentReport | null
  student?: Student | null
  studentId?: string
  compact?: boolean
}

export function StudentReportShare({ report, student, studentId, compact }: Props) {
  const [busy, setBusy] = useState<'whatsapp' | 'telegram' | 'copy' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [phoneKey, setPhoneKey] = useState<string | null>(null)
  const [loaded, setLoaded] = useState<StudentReport | null>(null)

  const resolved = report ?? loaded
  const phones = useMemo(
    () => parentPhoneOptions(resolved?.student ?? student ?? null),
    [resolved, student],
  )
  const selected = phones.find((p) => p.key === phoneKey) ?? phones[0] ?? null

  async function resolveReport() {
    if (report) return report
    if (loaded) return loaded
    const id = studentId ?? student?.id
    if (!id) throw new Error('لا يوجد تقرير للمشاركة')
    const next = await fetchStudentReport(id)
    setLoaded(next)
    return next
  }

  async function share(kind: 'whatsapp' | 'telegram' | 'copy') {
    setError(null)
    setCopied(false)
    setBusy(kind)
    try {
      const nextReport = await resolveReport()
      const options = parentPhoneOptions(nextReport.student)
      const phone = options.find((p) => p.key === phoneKey) ?? options[0] ?? selected
      const text = formatStudentReportMessage(nextReport)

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

      openExternalShare(telegramShareUrl(text))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر مشاركة التقرير')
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
        <CardTitle>مشاركة التقرير مع ولي الأمر</CardTitle>
        <CardDescription>
          واتساب يفتح محادثة الرقم مباشرة بنص التقرير كاملًا. تيليجرام يفتح نافذة المشاركة لاختيار ولي الأمر.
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
            لا يوجد رقم مسجّل. يمكنك نسخ النص أو المشاركة عبر تيليجرام ثم اختيار المحادثة.
          </p>
        )}
        {actions}
        {error ? <p className="text-sm text-red-700">{error}</p> : null}
      </CardContent>
    </Card>
  )
}
