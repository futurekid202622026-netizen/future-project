import { ORG_NAME_AR, ORG_NAME_EN } from '@/lib/brand'
import type { Student, StudentReport } from '@/types/nursery'
import {
  ATTENDANCE_STATUS_LABELS_AR,
  BEHAVIOR_TYPE_LABELS_AR,
  ENROLLMENT_PAYMENT_LABELS_AR,
  FEE_CYCLE_LABELS_AR,
  GENDER_LABELS_AR,
  NURSERY_SHIFT_LABELS_AR,
} from '@/types/nursery'

export function digitsPhone(phone: string) {
  const digits = phone.replace(/\D/g, '')
  if (!digits) return ''
  if (digits.startsWith('00')) return digits.slice(2)
  if (/^01[0125]\d{8}$/.test(digits)) return `20${digits.slice(1)}`
  if (/^05\d{8}$/.test(digits)) return `966${digits.slice(1)}`
  if (digits.startsWith('0')) return `20${digits.slice(1)}`
  return digits
}

export function whatsappShareUrl(phone: string, text: string) {
  const digits = digitsPhone(phone)
  const base = digits ? `https://wa.me/${digits}` : 'https://wa.me/'
  return `${base}?text=${encodeURIComponent(text)}`
}

export function telegramShareUrl(text: string, url?: string) {
  const params = new URLSearchParams()
  params.set('url', url || 'https://t.me')
  params.set('text', text)
  return `https://t.me/share/url?${params.toString()}`
}

export function openExternalShare(url: string) {
  const opened = window.open(url, '_blank', 'noopener,noreferrer')
  if (!opened) window.location.assign(url)
}

export function downloadFile(file: File) {
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
}

export async function tryNativeFileShare(title: string, text: string, file: File) {
  const payload: ShareData = { title, text, files: [file] }
  if (typeof navigator.share !== 'function') return false
  if (typeof navigator.canShare === 'function' && !navigator.canShare({ files: [file] })) {
    return false
  }
  try {
    await navigator.share(payload)
    return true
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') return true
    return false
  }
}

export type ParentPhoneOption = {
  key: string
  label: string
  phone: string
}

export function parentPhoneOptions(student?: Student | null): ParentPhoneOption[] {
  if (!student) return []
  const seen = new Set<string>()
  const options: ParentPhoneOption[] = []

  const add = (key: string, label: string, phone?: string | null) => {
    const trimmed = phone?.trim() ?? ''
    const digits = digitsPhone(trimmed)
    if (!trimmed || !digits || seen.has(digits)) return
    seen.add(digits)
    options.push({ key, label, phone: trimmed })
  }

  add('guardian', student.guardianName || 'ولي الأمر', student.guardianPhone)
  add('father', student.father?.name ? `الأب (${student.father.name})` : 'الأب', student.father?.phone)
  add('mother', student.mother?.name ? `الأم (${student.mother.name})` : 'الأم', student.mother?.phone)
  return options
}

function dateAr(iso?: string | null) {
  return iso ? iso.slice(0, 10) : '-'
}

export function formatStudentReportMessage(report: StudentReport) {
  const { student, attendance, evaluations, behaviors } = report
  const lines: string[] = [
    ORG_NAME_AR,
    ORG_NAME_EN,
    '',
    `تقرير الطالب: ${student.name}`,
  ]

  if (student.branchName) {
    lines.push(`الفرع: ${student.branchName}`)
  }
  if (student.className) {
    lines.push(`الفصل: ${student.className}`)
  }

  lines.push(`ولي الأمر: ${student.guardianName} - ${student.guardianPhone}`)
  lines.push(`تاريخ التقرير: ${dateAr(report.generatedAt)}`)
  lines.push('')
  lines.push(`الحضور (${attendance.currentMonth})`)
  lines.push(
    `حاضر ${attendance.summary.present} / غائب ${attendance.summary.absent} / متأخر ${attendance.summary.late} / النسبة ${attendance.summary.rate}%`,
  )

  if (attendance.recent.length) {
    lines.push('آخر أيام الحضور:')
    for (const row of attendance.recent.slice(0, 8)) {
      const note = row.note ? ` (${row.note})` : ''
      lines.push(`- ${dateAr(row.date)}: ${ATTENDANCE_STATUS_LABELS_AR[row.status]}${note}`)
    }
  }

  lines.push('')
  if (evaluations.length === 0) {
    lines.push('التقييمات: لا توجد تقييمات بعد.')
  } else {
    lines.push('التقييمات:')
    for (const evaluation of evaluations.slice(0, 3)) {
      lines.push(`- ${evaluation.period} - متوسط ${evaluation.averageScore}/5`)
      for (const criterion of evaluation.criteria.slice(0, 6)) {
        lines.push(`   - ${criterion.name}: ${criterion.score}/5`)
      }
      if (evaluation.overallNote) {
        lines.push(`   ملاحظة: ${evaluation.overallNote}`)
      }
    }
  }

  lines.push('')
  lines.push(`السلوك: إيجابي ${behaviors.positiveCount} / سلبي ${behaviors.negativeCount}`)
  for (const item of behaviors.items.slice(0, 6)) {
    lines.push(
      `- ${BEHAVIOR_TYPE_LABELS_AR[item.type]} ${dateAr(item.date)}: ${item.description}`,
    )
  }

  const message = lines.join('\n').trim()
  return message.length > 1800 ? `${message.slice(0, 1770)}\n...` : message
}

function moneyAr(value?: number | null) {
  if (!value) return ''
  return `${Number(value).toLocaleString('ar-EG')} جنيه`
}

export function formatEnrollmentContractMessage(student: Student, contractUrl: string) {
  const lines: string[] = [
    ORG_NAME_AR,
    ORG_NAME_EN,
    '',
    'عقد التحاق واستمارة تسجيل طالب',
    `الطالب: ${student.name}`,
  ]

  if (student.gender === 'boy' || student.gender === 'girl') {
    lines.push(`النوع: ${GENDER_LABELS_AR[student.gender]}`)
  }
  lines.push(`تاريخ الميلاد: ${dateAr(student.dob)}`)
  if (student.branchName) lines.push(`الفرع: ${student.branchName}`)
  if (student.className) lines.push(`الفصل: ${student.className}`)
  lines.push(`ولي الأمر: ${student.guardianName} - ${student.guardianPhone}`)
  if (student.father?.name) lines.push(`الأب: ${student.father.name}`)
  if (student.mother?.name) lines.push(`الأم: ${student.mother.name}`)
  lines.push(`تاريخ التسجيل: ${dateAr(student.enrollmentDate)}`)

  if (student.nurseryShift) {
    lines.push(`مواعيد الحضانة: ${NURSERY_SHIFT_LABELS_AR[student.nurseryShift]}`)
  }
  if (student.feeCycle) {
    lines.push(`نوع الرسوم: ${FEE_CYCLE_LABELS_AR[student.feeCycle]}`)
  }
  const monthly = moneyAr(student.monthlyFee)
  const annual = moneyAr(student.annualFee)
  if (monthly) lines.push(`الاشتراك الشهري: ${monthly}`)
  if (annual) lines.push(`الاشتراك السنوي: ${annual}`)
  if (student.enrollmentPaymentMethod) {
    lines.push(`طريقة الدفع: ${ENROLLMENT_PAYMENT_LABELS_AR[student.enrollmentPaymentMethod]}`)
  }

  lines.push('')
  lines.push('الرسوم تُسدد من 1 إلى 3 كل شهر. الغياب لا يرحّل الرسوم.')
  lines.push(
    student.applicationConsentAt
      ? `موافقة ولي الأمر: مسجّلة بتاريخ ${dateAr(student.applicationConsentAt)}`
      : 'موافقة ولي الأمر: غير مسجّلة بعد.',
  )
  lines.push('')
  lines.push('رابط عقد الالتحاق (PDF):')
  lines.push(contractUrl)

  const message = lines.join('\n').trim()
  return message.length > 1800 ? `${message.slice(0, 1770)}\n...` : message
}
