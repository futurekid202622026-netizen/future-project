import type { NextFunction, Response } from 'express'
import type { AuthedRequest } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import * as service from './expense.service.js'

const query = (req: AuthedRequest, name: string) =>
  typeof req.query[name] === 'string' ? req.query[name] as string : null

export async function list(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const result = await service.listExpenses(req.user, {
      branchId: query(req, 'branchId'),
      dateFrom: query(req, 'dateFrom'),
      dateTo: query(req, 'dateTo'),
      page: req.query.page,
      limit: req.query.limit,
      search: req.query.search,
    })
    res.json(result)
  } catch (error) { next(error) }
}
export async function create(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = service.createExpenseSchema.safeParse(req.body)
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    res.status(201).json({ expense: await service.createExpense(req.user, parsed.data) })
  } catch (error) { next(error) }
}
export async function update(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = service.updateExpenseSchema.safeParse(req.body)
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    res.json({ expense: await service.updateExpense(req.user, req.params.id, parsed.data) })
  } catch (error) { next(error) }
}
export async function remove(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const result = await service.deleteExpense(req.user, req.params.id)
    const { writeAudit } = await import('../../lib/audit.js')
    await writeAudit(req.user, 'delete', 'expense', req.params.id, {}, req)
    res.json(result)
  } catch (error) { next(error) }
}
