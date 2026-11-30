import type { NextFunction, Response } from 'express'
import type { AuthedRequest } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import * as service from './payment.service.js'

const query = (req: AuthedRequest, name: string) =>
  typeof req.query[name] === 'string' ? req.query[name] as string : null

export async function list(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const result = await service.listPayments(req.user, {
      branchId: query(req, 'branchId'),
      studentId: query(req, 'studentId'),
      status: query(req, 'status'),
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
    const parsed = service.createPaymentSchema.safeParse(req.body)
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    res.status(201).json({ payment: await service.createPayment(req.user, parsed.data) })
  } catch (error) { next(error) }
}
export async function update(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = service.updatePaymentSchema.safeParse(req.body)
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    res.json({ payment: await service.updatePayment(req.user, req.params.id, parsed.data) })
  } catch (error) { next(error) }
}
export async function markPaid(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const payment = await service.markPaymentPaid(req.user, req.params.id)
    const { writeAudit } = await import('../../lib/audit.js')
    await writeAudit(req.user, 'mark_paid', 'payment', req.params.id, {}, req)
    res.json({ payment })
  } catch (error) { next(error) }
}
export async function remove(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    res.json(await service.deletePayment(req.user, req.params.id))
  } catch (error) { next(error) }
}
export async function summary(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    res.json(await service.financeSummary(req.user, { branchId: query(req, 'branchId'), dateFrom: query(req, 'dateFrom'), dateTo: query(req, 'dateTo') }))
  } catch (error) { next(error) }
}
