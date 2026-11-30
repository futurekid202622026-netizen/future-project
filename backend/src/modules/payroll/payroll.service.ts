import { z } from 'zod'
import mongoose from 'mongoose'
import { Payroll } from './payroll.model.js'
import { User } from '../users/user.model.js'
import { Branch } from '../branches/branch.model.js'
import type { AuthUser } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import { hasPermission } from '../users/permissions.js'
import { countTeacherAbsences } from '../teachers/teacher.service.js'

/** Deduct one working-day rate per absence (base / 30) */
const DAYS_IN_SALARY_MONTH = 30

export const generatePayrollSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  branchId: z.string().optional(),
  bonusesByTeacher: z
    .record(z.string(), z.coerce.number().min(0))
    .optional()
    .default({}),
  notes: z.string().optional().default(''),
})

export const updatePayrollSchema = z.object({
  bonuses: z.coerce.number().min(0).optional(),
  extraDeductions: z.coerce.number().min(0).optional(),
  deductions: z.coerce.number().min(0).optional(),
  notes: z.string().optional(),
  status: z.enum(['pending', 'paid']).optional(),
})

export const adjustPayrollSchema = z.object({
  teacherId: z.string().min(1),
  month: z.string().regex(/^\d{4}-\d{2}$/),
  type: z.enum(['bonus', 'deduction']),
  amount: z.coerce.number().positive(),
  note: z.string().optional().default(''),
  branchId: z.string().optional(),
})

export type PayrollAdjustmentDto = {
  id: string
  type: 'bonus' | 'deduction'
  amount: number
  note: string
  createdAt: string
}

export type PayrollDto = {
  id: string
  teacherId: string
  teacherName: string | null
  branchId: string
  branchName: string | null
  month: string
  baseSalary: number
  absenceDays: number
  deductions: number
  extraDeductions: number
  bonuses: number
  adjustments: PayrollAdjustmentDto[]
  netAmount: number
  status: 'pending' | 'paid'
  paidAt: string | null
  notes: string
  createdAt: string
  updatedAt: string
}

function resolveBranchScope(actor: AuthUser, requested?: string | null) {
  if (actor.role === 'super_admin') return requested ?? null
  if (!actor.branchId) throw new HttpError(403, 'No branch assigned')
  if (requested && requested !== actor.branchId) {
    throw new HttpError(403, 'Insufficient permissions')
  }
  return actor.branchId
}

function absenceDeduction(baseSalary: number, absenceDays: number) {
  const dailyRate = baseSalary / DAYS_IN_SALARY_MONTH
  return Math.round(dailyRate * absenceDays * 100) / 100
}

function calcNet(base: number, deductions: number, bonuses: number) {
  return Math.max(0, Math.round((base - deductions + bonuses) * 100) / 100)
}

function totalDeductions(baseSalary: number, absenceDays: number, extraDeductions: number) {
  return Math.round((absenceDeduction(baseSalary, absenceDays) + extraDeductions) * 100) / 100
}

function money(value: number) {
  return Math.round(value * 100) / 100
}

function mapAdjustments(
  rows:
    | Array<{
        _id?: { toString(): string }
        type?: string
        amount?: number
        note?: string | null
        createdAt?: Date
      }>
    | null
    | undefined,
): PayrollAdjustmentDto[] {
  if (!rows?.length) return []
  const mapped: PayrollAdjustmentDto[] = []
  for (const row of rows) {
    if (row.type !== 'bonus' && row.type !== 'deduction') continue
    mapped.push({
      id: row._id?.toString() ?? `${row.type}-${row.createdAt?.toISOString() ?? ''}`,
      type: row.type,
      amount: row.amount ?? 0,
      note: row.note ?? '',
      createdAt: (row.createdAt ?? new Date()).toISOString(),
    })
  }
  return mapped
}

async function toDto(doc: {
  _id: { toString(): string }
  teacherId: { toString(): string }
  branchId: { toString(): string }
  month: string
  baseSalary: number
  absenceDays: number
  deductions: number
  extraDeductions?: number | null
  bonuses: number
  adjustments?: Array<{
    _id?: { toString(): string }
    type?: string
    amount?: number
    note?: string | null
    createdAt?: Date
  }> | null
  netAmount: number
  status: 'pending' | 'paid'
  paidAt?: Date | null
  notes?: string | null
  createdAt?: Date
  updatedAt?: Date
}): Promise<PayrollDto> {
  const extraDeductions = doc.extraDeductions ?? 0
  const [teacher, branch] = await Promise.all([
    User.findById(doc.teacherId).select('name'),
    Branch.findById(doc.branchId).select('name'),
  ])
  return {
    id: doc._id.toString(),
    teacherId: doc.teacherId.toString(),
    teacherName: teacher?.name ?? null,
    branchId: doc.branchId.toString(),
    branchName: branch?.name ?? null,
    month: doc.month,
    baseSalary: doc.baseSalary,
    absenceDays: doc.absenceDays,
    deductions: doc.deductions,
    extraDeductions,
    bonuses: doc.bonuses,
    adjustments: mapAdjustments(doc.adjustments),
    netAmount: doc.netAmount,
    status: doc.status,
    paidAt: doc.paidAt ? doc.paidAt.toISOString() : null,
    notes: doc.notes ?? '',
    createdAt: (doc.createdAt ?? new Date()).toISOString(),
    updatedAt: (doc.updatedAt ?? new Date()).toISOString(),
  }
}

export async function listPayroll(
  actor: AuthUser,
  query: { month?: string | null; branchId?: string | null; status?: string | null },
) {
  if (!hasPermission(actor, 'payroll')) {
    throw new HttpError(403, 'Insufficient permissions')
  }

  const filter: Record<string, unknown> = {}
  const branchId = resolveBranchScope(actor, query.branchId ?? null)
  if (branchId) filter.branchId = branchId
  if (query.month) filter.month = query.month
  if (query.status === 'pending' || query.status === 'paid') {
    filter.status = query.status
  }

  const rows = await Payroll.find(filter).sort({ month: -1, createdAt: -1 })
  return Promise.all(rows.map((r) => toDto(r)))
}

export async function generatePayroll(
  actor: AuthUser,
  input: z.infer<typeof generatePayrollSchema>,
) {
  if (!hasPermission(actor, 'payroll')) {
    throw new HttpError(403, 'Insufficient permissions')
  }

  const branchId = resolveBranchScope(actor, input.branchId ?? null)
  if (!branchId && actor.role !== 'super_admin') {
    throw new HttpError(400, 'branchId is required')
  }

  const teacherFilter: Record<string, unknown> = {
    role: 'teacher',
    status: 'active',
  }
  if (branchId) teacherFilter.branchId = branchId

  const teachers = await User.find(teacherFilter)
  if (teachers.length === 0) {
    throw new HttpError(400, 'No active teachers found for payroll')
  }

  const results: PayrollDto[] = []

  for (const teacher of teachers) {
    if (!teacher.branchId) continue
    const absenceDays = await countTeacherAbsences(
      teacher._id.toString(),
      input.month,
    )
    const baseSalary = teacher.baseSalary ?? 0
    const existing = await Payroll.findOne({
      teacherId: teacher._id,
      month: input.month,
    })
    const extraDeductions = existing?.extraDeductions ?? 0
    const bonuses =
      input.bonusesByTeacher?.[teacher._id.toString()] ?? existing?.bonuses ?? 0
    const deductions = totalDeductions(baseSalary, absenceDays, extraDeductions)
    const netAmount = calcNet(baseSalary, deductions, bonuses)
    const adjustments = existing?.adjustments ?? []

    const row = await Payroll.findOneAndUpdate(
      { teacherId: teacher._id, month: input.month },
      {
        $set: {
          teacherId: teacher._id,
          branchId: teacher.branchId,
          month: input.month,
          baseSalary,
          absenceDays,
          extraDeductions,
          deductions,
          bonuses,
          adjustments,
          netAmount,
          notes: input.notes || existing?.notes || '',
        },
        $setOnInsert: {
          status: 'pending',
          paidAt: null,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    )

    if (row.status === 'pending') {
      row.baseSalary = baseSalary
      row.absenceDays = absenceDays
      row.extraDeductions = extraDeductions
      row.deductions = deductions
      row.bonuses = bonuses
      row.netAmount = netAmount
      if (input.notes) row.notes = input.notes
      await row.save()
    }

    results.push(await toDto(row))
  }

  return results
}

export async function updatePayroll(
  actor: AuthUser,
  id: string,
  input: z.infer<typeof updatePayrollSchema>,
) {
  if (!hasPermission(actor, 'payroll')) {
    throw new HttpError(403, 'Insufficient permissions')
  }

  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new HttpError(400, 'Invalid id')
  }

  const row = await Payroll.findById(id)
  if (!row) throw new HttpError(404, 'Payroll record not found')
  resolveBranchScope(actor, row.branchId.toString())

  if (row.status === 'paid') {
    throw new HttpError(400, 'لا يمكن تعديل مرتب تم صرفه')
  }

  if (input.bonuses !== undefined) row.bonuses = input.bonuses
  if (input.extraDeductions !== undefined) {
    row.extraDeductions = input.extraDeductions
  } else if (input.deductions !== undefined) {
    const auto = absenceDeduction(row.baseSalary, row.absenceDays)
    row.extraDeductions = Math.max(0, input.deductions - auto)
  }
  if (input.notes !== undefined) row.notes = input.notes
  row.deductions = totalDeductions(
    row.baseSalary,
    row.absenceDays,
    row.extraDeductions ?? 0,
  )
  row.netAmount = calcNet(row.baseSalary, row.deductions, row.bonuses)

  if (input.status === 'paid') {
    row.status = 'paid'
    row.paidAt = new Date()
  } else if (input.status === 'pending') {
    row.status = 'pending'
    row.paidAt = null
  }

  await row.save()
  return toDto(row)
}

export async function markPaid(actor: AuthUser, id: string) {
  return updatePayroll(actor, id, { status: 'paid' })
}

export async function applyAdjustment(
  actor: AuthUser,
  input: z.infer<typeof adjustPayrollSchema>,
) {
  if (!hasPermission(actor, 'payroll')) {
    throw new HttpError(403, 'Insufficient permissions')
  }

  const teacherId = input.teacherId
  if (!mongoose.Types.ObjectId.isValid(teacherId)) {
    throw new HttpError(400, 'Invalid teacherId')
  }

  const teacher = await User.findOne({ _id: teacherId, role: 'teacher' })
  if (!teacher || !teacher.branchId) {
    throw new HttpError(404, 'Teacher not found')
  }
  resolveBranchScope(actor, teacher.branchId.toString())

  let row = await Payroll.findOne({ teacherId, month: input.month })
  if (!row) {
    const absenceDays = await countTeacherAbsences(teacherId, input.month)
    const baseSalary = teacher.baseSalary ?? 0
    row = await Payroll.create({
      teacherId,
      branchId: teacher.branchId,
      month: input.month,
      baseSalary,
      absenceDays,
      extraDeductions: 0,
      deductions: totalDeductions(baseSalary, absenceDays, 0),
      bonuses: 0,
      adjustments: [],
      netAmount: calcNet(baseSalary, totalDeductions(baseSalary, absenceDays, 0), 0),
      status: 'pending',
    })
  }

  if (row.status === 'paid') {
    throw new HttpError(400, 'لا يمكن تعديل مرتب تم صرفه')
  }

  const amount = money(input.amount)

  if (input.type === 'bonus') {
    row.bonuses = money((row.bonuses ?? 0) + amount)
  } else {
    row.extraDeductions = money((row.extraDeductions ?? 0) + amount)
  }

  if (!row.adjustments) {
    row.set('adjustments', [])
  }
  row.adjustments.push({
    type: input.type,
    amount,
    note: input.note?.trim() || '',
    createdBy: mongoose.Types.ObjectId.isValid(actor.id)
      ? new mongoose.Types.ObjectId(actor.id)
      : null,
    createdAt: new Date(),
  })

  row.deductions = totalDeductions(
    row.baseSalary,
    row.absenceDays,
    row.extraDeductions ?? 0,
  )
  row.netAmount = calcNet(row.baseSalary, row.deductions, row.bonuses)
  await row.save()
  return toDto(row)
}
