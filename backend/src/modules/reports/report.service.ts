import mongoose from 'mongoose'
import { Student } from '../students/student.model.js'
import { ClassRoom } from '../classes/class.model.js'
import { Branch } from '../branches/branch.model.js'
import { Attendance } from '../attendance/attendance.model.js'
import { Payment } from '../payments/payment.model.js'
import { Expense } from '../expenses/expense.model.js'
import { Payroll } from '../payroll/payroll.model.js'
import type { AuthUser } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import { hasPermission } from '../users/permissions.js'
import { getStudentReport } from '../students/student.report.js'
import { financeSummary } from '../payments/payment.service.js'

export type ReportFilters = {
  branchId?: string | null
  classId?: string | null
  studentId?: string | null
  personType?: 'student' | 'teacher' | null
  status?: string | null
  dateFrom?: string | null
  dateTo?: string | null
}

function scopeBranch(actor: AuthUser, requested?: string | null) {
  if (actor.role === 'super_admin') return requested ?? null
  if (!actor.branchId) throw new HttpError(403, 'No branch assigned')
  if (requested && requested !== actor.branchId) throw new HttpError(403, 'Insufficient permissions')
  return actor.branchId
}
function range(filters: ReportFilters, dateField: string) {
  if (!filters.dateFrom && !filters.dateTo) return {}
  return {
    [dateField]: {
      ...(filters.dateFrom ? { $gte: new Date(filters.dateFrom) } : {}),
      ...(filters.dateTo ? { $lte: new Date(`${filters.dateTo}T23:59:59.999Z`) } : {}),
    },
  }
}
async function teacherClassIds(teacherId: string) {
  return (await ClassRoom.find({ teacherIds: teacherId, status: 'active' }).select('_id')).map((item) => item._id.toString())
}
function attendanceSummary(statuses: string[]) {
  const present = statuses.filter((status) => status === 'present').length
  const absent = statuses.filter((status) => status === 'absent').length
  const late = statuses.filter((status) => status === 'late').length
  const total = statuses.length
  return { present, absent, late, total, rate: total ? Math.round(((present + late) / total) * 1000) / 10 : 0 }
}

export async function studentReport(actor: AuthUser, filters: ReportFilters) {
  const branchId = scopeBranch(actor, filters.branchId)
  const filter: Record<string, unknown> = { ...range(filters, 'enrollmentDate') }
  if (branchId) filter.branchId = branchId
  if (filters.classId) filter.classId = filters.classId
  if (filters.status) filter.status = filters.status
  if (actor.role === 'teacher') {
    // Teachers only ever see their own active classes; a classId outside that
    // set is rejected instead of being used as-is (M1).
    const classIds = await teacherClassIds(actor.id)
    if (filters.classId && !classIds.includes(filters.classId)) {
      throw new HttpError(403, 'Insufficient permissions')
    }
    filter.classId = filters.classId ? filters.classId : { $in: classIds }
  }
  const students = await Student.find(filter).sort({ name: 1 }).lean()
  const branchNames = new Map((await Branch.find({ _id: { $in: students.map((s) => s.branchId) } }).select('name')).map((b) => [b._id.toString(), b.name]))
  const classNames = new Map((await ClassRoom.find({ _id: { $in: students.flatMap((s) => s.classId ? [s.classId] : []) } }).select('name')).map((c) => [c._id.toString(), c.name]))
  const rows = students.map((student) => ({
    id: student._id.toString(),
    name: student.name,
    dob: student.dob.toISOString().slice(0, 10),
    branch: branchNames.get(student.branchId.toString()) ?? '',
    className: student.classId ? classNames.get(student.classId.toString()) ?? '' : '',
    guardian: student.guardianName,
    phone: student.guardianPhone,
    status: student.status,
    enrollmentDate: student.enrollmentDate.toISOString().slice(0, 10),
  }))
  return {
    generatedAt: new Date().toISOString(),
    totals: {
      active: rows.filter((r) => r.status === 'active').length,
      inactive: rows.filter((r) => r.status === 'inactive').length,
      withdrawn: rows.filter((r) => r.status === 'withdrawn').length,
      total: rows.length,
    },
    rows,
  }
}

export async function attendanceReport(actor: AuthUser, filters: ReportFilters) {
  const branchId = scopeBranch(actor, filters.branchId)
  const filter: Record<string, unknown> = { ...range(filters, 'date') }
  if (branchId) filter.branchId = branchId
  if (filters.classId) filter.classId = filters.classId
  if (filters.personType) filter.personType = filters.personType
  if (actor.role === 'teacher') {
    const classIds = await teacherClassIds(actor.id)
    if (filters.classId && !classIds.includes(filters.classId)) {
      throw new HttpError(403, 'Insufficient permissions')
    }
    filter.$or = [{ classId: { $in: classIds } }, { personType: 'teacher', teacherId: actor.id }]
  }
  const entries = await Attendance.find(filter).sort({ date: -1 }).lean()
  const students = new Map((await Student.find({ _id: { $in: entries.flatMap((entry) => entry.studentId ? [entry.studentId] : []) } }).select('name')).map((s) => [s._id.toString(), s.name]))
  const classes = new Map((await ClassRoom.find({ _id: { $in: entries.flatMap((entry) => entry.classId ? [entry.classId] : []) } }).select('name')).map((c) => [c._id.toString(), c.name]))
  const rows = entries.map((entry) => ({
    date: entry.date.toISOString().slice(0, 10),
    personType: entry.personType,
    person: entry.studentId ? students.get(entry.studentId.toString()) ?? '' : 'Teacher',
    className: entry.classId ? classes.get(entry.classId.toString()) ?? '' : '',
    status: entry.status,
    note: entry.note,
  }))
  return { generatedAt: new Date().toISOString(), summary: attendanceSummary(entries.map((entry) => entry.status)), rows }
}

export async function financialReport(actor: AuthUser, filters: ReportFilters) {
  if (!hasPermission(actor, 'finance') && !hasPermission(actor, 'reports')) {
    throw new HttpError(403, 'Insufficient permissions')
  }
  const branchId = scopeBranch(actor, filters.branchId)
  const [summary, payments, expenses, payroll] = await Promise.all([
    financeSummary(actor, filters),
    Payment.find({ ...(branchId ? { branchId } : {}), ...range(filters, 'dueDate') }).sort({ dueDate: -1 }).lean(),
    Expense.find({ ...(branchId ? { branchId } : {}), ...range(filters, 'date') }).sort({ date: -1 }).lean(),
    Payroll.find({ ...(branchId ? { branchId } : {}), ...range(filters, 'paidAt') }).sort({ month: -1 }).lean(),
  ])
  const byFeeType = Object.entries(payments.reduce<Record<string, number>>((all, payment) => {
    if (payment.status === 'paid') all[payment.feeType] = (all[payment.feeType] ?? 0) + payment.amount
    return all
  }, {})).map(([name, amount]) => ({ name, amount }))
  const byExpenseCategory = Object.entries(expenses.reduce<Record<string, number>>((all, expense) => {
    all[expense.category] = (all[expense.category] ?? 0) + expense.amount
    return all
  }, {})).map(([name, amount]) => ({ name, amount }))
  return {
    generatedAt: new Date().toISOString(),
    summary,
    breakdowns: { byFeeType, byExpenseCategory },
    payments: payments.map((item) => ({ feeType: item.feeType, amount: item.amount, status: item.status, dueDate: item.dueDate.toISOString().slice(0, 10), paidDate: item.paidDate?.toISOString().slice(0, 10) ?? '' })),
    expenses: expenses.map((item) => ({ category: item.category, amount: item.amount, date: item.date.toISOString().slice(0, 10), description: item.description })),
    payroll: payroll.map((item) => ({ month: item.month, amount: item.netAmount, status: item.status, paidAt: item.paidAt?.toISOString().slice(0, 10) ?? '' })),
  }
}

export async function individualStudentReport(actor: AuthUser, studentId: string) {
  return getStudentReport(actor, studentId)
}
