import { z } from 'zod'
import mongoose from 'mongoose'
import { Payment, PAYMENT_METHODS, PAYMENT_STATUSES } from './payment.model.js'
import { Student } from '../students/student.model.js'
import { Branch } from '../branches/branch.model.js'
import { Expense } from '../expenses/expense.model.js'
import { Payroll } from '../payroll/payroll.model.js'
import type { AuthUser } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import { paginated, parsePagination, searchFilter } from '../../lib/pagination.js'

export const FEE_TYPES = [
  'رسوم دراسية',
  'كانتين',
  'زي موحّد',
  'كتب',
  'أخرى',
] as const

export const CANTEEN_FEE_TYPE = 'كانتين'

const paymentFields = z.object({
  studentId: z
    .string()
    .optional()
    .nullable()
    .transform((value) => value || null),
  branchId: z.string().optional().nullable(),
  feeType: z.string().min(1).optional().default('رسوم دراسية'),
  amount: z.coerce.number().positive(),
  dueDate: z.coerce.date(),
  paidDate: z.coerce.date().nullable().optional(),
  status: z.enum(PAYMENT_STATUSES).optional().default('due'),
  method: z.enum(PAYMENT_METHODS).optional().default('cash'),
  note: z.string().optional().default(''),
})

export const createPaymentSchema = paymentFields.superRefine((data, ctx) => {
  const isCanteen = data.feeType === CANTEEN_FEE_TYPE
  if (!isCanteen && !data.studentId) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'اختر طالباً لهذا النوع من الواردات',
      path: ['studentId'],
    })
  }
})

// branchId/studentId are never accepted on update: a payment's branch follows its
// student (or the branch it was created in) and cannot be moved by clients (H4).
// No .default()s here: a partial PATCH must not reset omitted fields.
export const updatePaymentSchema = z
  .object({
    feeType: z.string().min(1),
    amount: z.coerce.number().positive(),
    dueDate: z.coerce.date(),
    paidDate: z.coerce.date().nullable(),
    status: z.enum(PAYMENT_STATUSES),
    method: z.enum(PAYMENT_METHODS),
    note: z.string(),
  })
  .partial()
  .strict()

export type PaymentDto = {
  id: string
  studentId: string | null
  studentName: string | null
  guardianName: string | null
  guardianPhone: string | null
  branchId: string
  branchName: string | null
  feeType: string
  amount: number
  dueDate: string
  paidDate: string | null
  status: (typeof PAYMENT_STATUSES)[number]
  method: (typeof PAYMENT_METHODS)[number]
  note: string
  createdAt: string
}

function scopedBranch(actor: AuthUser, requested?: string | null) {
  if (actor.role === 'super_admin') return requested ?? null
  if (!actor.branchId) throw new HttpError(403, 'No branch assigned')
  if (requested && requested !== actor.branchId) {
    throw new HttpError(403, 'Insufficient permissions')
  }
  return actor.branchId
}

function validId(id: string, field: string) {
  if (!mongoose.Types.ObjectId.isValid(id)) throw new HttpError(400, `Invalid ${field}`)
  return id
}

async function toDto(doc: {
  _id: { toString(): string }
  studentId?: { toString(): string } | null
  branchId: { toString(): string }
  feeType: string
  amount: number
  dueDate: Date
  paidDate?: Date | null
  status: (typeof PAYMENT_STATUSES)[number]
  method: (typeof PAYMENT_METHODS)[number]
  note?: string | null
  createdAt?: Date
}): Promise<PaymentDto> {
  const studentId = doc.studentId ? doc.studentId.toString() : null
  const [student, branch] = await Promise.all([
    studentId
      ? Student.findById(studentId).select('name guardianName guardianPhone')
      : null,
    Branch.findById(doc.branchId).select('name'),
  ])
  return {
    id: doc._id.toString(),
    studentId,
    studentName: student?.name ?? (doc.feeType === CANTEEN_FEE_TYPE ? 'كانتين' : null),
    guardianName: student?.guardianName ?? null,
    guardianPhone: student?.guardianPhone ?? null,
    branchId: doc.branchId.toString(),
    branchName: branch?.name ?? null,
    feeType: doc.feeType,
    amount: doc.amount,
    dueDate: doc.dueDate.toISOString(),
    paidDate: doc.paidDate?.toISOString() ?? null,
    status: doc.status,
    method: doc.method,
    note: doc.note ?? '',
    createdAt: (doc.createdAt ?? new Date()).toISOString(),
  }
}

export async function listPayments(actor: AuthUser, query: {
  branchId?: string | null; studentId?: string | null; status?: string | null
  page?: unknown; limit?: unknown; search?: unknown
}) {
  const filter: Record<string, unknown> = {}
  const branchId = scopedBranch(actor, query.branchId)
  const { page, limit, skip, search } = parsePagination(query)
  if (branchId) filter.branchId = branchId
  if (query.studentId) { validId(query.studentId, 'studentId'); filter.studentId = query.studentId }
  if ((PAYMENT_STATUSES as readonly string[]).includes(query.status ?? '')) filter.status = query.status

  if (search) {
    const students = await Student.find(
      searchFilter(search, ['name', 'guardianName', 'guardianPhone']) ?? {},
    ).select('_id')
    filter.$or = [
      { studentId: { $in: students.map((student) => student._id) } },
      { feeType: { $regex: search, $options: 'i' } },
      { note: { $regex: search, $options: 'i' } },
    ]
  }

  const [total, rows] = await Promise.all([
    Payment.countDocuments(filter),
    Payment.find(filter).sort({ dueDate: -1, createdAt: -1 }).skip(skip).limit(limit),
  ])
  const items = await Promise.all(rows.map(toDto))
  return { ...paginated(items, total, page, limit), payments: items }
}

export async function createPayment(actor: AuthUser, input: z.infer<typeof createPaymentSchema>) {
  let branchId: string
  let studentId: string | null = null

  if (input.studentId) {
    studentId = validId(input.studentId, 'studentId')
    const student = await Student.findById(studentId)
    if (!student) throw new HttpError(404, 'Student not found')
    scopedBranch(actor, student.branchId.toString())
    branchId = student.branchId.toString()
  } else {
    const requested = scopedBranch(actor, input.branchId ?? null)
    if (!requested) throw new HttpError(400, 'اختر فرعاً لتسجيل واردات الكانتين')
    branchId = requested
  }

  const paid = input.status === 'paid'
  const row = await Payment.create({
    studentId,
    branchId,
    feeType: input.feeType,
    amount: input.amount,
    dueDate: input.dueDate,
    status: input.status,
    method: input.method,
    note: input.note,
    paidDate: paid ? (input.paidDate ?? new Date()) : null,
  })
  return toDto(row)
}

export async function updatePayment(actor: AuthUser, id: string, input: z.infer<typeof updatePaymentSchema>) {
  validId(id, 'id')
  const row = await Payment.findById(id)
  if (!row) throw new HttpError(404, 'Payment not found')
  scopedBranch(actor, row.branchId.toString())
  if (input.feeType !== undefined) row.feeType = input.feeType
  if (input.amount !== undefined) row.amount = input.amount
  if (input.dueDate !== undefined) row.dueDate = input.dueDate
  if (input.paidDate !== undefined) row.paidDate = input.paidDate
  if (input.status !== undefined) row.status = input.status
  if (input.method !== undefined) row.method = input.method
  if (input.note !== undefined) row.note = input.note
  if (input.status === 'paid' && !row.paidDate) row.paidDate = new Date()
  if (input.status && input.status !== 'paid') row.paidDate = null
  await row.save()
  return toDto(row)
}

export async function markPaymentPaid(actor: AuthUser, id: string) {
  return updatePayment(actor, id, { status: 'paid', paidDate: new Date() })
}

export async function deletePayment(actor: AuthUser, id: string) {
  validId(id, 'id')
  const row = await Payment.findById(id)
  if (!row) throw new HttpError(404, 'Payment not found')
  scopedBranch(actor, row.branchId.toString())
  await row.deleteOne()
  return { id }
}

export async function financeSummary(actor: AuthUser, query: {
  branchId?: string | null; dateFrom?: string | null; dateTo?: string | null
}) {
  const branchId = scopedBranch(actor, query.branchId)
  const date: Record<string, Date> = {}
  if (query.dateFrom) date.$gte = new Date(query.dateFrom)
  if (query.dateTo) date.$lte = new Date(`${query.dateTo}T23:59:59.999Z`)
  const paymentFilter: Record<string, unknown> = { status: 'paid' }
  const expenseFilter: Record<string, unknown> = {}
  const payrollFilter: Record<string, unknown> = { status: 'paid' }
  if (branchId) {
    const objectId = new mongoose.Types.ObjectId(branchId)
    paymentFilter.branchId = objectId
    expenseFilter.branchId = objectId
    payrollFilter.branchId = objectId
  }
  if (Object.keys(date).length) {
    paymentFilter.paidDate = date
    expenseFilter.date = date
    payrollFilter.paidAt = date
  }
  const [paymentAgg, canteenAgg, expenseAgg, payrollAgg, overdue] = await Promise.all([
    Payment.aggregate([{ $match: paymentFilter }, { $group: { _id: null, total: { $sum: '$amount' } } }]),
    Payment.aggregate([
      { $match: { ...paymentFilter, feeType: CANTEEN_FEE_TYPE } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]),
    Expense.aggregate([{ $match: expenseFilter }, { $group: { _id: null, total: { $sum: '$amount' } } }]),
    Payroll.aggregate([{ $match: payrollFilter }, { $group: { _id: null, total: { $sum: '$netAmount' } } }]),
    Payment.aggregate([{ $match: { ...(branchId ? { branchId: new mongoose.Types.ObjectId(branchId) } : {}), status: { $in: ['due', 'overdue'] } } }, { $group: { _id: null, total: { $sum: '$amount' } } }]),
  ])
  const revenue = paymentAgg[0]?.total ?? 0
  const canteenRevenue = canteenAgg[0]?.total ?? 0
  const expenses = expenseAgg[0]?.total ?? 0
  const payroll = payrollAgg[0]?.total ?? 0
  return {
    revenue,
    canteenRevenue,
    tuitionRevenue: revenue - canteenRevenue,
    expenses,
    payroll,
    outstanding: overdue[0]?.total ?? 0,
    net: revenue - expenses - payroll,
  }
}
