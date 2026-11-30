import type { NextFunction, Response } from 'express'
import type { AuthedRequest } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import * as payrollService from './payroll.service.js'

export async function listPayroll(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const q = (k: string) =>
      typeof req.query[k] === 'string' ? (req.query[k] as string) : null
    const payrolls = await payrollService.listPayroll(req.user, {
      month: q('month'),
      branchId: q('branchId'),
      status: q('status'),
    })
    res.json({ payrolls })
  } catch (err) {
    next(err)
  }
}

export async function generatePayroll(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = payrollService.generatePayrollSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    const payrolls = await payrollService.generatePayroll(req.user, parsed.data)
    res.status(201).json({ payrolls })
  } catch (err) {
    next(err)
  }
}

export async function updatePayroll(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = payrollService.updatePayrollSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    const payroll = await payrollService.updatePayroll(
      req.user,
      req.params.id,
      parsed.data,
    )
    res.json({ payroll })
  } catch (err) {
    next(err)
  }
}

export async function applyAdjustment(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = payrollService.adjustPayrollSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    const payroll = await payrollService.applyAdjustment(req.user, parsed.data)
    const { writeAudit } = await import('../../lib/audit.js')
    await writeAudit(
      req.user,
      parsed.data.type === 'bonus' ? 'payroll_bonus' : 'payroll_deduction',
      'payroll',
      payroll.id,
      {
        teacherId: parsed.data.teacherId,
        month: parsed.data.month,
        amount: parsed.data.amount,
        note: parsed.data.note,
      },
      req,
    )
    res.status(201).json({ payroll })
  } catch (err) {
    next(err)
  }
}

export async function markPaid(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const payroll = await payrollService.markPaid(req.user, req.params.id)
    const { writeAudit } = await import('../../lib/audit.js')
    await writeAudit(req.user, 'mark_paid', 'payroll', req.params.id, {}, req)
    res.json({ payroll })
  } catch (err) {
    next(err)
  }
}
