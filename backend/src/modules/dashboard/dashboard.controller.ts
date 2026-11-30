import type { NextFunction, Response } from 'express'
import type { AuthedRequest } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import * as service from './dashboard.service.js'

export async function overview(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const branchId =
      typeof req.query.branchId === 'string' ? req.query.branchId : null
    res.json({ overview: await service.getOverview(req.user, branchId) })
  } catch (error) {
    next(error)
  }
}
