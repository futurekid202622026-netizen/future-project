import type { NextFunction, Response } from 'express'
import type { AuthedRequest } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import * as behaviorService from './behavior.service.js'

export async function listBehaviors(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const behaviors = await behaviorService.listBehaviors(req.user, {
      studentId:
        typeof req.query.studentId === 'string' ? req.query.studentId : null,
      branchId:
        typeof req.query.branchId === 'string' ? req.query.branchId : null,
      type: typeof req.query.type === 'string' ? req.query.type : null,
    })
    res.json({ behaviors })
  } catch (err) {
    next(err)
  }
}

export async function getBehavior(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const behavior = await behaviorService.getBehavior(req.user, req.params.id)
    res.json({ behavior })
  } catch (err) {
    next(err)
  }
}

export async function createBehavior(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = behaviorService.createBehaviorSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    const behavior = await behaviorService.createBehavior(req.user, parsed.data)
    res.status(201).json({ behavior })
  } catch (err) {
    next(err)
  }
}

export async function updateBehavior(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = behaviorService.updateBehaviorSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    const behavior = await behaviorService.updateBehavior(
      req.user,
      req.params.id,
      parsed.data,
    )
    res.json({ behavior })
  } catch (err) {
    next(err)
  }
}

export async function deleteBehavior(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const result = await behaviorService.deleteBehavior(req.user, req.params.id)
    res.json(result)
  } catch (err) {
    next(err)
  }
}
