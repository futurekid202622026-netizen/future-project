import { PassThrough } from 'node:stream'
import PDFDocument from 'pdfkit'
import sharp from 'sharp'
import { registerArabicFonts, textAr } from './arabic'

const PAGE_W = 595.28
const MARGIN = 42
const CONTENT_W = PAGE_W - MARGIN * 2

const SHIFT_LABELS: Record<string, string> = {
  morning: 'الفترة الصباحية (7:30 صباحاً : 1:00 ظهراً)',
  evening: 'الفترة المسائية (1:00 ظهراً : 4:00 عصراً)',
  both: 'الفترتان (صباحية ومسائية)',
}

const INSTRUCTIONS = [
  'تسدد الرسوم من تاريخ 1 إلى 3 من كل شهر.',
  'في حالة الالتحاق منتصف الشهر تحتسب الرسوم شهراً كاملاً.',
  'الإجازات الرسمية لا تخصم من الرسوم.',
  'الحضانة غير مسؤولة عن أيام الغياب.',
  'لا ترحّل الرسوم للشهر التالي بسبب الغياب.',
  'يجب الالتزام بمواعيد الحضانة المحددة على فترتين: الصباحية (7:30 صباحاً : 1:00 ظهراً) والمسائية (1:00 ظهراً : 4:00 عصراً).',
]

const RELATION_LABELS: Record<string, string> = {
  father: 'الأب',
  mother: 'الأم',
  guardian: 'ولي الأمر',
  other: 'شخص آخر',
}

export type ApplicationData = {
  organizationName: string
  student: {
    name: string
    dob: string
    gender: string | null
    address: string
    enrollmentDate: string
    branchName: string | null
    className: string | null
  }
  guardians: {
    name: string
    phone: string
    relation: string
    job: string
    qualification: string
    hasNationalId: boolean
  }[]
  pickups: { name: string; relation: string }[]
  health: { diseases: string; allergies: string; notes: string } | null
  enrollment: {
    consentAt: Date | string | null
    feeCycle: string | null
    shift: string | null
    monthlyFeeMinor: number
    annualFeeMinor: number
    currency: string
    deliveryMethod: string | null
    birthCertificateReceived: boolean
    receivedUniform: boolean
    receivedBooks: boolean
    enrollmentPaymentMethod: string | null
    paymentReceiptFileId: string | null
  } | null
  /** JPEG, PNG or WebP bytes of the child's photo, if there is a released one. */
  photo: Buffer | null
}

const dash = (value?: string | null) => (value?.trim() ? value.trim() : '—')
const money = (minor: number, currency: string) =>
  minor > 0
    ? `${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ${currency}`
    : '—'

/** The enrollment contract and registration form, as a PDF the family can print and sign. */
export async function renderApplicationPdf(data: ApplicationData): Promise<Buffer> {
  // PDFKit draws JPEG and PNG; convert anything else (WebP) first.
  let photo: Buffer | null = null
  if (data.photo) {
    try {
      photo = await sharp(data.photo).png().toBuffer()
    } catch {
      photo = null
    }
  }

  const doc = new PDFDocument({ size: 'A4', margin: MARGIN, bufferPages: true })
  const sink = new PassThrough()
  const chunks: Buffer[] = []
  sink.on('data', (chunk: Buffer) => chunks.push(chunk))
  const finished = new Promise<Buffer>((resolve, reject) => {
    sink.on('end', () => resolve(Buffer.concat(chunks)))
    sink.on('error', reject)
  })
  doc.pipe(sink)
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
    textAr(doc, title, MARGIN + 10, y + 6, { width: CONTENT_W - 20, align: 'right' })
    doc.fillColor('#111111')
    y += 34
  }
  const row = (label: string, value?: string | null) => {
    ensure(20)
    doc.font(bodyFont).fontSize(10).fillColor('#111111')
    const lines = textAr(doc, `${label}:  ${dash(value)}`, MARGIN, y, {
      width: CONTENT_W,
      align: 'right',
    })
    y += 18 * Math.max(1, lines)
  }
  const pair = (leftLabel: string, leftValue: string, rightLabel: string, rightValue: string) => {
    ensure(20)
    const col = (CONTENT_W - 12) / 2
    doc.font(bodyFont).fontSize(10)
    textAr(doc, `${rightLabel}:  ${dash(rightValue)}`, MARGIN + col + 12, y, {
      width: col,
      align: 'right',
    })
    textAr(doc, `${leftLabel}:  ${dash(leftValue)}`, MARGIN, y, { width: col, align: 'right' })
    y += 18
  }

  doc.save()
  doc.lineWidth(2).strokeColor('#1e4d6b')
  doc.roundedRect(24, 24, PAGE_W - 48, 793, 8).stroke()
  doc.lineWidth(0.6).strokeColor('#c9a227')
  doc.roundedRect(30, 30, PAGE_W - 60, 781, 6).stroke()
  doc.restore()

  doc.font(headFont).fontSize(18).fillColor('#1e4d6b')
  textAr(doc, data.organizationName, MARGIN, y, { width: CONTENT_W - 100, align: 'right' })
  y += 30
  doc.font(headFont).fontSize(14).fillColor('#b45309')
  textAr(doc, 'عقد التحاق واستمارة تسجيل طالب', MARGIN, y, {
    width: CONTENT_W - 100,
    align: 'right',
  })

  if (photo) {
    try {
      doc.image(photo, MARGIN, 42, { fit: [72, 86] })
      doc.rect(MARGIN, 42, 72, 86).strokeColor('#1e4d6b').stroke()
    } catch {
      // a damaged picture is skipped; the contract is still valid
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
    `${data.student.branchName ?? '—'}  ·  ${data.student.className ?? 'بدون فصل'}  ·  ${data.student.enrollmentDate}`,
    MARGIN,
    y,
    { width: CONTENT_W, align: 'right' },
  )
  y += 28

  heading('بيانات الطفل')
  row('اسم الطفل', data.student.name)
  pair(
    'النوع',
    data.student.gender === 'boy' ? 'ولد' : data.student.gender === 'girl' ? 'بنت' : '—',
    'تاريخ الميلاد',
    data.student.dob,
  )
  row('العنوان', data.student.address)

  for (const guardian of data.guardians) {
    heading(`بيانات ${RELATION_LABELS[guardian.relation] ?? 'ولي الأمر'}`)
    row('الاسم', guardian.name)
    pair('الوظيفة', guardian.job, 'المؤهل', guardian.qualification)
    row('رقم الهاتف', guardian.phone)
    row('بطاقة الرقم القومي', guardian.hasNationalId ? 'مسجلة بالنظام' : 'غير مسجلة')
  }

  heading('توصيل الطفل واستلامه')
  const enrollment = data.enrollment
  row(
    'توصيل الطفل',
    enrollment?.deliveryMethod === 'nursery'
      ? 'الحضانة'
      : enrollment?.deliveryMethod === 'guardian'
        ? 'بمعرفة ولي الأمر'
        : '—',
  )
  row(
    'الأشخاص المسموح لهم بالاستلام',
    data.pickups.map((p) => (p.relation ? `${p.name} (${p.relation})` : p.name)).join('، '),
  )

  heading('الرسوم والمستندات')
  row('مواعيد الحضانة', enrollment?.shift ? (SHIFT_LABELS[enrollment.shift] ?? '—') : '—')
  const currency = enrollment?.currency ?? 'EGP'
  pair(
    'الاشتراك السنوي',
    money(enrollment?.annualFeeMinor ?? 0, currency),
    'الاشتراك الشهري',
    money(enrollment?.monthlyFeeMinor ?? 0, currency),
  )
  pair(
    'أخذ الكتب',
    enrollment?.receivedBooks ? 'نعم' : 'لا',
    'نوع الرسوم',
    enrollment?.feeCycle === 'monthly' ? 'شهري' : enrollment?.feeCycle === 'annual' ? 'سنوي' : '—',
  )
  pair(
    'شهادة الميلاد',
    enrollment?.birthCertificateReceived ? 'تم التسليم' : 'لم تُسلَّم',
    'أخذ الزي',
    enrollment?.receivedUniform ? 'نعم' : 'لا',
  )
  pair(
    'إيصال الدفع',
    enrollment?.paymentReceiptFileId ? 'مرفق' : 'غير مرفق',
    'طريقة الدفع',
    enrollment?.enrollmentPaymentMethod === 'cash'
      ? 'نقدي'
      : enrollment?.enrollmentPaymentMethod === 'wallet'
        ? 'محفظة إلكترونية'
        : '—',
  )

  heading('ملاحظات طبية')
  row('هل يعاني من أي مرض؟', data.health?.diseases)
  row('هل لديه حساسية؟', data.health?.allergies)
  row('ملاحظات أخرى', data.health?.notes)

  heading('تعليمات هامة')
  for (const item of INSTRUCTIONS) {
    ensure(18)
    doc.font(bodyFont).fontSize(10)
    const lines = textAr(doc, `•  ${item}`, MARGIN, y, { width: CONTENT_W, align: 'right' })
    y += 16 * Math.max(1, lines)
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
  textAr(doc, `التاريخ: ${data.student.enrollmentDate}`, MARGIN, y, {
    width: CONTENT_W,
    align: 'right',
  })
  if (enrollment?.consentAt) {
    y += 18
    textAr(doc, 'تم تسجيل موافقة ولي الأمر إلكترونياً على النظام.', MARGIN, y, {
      width: CONTENT_W,
      align: 'right',
    })
  }

  doc.end()
  return finished
}
