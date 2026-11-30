import { z } from 'zod'
import mongoose from 'mongoose'
import { Expense, EXPENSE_CATEGORIES } from './expense.model.js'
import { Branch } from '../branches/branch.model.js'
import type { AuthUser } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import { paginated, parsePagination } from '../../lib/pagination.js'

export const createExpenseSchema = z.object({
  branchId: z.string().optional(),
  category: z.enum(EXPENSE_CATEGORIES),
  amount: z.coerce.number().positive(),
  date: z.coerce.date(),
  description: z.string().optional().default(''),
  attachmentUrl: z.string().optional().default(''),
})
export const updateExpenseSchema = createExpenseSchema.partial()

export type ExpenseDto = {
  id: string
  branchId: string
  branchName: string | null
  category: (typeof EXPENSE_CATEGORIES)[number]
  amount: number
  date: string
  description: string
  attachmentUrl: string
  createdAt: string
}

function scopedBranch(actor: AuthUser, requested?: string | null) {
  if (actor.role === 'super_admin') return requested ?? null
  if (!actor.branchId) throw new HttpError(403, 'No branch assigned')
  if (requested && requested !== actor.branchId) throw new HttpError(403, 'Insufficient permissions')
  return actor.branchId
}
function id(value: string, field: string) {
  if (!mongoose.Types.ObjectId.isValid(value)) throw new HttpError(400, `Invalid ${field}`)
  return value
}
async function toDto(doc: {
  _id: { toString(): string }; branchId: { toString(): string }; category: (typeof EXPENSE_CATEGORIES)[number]
  amount: number; date: Date; description?: string | null; attachmentUrl?: string | null; createdAt?: Date
}): Promise<ExpenseDto> {
  const branch = await Branch.findById(doc.branchId).select('name')
  return {
    id: doc._id.toString(), branchId: doc.branchId.toString(), branchName: branch?.name ?? null,
    category: doc.category, amount: doc.amount, date: doc.date.toISOString(),
    description: doc.description ?? '', attachmentUrl: doc.attachmentUrl ?? '',
    createdAt: (doc.createdAt ?? new Date()).toISOString(),
  }
}
export async function listExpenses(actor: AuthUser, query: {
  branchId?: string | null; dateFrom?: string | null; dateTo?: string | null
  page?: unknown; limit?: unknown; search?: unknown
}) {
  const branchId = scopedBranch(actor, query.branchId)
  const { page, limit, skip, search } = parsePagination(query)
  const filter: Record<string, unknown> = {}
  if (branchId) filter.branchId = branchId
  if (query.dateFrom || query.dateTo) {
    filter.date = {
      ...(query.dateFrom ? { $gte: new Date(query.dateFrom) } : {}),
      ...(query.dateTo ? { $lte: new Date(`${query.dateTo}T23:59:59.999Z`) } : {}),
    }
  }
  if (search) {
    filter.description = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' }
  }
  const [total, rows] = await Promise.all([
    Expense.countDocuments(filter),
    Expense.find(filter).sort({ date: -1 }).skip(skip).limit(limit),
  ])
  const items = await Promise.all(rows.map(toDto))
  return { ...paginated(items, total, page, limit), expenses: items }
}
export async function createExpense(actor: AuthUser, input: z.infer<typeof createExpenseSchema>) {
  const branchId = scopedBranch(actor, input.branchId)
  if (!branchId) throw new HttpError(400, 'branchId is required')
  id(branchId, 'branchId')
  const branch = await Branch.findById(branchId)
  if (!branch) throw new HttpError(404, 'Branch not found')
  return toDto(await Expense.create({ ...input, branchId }))
}
export async function updateExpense(actor: AuthUser, expenseId: string, input: z.infer<typeof updateExpenseSchema>) {
  id(expenseId, 'id')
  const row = await Expense.findById(expenseId)
  if (!row) throw new HttpError(404, 'Expense not found')
  scopedBranch(actor, row.branchId.toString())
  if (input.branchId && actor.role === 'super_admin') {
    id(input.branchId, 'branchId')
    row.branchId = new mongoose.Types.ObjectId(input.branchId) as typeof row.branchId
  }
  if (input.category !== undefined) row.category = input.category
  if (input.amount !== undefined) row.amount = input.amount
  if (input.date !== undefined) row.date = input.date
  if (input.description !== undefined) row.description = input.description
  if (input.attachmentUrl !== undefined) row.attachmentUrl = input.attachmentUrl
  await row.save()
  return toDto(row)
}
export async function deleteExpense(actor: AuthUser, expenseId: string) {
  id(expenseId, 'id')
  const row = await Expense.findById(expenseId)
  if (!row) throw new HttpError(404, 'Expense not found')
  scopedBranch(actor, row.branchId.toString())
  await row.deleteOne()
  return { id: expenseId }
}
