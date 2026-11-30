import fs from 'node:fs'
import path from 'node:path'
import { PDFDocument } from '../../lib/vendor.js'
import type { StudentDto } from './student.service.js'
import { getUploadsDir } from '../uploads/upload.routes.js'
import { registerArabicFonts, textAr } from '../../lib/pdfArabic.js'
import { ORG_NAME_AR, ORG_NAME_EN, NURSERY_SHIFT_LABELS_AR } from '../../lib/brand.js'

const PAGE_W = 595.28
const MARGIN = 42
const CONTENT_W = PAGE_W - MARGIN * 2

const INSTRUCTIONS = [
  'تسدد الرسوم من تاريخ 1 إلى 3 من كل شهر.',
  'في حالة الالتحاق منتصف الشهر تحتسب الرسوم شهراً كاملاً.',
  'الإجازات الرسمية لا تخصم من الرسوم.',
  'الحضانة غير مسؤولة عن أيام الغياب.',
  'لا ترحّل الرسوم للشهر التالي بسبب الغياب.',
  'يجب الالتزام بمواعيد الحضانة المحددة على فترتين: الصباحية (7:30 صباحاً : 1:00 ظهراً) والمسائية (1:00 ظهراً : 4:00 عصراً).',
]

function dash(value?: string | null) {
  const text = value?.trim()
  return text ? text : '—'
}

function dateAr(iso?: string | null) {
  if (!iso) return '—'
  return iso.slice(0, 10)
}

function localImage(url?: string | null) {
  if (!url) return null
  if (!url.startsWith('/uploads/')) return null
  const full = path.join(getUploadsDir(), path.basename(url))
  return fs.existsSync(full) ? full : null
}

export function writeApplicationPdf(
  student: StudentDto,
  stream: NodeJS.WritableStream,
) {
  const doc = new PDFDocument({ size: 'A4', margin: MARGIN, bufferPages: true })
  doc.pipe(stream)
  const { bodyFont, headFont } = registerArabicFonts(doc)

  let y = 36

  const ensure = (need: number) => {
    if (y + need < 800) return
    doc.addPage()
    y = MARGIN
  }

  const heading = (title: string) => {
    ensure(36)
    doc.save()
    doc.roundedRect(MARGIN, y, CONTENT_W, 24, 4).fill('#1e4d6b')
    doc.restore()
    doc.fillColor('#ffffff').font(headFont).fontSize(12)
    textAr(doc, title, MARGIN + 10, y + 6, {
      width: CONTENT_W - 20,
      align: 'right',
    })
    doc.fillColor('#111111')
    y += 34
  }

  const row = (label: string, value?: string | null) => {
    ensure(20)
    doc.font(bodyFont).fontSize(10).fillColor('#111111')
    textAr(doc, `${label}:  ${dash(value)}`, MARGIN, y, {
      width: CONTENT_W,
      align: 'right',
    })
    y += 18
  }

  const pair = (
    leftLabel: string,
    leftValue: string,
    rightLabel: string,
    rightValue: string,
  ) => {
    ensure(20)
    const col = (CONTENT_W - 12) / 2
    doc.font(bodyFont).fontSize(10)
    textAr(doc, `${rightLabel}:  ${dash(rightValue)}`, MARGIN + col + 12, y, {
      width: col,
      align: 'right',
    })
    textAr(doc, `${leftLabel}:  ${dash(leftValue)}`, MARGIN, y, {
      width: col,
      align: 'right',
    })
    y += 18
  }

  doc.save()
  doc.lineWidth(2).strokeColor('#1e4d6b')
  doc.roundedRect(24, 24, PAGE_W - 48, 793, 8).stroke()
  doc.lineWidth(0.6).strokeColor('#c9a227')
  doc.roundedRect(30, 30, PAGE_W - 60, 781, 6).stroke()
  doc.restore()

  doc.font(headFont).fontSize(18).fillColor('#1e4d6b')
  textAr(doc, ORG_NAME_AR, MARGIN, y, {
    width: CONTENT_W - 100,
    align: 'right',
  })
  y += 20
  doc.font(bodyFont).fontSize(9).fillColor('#64748b')
  textAr(doc, ORG_NAME_EN, MARGIN, y, {
    width: CONTENT_W - 100,
    align: 'right',
  })
  y += 26
  doc.font(headFont).fontSize(14).fillColor('#b45309')
  textAr(doc, 'عقد التحاق واستمارة تسجيل طالب', MARGIN, y, {
    width: CONTENT_W - 100,
    align: 'right',
  })

  const photo = localImage(student.photoUrl)
  if (photo) {
    try {
      doc.image(photo, MARGIN, 42, { fit: [72, 86] })
      doc.rect(MARGIN, 42, 72, 86).strokeColor('#1e4d6b').stroke()
    } catch {
      // skip broken image
    }
  } else {
    doc.save()
    doc.rect(MARGIN, 42, 72, 86).strokeColor('#94a3b8').stroke()
    doc.font(bodyFont).fontSize(8).fillColor('#64748b')
    textAr(doc, 'صورة الطفل', MARGIN, 78, { width: 72, align: 'center' })
    doc.restore()
  }

  y = 118
  doc.font(bodyFont).fontSize(9).fillColor('#475569')
  textAr(
    doc,
    `${student.branchName ?? '—'}  ·  ${student.className ?? 'بدون فصل'}  ·  ${dateAr(student.enrollmentDate)}`,
    MARGIN,
    y,
    { width: CONTENT_W, align: 'right' },
  )
  y += 28

  heading('بيانات الطفل')
  row('اسم الطفل', student.name)
  pair(
    'النوع',
    student.gender === 'boy' ? 'ولد' : student.gender === 'girl' ? 'بنت' : '—',
    'تاريخ الميلاد',
    dateAr(student.dob),
  )
  row('العنوان', student.address)

  heading('بيانات الأب')
  row('الاسم', student.father?.name)
  pair('الوظيفة', student.father?.job ?? '', 'المؤهل', student.father?.qualification ?? '')
  row('رقم الهاتف', student.father?.phone)
  pair(
    'بطاقة الأب (ظهر)',
    student.father?.idBackUrl ? 'مرفقة' : 'غير مرفقة',
    'بطاقة الأب (وجه)',
    student.father?.idFrontUrl ? 'مرفقة' : 'غير مرفقة',
  )

  heading('بيانات الأم')
  row('الاسم', student.mother?.name)
  pair('الوظيفة', student.mother?.job ?? '', 'المؤهل', student.mother?.qualification ?? '')
  row('رقم الهاتف', student.mother?.phone)
  pair(
    'بطاقة الأم (ظهر)',
    student.mother?.idBackUrl ? 'مرفقة' : 'غير مرفقة',
    'بطاقة الأم (وجه)',
    student.mother?.idFrontUrl ? 'مرفقة' : 'غير مرفقة',
  )

  heading('توصيل الطفل واستلامه')
  row(
    'توصيل الطفل',
    student.pickup?.method === 'nursery'
      ? 'الحضانة'
      : student.pickup?.method === 'guardian'
        ? 'بمعرفة ولي الأمر'
        : '—',
  )
  row('الأشخاص المسموح لهم بالاستلام', student.pickup?.authorizedName)
  row('صلة القرابة', student.pickup?.authorizedRelation)

  heading('الرسوم والمستندات')
  row(
    'مواعيد الحضانة',
    student.nurseryShift && student.nurseryShift in NURSERY_SHIFT_LABELS_AR
      ? NURSERY_SHIFT_LABELS_AR[student.nurseryShift]
      : '—',
  )
  pair(
    'الاشتراك السنوي',
    student.annualFee ? String(student.annualFee) : '—',
    'الاشتراك الشهري',
    student.monthlyFee ? String(student.monthlyFee) : '—',
  )
  pair(
    'أخذ الكتب',
    student.receivedBooks ? 'نعم' : 'لا',
    'نوع الرسوم',
    student.feeCycle === 'monthly'
      ? 'شهري'
      : student.feeCycle === 'annual'
        ? 'سنوي'
        : '—',
  )
  pair(
    'شهادة الميلاد',
    student.birthCertificateReceived ? 'تم التسليم' : 'لم تُسلَّم',
    'أخذ الزي',
    student.receivedUniform ? 'نعم' : 'لا',
  )
  pair(
    'إيصال الدفع',
    student.paymentReceiptUrl ? 'مرفق' : 'غير مرفق',
    'طريقة الدفع',
    student.enrollmentPaymentMethod === 'cash'
      ? 'نقدي'
      : student.enrollmentPaymentMethod === 'wallet'
        ? 'كاش'
        : '—',
  )

  heading('ملاحظات طبية')
  row('هل يعاني من أي مرض؟', student.health?.diseases)
  row('هل لديه حساسية؟', student.health?.allergies)
  row('ملاحظات أخرى', student.health?.otherNotes)

  heading('تعليمات هامة')
  for (const item of INSTRUCTIONS) {
    ensure(18)
    doc.font(bodyFont).fontSize(10)
    textAr(doc, `•  ${item}`, MARGIN, y, { width: CONTENT_W, align: 'right' })
    y += 16
  }

  y += 10
  ensure(90)
  doc.save()
  doc.roundedRect(MARGIN, y, CONTENT_W, 70, 4).fill('#fef9c3')
  doc.restore()
  doc.font(bodyFont).fontSize(10).fillColor('#111111')
  textAr(
    doc,
    'أقر أنا ولي الأمر بأنني قرأت التعليمات أعلاه وأوافق عليها، وأتعهد بالالتزام بها وسداد الرسوم في مواعيدها المحددة.',
    MARGIN + 10,
    y + 10,
    { width: CONTENT_W - 20, align: 'right' },
  )
  y += 86

  ensure(70)
  doc.font(headFont).fontSize(11)
  textAr(doc, 'توقيع ولي الأمر: ____________________', MARGIN, y, {
    width: CONTENT_W,
    align: 'right',
  })
  y += 22
  doc.font(bodyFont).fontSize(10)
  textAr(doc, `التاريخ: ${dateAr(student.enrollmentDate)}`, MARGIN, y, {
    width: CONTENT_W,
    align: 'right',
  })
  if (student.applicationConsentAt) {
    y += 18
    textAr(doc, 'تم تسجيل موافقة ولي الأمر إلكترونياً على النظام.', MARGIN, y, {
      width: CONTENT_W,
      align: 'right',
    })
  }

  doc.end()
}
