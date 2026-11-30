import {
  buildWorkbook,
  excelSerialToIsoDate,
  readFirstSheetRows,
  type SheetRow,
} from '../../lib/excel.js'
import mongoose from 'mongoose'
import { Student } from '../students/student.model.js'
import { ClassRoom } from '../classes/class.model.js'
import type { AuthUser } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import { ATTENDANCE_STATUSES } from './attendance.model.js'
import {
  getRoster,
  listAttendance,
  markOne,
  type AttendanceDto,
} from './attendance.service.js'

const STATUS_AR: Record<(typeof ATTENDANCE_STATUSES)[number], string> = {
  present: 'حاضر',
  absent: 'غائب',
  late: 'متأخر',
}

const STATUS_FROM: Record<string, (typeof ATTENDANCE_STATUSES)[number]> = {
  present: 'present',
  absent: 'absent',
  late: 'late',
  حاضر: 'present',
  حضور: 'present',
  غائب: 'absent',
  غياب: 'absent',
  متأخر: 'late',
  متاخر: 'late',
}

const EXPORT_HEADERS = {
  studentId: 'معرف الطالب',
  studentName: 'اسم الطالب',
  className: 'الفصل',
  date: 'التاريخ',
  status: 'الحالة',
  note: 'ملاحظة',
} as const

function isoDate(value: Date | string) {
  return String(value).slice(0, 10)
}

function pick(row: SheetRow, keys: string[]) {
  const entries = [...row.entries()].map(([key, value]) => [
    key.replace(/^\ufeff/, '').trim().toLowerCase(),
    value,
  ] as const)
  const map = new Map(entries)
  for (const key of keys) {
    if (map.has(key.toLowerCase())) {
      const value = map.get(key.toLowerCase())
      return value instanceof Date ? value : String(value ?? '').trim()
    }
  }
  return ''
}

function toDateString(value: unknown): string {
  if (!value && value !== 0) return ''
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10)
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return excelSerialToIsoDate(value)
  }
  const text = String(value).trim()
  const iso = text.match(/^(\d{4})[/.\\-](\d{1,2})[/.\\-](\d{1,2})/)
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`
  }
  const dmy = text.match(/^(\d{1,2})[/.\\-](\d{1,2})[/.\\-](\d{4})$/)
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`
  }
  return ''
}

function parseStatus(value: string) {
  const key = value.trim().toLowerCase()
  return STATUS_FROM[value.trim()] ?? STATUS_FROM[key] ?? null
}

function exportRow(row: {
  studentId: string
  studentName: string
  className: string
  date: string
  status: string
  note: string
}) {
  const status = parseStatus(row.status)
  return {
    [EXPORT_HEADERS.studentId]: row.studentId,
    [EXPORT_HEADERS.studentName]: row.studentName,
    [EXPORT_HEADERS.className]: row.className,
    [EXPORT_HEADERS.date]: row.date,
    [EXPORT_HEADERS.status]: status ? STATUS_AR[status] : row.status,
    [EXPORT_HEADERS.note]: row.note,
  }
}

function workbookFromRows(rows: ReturnType<typeof exportRow>[]) {
  const dataRows = rows.length
    ? rows
    : [
        exportRow({
          studentId: '',
          studentName: '',
          className: '',
          date: '',
          status: '',
          note: '',
        }),
      ]
  return buildWorkbook([
    { name: 'الحضور', rows: dataRows, widths: [28, 22, 16, 14, 12, 28] },
    {
      name: 'تعليمات',
      rows: [
        ['قالب استيراد الحضور والغياب — Future Kid Academy'],
        [''],
        ['1) املأ عمود الحالة فقط. لا تغيّر معرف الطالب.'],
        ['2) القيم المسموحة في عمود الحالة:'],
        ['حاضر'],
        ['غائب'],
        ['متأخر'],
        ['3) التاريخ بصيغة YYYY-MM-DD مثل 2026-08-22'],
        ['4) الصفوف التي تُترك حالتها فارغة لن تُستورد.'],
        ['5) بعد الحفظ ارفع الملف من زر استيراد Excel.'],
        [''],
        ['مثال:'],
        ['معرف الطالب', 'اسم الطالب', 'الفصل', 'التاريخ', 'الحالة', 'ملاحظة'],
        ['يُترك كما هو', 'أحمد', 'KG1', '2026-08-22', 'حاضر', ''],
        ['يُترك كما هو', 'سارة', 'KG1', '2026-08-22', 'غائب', 'مرض'],
      ],
      widths: [28, 18, 12, 14, 12, 18],
    },
  ])
}

function daysInMonth(month: string) {
  const range = monthRange(month)
  if (!range) return []
  const days: string[] = []
  let current = new Date(`${range.from}T00:00:00.000Z`)
  const end = new Date(`${range.to}T00:00:00.000Z`)
  while (current.getTime() <= end.getTime()) {
    days.push(current.toISOString().slice(0, 10))
    current = new Date(current.getTime() + 24 * 60 * 60 * 1000)
  }
  return days
}

export async function exportAttendanceTemplate(
  actor: AuthUser,
  query: {
    classId?: string | null
    date?: string | null
    month?: string | null
  },
) {
  if (!query.classId) {
    throw new HttpError(400, 'اختر فصلاً لتحميل قالب الاستيراد')
  }

  const monthDates = query.month ? monthRange(query.month) : null
  const rosterDate = query.date || monthDates?.from
  if (!rosterDate) {
    throw new HttpError(400, 'حدد تاريخاً أو شهراً للقالب')
  }

  const roster = await getRoster(actor, query.classId, new Date(rosterDate))
  const classroom = await ClassRoom.findById(query.classId).select('name')
  const days = query.month ? daysInMonth(query.month) : [isoDate(roster.date)]
  const className = classroom?.name ?? ''

  const rows = roster.roster.flatMap((item) =>
    days.map((day) =>
      exportRow({
        studentId: item.studentId,
        studentName: item.studentName,
        className,
        date: day,
        status: '',
        note: '',
      }),
    ),
  )
  if (rows.length === 0) {
    throw new HttpError(400, 'لا يوجد طلاب نشطون في هذا الفصل لإنشاء القالب')
  }

  return workbookFromRows(rows)
}

function monthRange(month: string) {
  const [yearStr, monthStr] = month.split('-')
  const year = Number(yearStr)
  const monthNum = Number(monthStr)
  if (!year || !monthNum) return null
  const from = `${year}-${String(monthNum).padStart(2, '0')}-01`
  const last = new Date(Date.UTC(year, monthNum, 0)).getUTCDate()
  const to = `${year}-${String(monthNum).padStart(2, '0')}-${String(last).padStart(2, '0')}`
  return { from, to }
}

export async function exportAttendanceExcel(
  actor: AuthUser,
  query: {
    classId?: string | null
    branchId?: string | null
    date?: string | null
    dateFrom?: string | null
    dateTo?: string | null
    month?: string | null
  },
) {
  const monthDates = query.month ? monthRange(query.month) : null
  const dateFrom = query.dateFrom || monthDates?.from || query.date || null
  const dateTo = query.dateTo || monthDates?.to || query.date || null
  const singleDay = Boolean(query.classId && (query.date || (dateFrom && dateFrom === dateTo)))

  if (singleDay && query.classId) {
    const date = query.date || dateFrom || ''
    const roster = await getRoster(actor, query.classId, new Date(date))
    const classroom = await ClassRoom.findById(query.classId).select('name')
    const rows = roster.roster.map((item) =>
      exportRow({
        studentId: item.studentId,
        studentName: item.studentName,
        className: classroom?.name ?? '',
        date: isoDate(roster.date),
        status: item.attendance?.status ?? '',
        note: item.attendance?.note ?? '',
      }),
    )
    return workbookFromRows(rows)
  }

  const records = await listAttendance(actor, {
    branchId: query.branchId ?? null,
    classId: query.classId ?? null,
    personType: 'student',
    dateFrom,
    dateTo,
    limit: 5000,
  })

  const rows = records.map((item: AttendanceDto) =>
    exportRow({
      studentId: item.studentId ?? '',
      studentName: item.personName ?? '',
      className: item.className ?? '',
      date: isoDate(item.date),
      status: item.status,
      note: item.note,
    }),
  )
  return workbookFromRows(rows)
}

function normalizeName(value: string) {
  return value.replace(/\s+/g, ' ').trim()
}

export async function importAttendanceExcel(
  actor: AuthUser,
  buffer: Buffer,
  options: { classId?: string | null } = {},
) {
  const rawRows = await readFirstSheetRows(buffer, ['تعليمات'])
  if (rawRows.length === 0) {
    throw new HttpError(400, 'لا توجد صفوف في الملف')
  }

  const classId = options.classId || null
  const studentFilter: Record<string, unknown> = { status: 'active' }
  if (classId) {
    if (!mongoose.Types.ObjectId.isValid(classId)) {
      throw new HttpError(400, 'Invalid classId')
    }
    studentFilter.classId = classId
  } else if (actor.branchId) {
    studentFilter.branchId = actor.branchId
  }
  const loadedStudents = await Student.find(studentFilter).select('name classId')
  const classStudents = loadedStudents.map((student) => ({
    id: student._id.toString(),
    name: normalizeName(student.name),
    classId: student.classId?.toString() ?? null,
  }))

  let imported = 0
  let skipped = 0
  const errors: string[] = []

  for (let index = 0; index < rawRows.length; index += 1) {
    const row = rawRows[index]
    const line = index + 2
    const studentIdRaw = String(
      pick(row, ['معرف الطالب', 'studentid', 'student_id', 'id']),
    )
    const studentName = normalizeName(
      String(pick(row, ['اسم الطالب', 'studentname', 'name', 'الطالب'])),
    )
    const dateValue = pick(row, ['التاريخ', 'date', 'اليوم'])
    const date = toDateString(dateValue)
    const statusValue = String(pick(row, ['الحالة', 'status', 'الحضور']))
    const note = String(pick(row, ['ملاحظة', 'ملاحظات', 'note', 'notes']))
    const status = parseStatus(statusValue)

    if (!studentIdRaw && !studentName && !date && !statusValue) {
      skipped += 1
      continue
    }
    if (!statusValue) {
      skipped += 1
      continue
    }
    if (!status) {
      errors.push(`صف ${line}: الحالة غير صالحة (${statusValue})`)
      continue
    }
    if (!date) {
      errors.push(`صف ${line}: التاريخ غير صالح`)
      continue
    }

    let studentId = mongoose.Types.ObjectId.isValid(studentIdRaw)
      ? studentIdRaw
      : ''

    if (!studentId && studentName) {
      const matches = classStudents.filter((student) => student.name === studentName)
      if (matches.length === 1) {
        studentId = matches[0].id
      } else if (matches.length > 1) {
        errors.push(`صف ${line}: أكثر من طالب بنفس الاسم (${studentName})`)
        continue
      } else if (!classId && actor.role === 'super_admin') {
        errors.push(`صف ${line}: اختر فصلاً للمطابقة بالاسم أو أبقِ معرف الطالب`)
        continue
      } else {
        errors.push(`صف ${line}: الطالب غير موجود (${studentName})`)
        continue
      }
    }

    if (!studentId) {
      errors.push(`صف ${line}: تعذر التعرف على الطالب`)
      continue
    }

    try {
      await markOne(actor, {
        personType: 'student',
        studentId,
        date: new Date(date),
        status,
        note,
        classId: classId || undefined,
      })
      imported += 1
    } catch (err) {
      const message = err instanceof Error ? err.message : 'تعذر الحفظ'
      errors.push(`صف ${line}: ${message}`)
    }
  }

  if (imported === 0) {
    throw new HttpError(400, errors[0] ?? 'لا توجد صفوف صالحة للاستيراد')
  }

  return {
    imported,
    skipped,
    errors: errors.slice(0, 20),
  }
}
