/** Display helpers. Digits stay Western (0-9), as the school uses them in print. */

const LOCALE = 'ar-EG-u-nu-latn'

const moneyFormat = new Intl.NumberFormat(LOCALE, {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
})

/** Amounts are integers in piasters; shown in pounds. */
export function money(minor: number | null | undefined, currency = 'ج.م'): string {
  const value = Number(minor ?? 0) / 100
  return `${moneyFormat.format(value)} ${currency}`
}

/** Pounds typed by a person → piasters (integer). */
export function toMinor(pounds: string | number): number {
  const value =
    typeof pounds === 'number' ? pounds : Number(String(pounds).replace(/,/g, '').trim())
  return Math.round(value * 100)
}

const dateFormat = new Intl.DateTimeFormat(LOCALE, {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
})
const shortDate = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short' })
const dateTime = new Intl.DateTimeFormat(LOCALE, {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})
const monthFormat = new Intl.DateTimeFormat(LOCALE, { year: 'numeric', month: 'long' })

/** `YYYY-MM-DD` calendar dates are formatted without any time-zone shift. */
function calendar(value: string): Date {
  return new Date(`${value.slice(0, 10)}T12:00:00Z`)
}

export function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = calendar(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export const validMonth = (value: string): boolean => validDate(`${value}-01`)

export const formatDate = (value: string | null | undefined) =>
  value ? dateFormat.format(calendar(value)) : '—'
export const formatShortDate = (value: string) => shortDate.format(calendar(value))
export const formatMonth = (value: string) => {
  const date = value.length === 7 ? `${value}-01` : value
  return validDate(date) ? monthFormat.format(calendar(date)) : '—'
}
export const formatDateTime = (value: string | null | undefined) =>
  value ? dateTime.format(new Date(value)) : '—'

/** Today as `YYYY-MM-DD`, in the supplied zone or the browser's time zone. */
export function today(timeZone?: string): string {
  const now = new Date()
  if (timeZone) {
    const parts = new Intl.DateTimeFormat('en', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now)
    return ['year', 'month', 'day']
      .map((type) => parts.find((part) => part.type === type)!.value)
      .join('-')
  }
  const offset = now.getTimezoneOffset() * 60_000
  return new Date(now.getTime() - offset).toISOString().slice(0, 10)
}

export const thisMonth = () => `${today().slice(0, 7)}-01`

export function addDays(date: string, days: number): string {
  const value = calendar(date)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

export function age(dob: string): string {
  const birth = calendar(dob)
  const now = new Date()
  let months =
    (now.getFullYear() - birth.getUTCFullYear()) * 12 + now.getMonth() - birth.getUTCMonth()
  if (now.getDate() < birth.getUTCDate()) months -= 1
  const years = Math.floor(months / 12)
  const rest = months % 12
  if (years <= 0) return `${rest} شهر`
  return rest ? `${years} سنة و${rest} شهر` : `${years} سنة`
}

/** `+201001234567` → `01001234567` for Egyptian numbers. */
export function phone(value: string | null | undefined): string {
  if (!value) return '—'
  return value.startsWith('+20') ? `0${value.slice(3)}` : value
}

export const ROLE_LABELS: Record<string, string> = {
  super_admin: 'مدير النظام',
  branch_manager: 'مدير فرع',
  teacher: 'معلم/ة',
  accountant: 'محاسب/ة',
  parent: 'ولي أمر',
  custom_staff: 'موظف بدور مخصص',
}

export const STATUS_LABELS: Record<string, string> = {
  active: 'نشط',
  inactive: 'غير نشط',
  withdrawn: 'منسحب',
  draft: 'مسودة',
  finalized: 'معتمد',
  open: 'مستحق',
  overdue: 'متأخر',
  paid: 'مدفوع',
  pending: 'قيد الفحص',
  clean: 'جاهز',
  failed: 'مرفوض',
}

export const RELATION_LABELS: Record<string, string> = {
  father: 'الأب',
  mother: 'الأم',
  guardian: 'ولي الأمر',
  other: 'آخر',
}

export const ATTENDANCE_LABELS: Record<string, string> = {
  present: 'حاضر',
  absent: 'غائب',
  late: 'متأخر',
}

export const PERMISSION_LABELS: Record<string, string> = {
  'attendance.pickup': 'تسليم الطفل والتحقق من المستلم',
  'attendance.pickup.cards': 'إصدار وإلغاء كروت أولياء الأمور',
  'attendance.pickup.approve': 'مراجعة واعتماد تفويضات الاستلام',
  'attendance.approve': 'اعتماد الغياب وإرسال تنبيهاته',
  timetable: 'جدول الحصص',
  'timetable.read': 'عرض الجداول ضمن نطاق العمل',
  'timetable.write': 'إعداد الجداول وتعديل المسودات',
  'timetable.publish': 'اعتماد الجداول ونشرها',
  'timetable.cancel': 'إلغاء الحصص',
  dashboard: 'لوحة التحكم',
  users: 'المستخدمون',
  permissions: 'إعدادات الصلاحيات',
  branches: 'الفروع',
  classes: 'الفصول',
  services: 'الخدمات والمجموعات',
  supervision: 'الإشراف',
  'supervision.read': 'عرض تكليفات الإشراف الخاصة بالمستخدم',
  'services.read': 'عرض الخدمات والمجموعات ضمن التكليفات',
  students: 'الطلاب',
  learners: 'المتعلمون',
  'learners.read': 'عرض المتعلمين ضمن نطاق العمل',
  'learners.create': 'إضافة متعلم',
  'learners.write': 'تعديل هوية المتعلم ضمن نطاق العمل',
  attendance: 'الحضور',
  teachers: 'المعلمون',
  payroll: 'المرتبات',
  finance: 'المالية',
  'finance.collect': 'تحصيل دفعات',
  'finance.issue': 'إصدار فواتير',
  'finance.credit': 'تسجيل خصم أو إشعار دائن',
  'finance.reverse': 'عكس دفعة',
  'finance.expenses': 'تسجيل مصروفات ومرفقاتها',
  'finance.expenses.reverse': 'عكس مصروف',
  'finance.receipts': 'عرض وطباعة الإيصالات',
  'finance.export': 'تصدير التقارير المالية',
  reports: 'التقارير',
  lms: 'المنهج والدروس',
  meetings: 'الاجتماعات',
  transport: 'الحافلات',
  'classes.read': 'عرض الفصول',
  'classes.write': 'تعديل الفصول',
  'students.read': 'عرض بيانات الطالب الأساسية',
  'students.write': 'تعديل بيانات الطالب الأساسية',
  'students.evaluations.save': 'حفظ وتعديل مسودات التقييم',
  'students.guardians.read': 'عرض بيانات أولياء الأمور',
  'students.guardians.write': 'تعديل بيانات أولياء الأمور',
  'students.enrollment.read': 'عرض بيانات التسجيل والرسوم',
  'students.enrollment.write': 'تعديل بيانات التسجيل',
  'students.enrollment.fees': 'تحديد وتعديل رسوم التسجيل',
  'students.health.read': 'عرض الملف الصحي',
  'students.health.write': 'تعديل الملف الصحي',
  'students.identity.read': 'عرض وثائق وأرقام الهوية',
  'students.identity.write': 'تعديل بيانات الهوية',
  'students.pickup.read': 'عرض المصرح لهم بالاستلام',
  'students.pickup.write': 'تعديل المصرح لهم بالاستلام',
  'students.documents.read': 'عرض مستندات الطالب',
  'students.documents.write': 'رفع وربط مستندات الطالب',
  'students.export': 'تصدير بيانات الطلاب',
  'attendance.read': 'عرض الحضور',
  'attendance.write': 'تسجيل وتصحيح الحضور',
  'attendance.export': 'تصدير الحضور',
  'attendance.scan': 'تسجيل وصول الطلاب بالمسح دون بيانات الملف',
  'attendance.staff.scan': 'مسح حضور وانصراف الموظفين داخل الفروع',
  'teachers.read': 'عرض دليل المعلمين',
  'payroll.read': 'عرض المرتبات',
  'payroll.write': 'إعداد واعتماد وصرف المرتبات',
  'finance.read': 'عرض الفواتير والحسابات',
  'reports.read': 'عرض التقارير المسموح بها',
  'lms.read': 'عرض المنهج والدروس',
  'lms.write': 'تعديل المنهج والدروس',
  'meetings.read': 'عرض الاجتماعات',
  'meetings.write': 'تعديل الاجتماعات',
  'transport.read': 'عرض خطوط الحافلات',
  'transport.write': 'تعديل الخطوط والركاب',
  'transport.pickup': 'عرض المستلمين لأطفال الخطوط المكلّف بها',
  'files.read': 'فتح الملفات المسموح بها',
  'files.write': 'رفع الملفات المسموح بها',
  'roles.manage': 'إدارة الأدوار — مدير النظام فقط',
}

export const FEE_TYPE_LABELS: Record<string, string> = {
  tuition: 'رسوم دراسية',
  uniform: 'زي',
  books: 'كتب',
  transport: 'حافلة',
  canteen: 'كانتين',
  other: 'أخرى',
}

export const EXPENSE_LABELS: Record<string, string> = {
  supplies: 'مستلزمات',
  maintenance: 'صيانة',
  utilities: 'مرافق',
  rent: 'إيجار',
  transport: 'مواصلات',
  other: 'أخرى',
}

export const METHOD_LABELS: Record<string, string> = {
  cash: 'نقدي',
  card: 'بطاقة',
  transfer: 'تحويل',
  other: 'أخرى',
  wallet: 'محفظة إلكترونية',
}
