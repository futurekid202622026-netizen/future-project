import type { NextFunction, Response } from 'express'
import type { AuthedRequest } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import * as classService from './class.service.js'

export async function listClasses(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const branchId =
      typeof req.query.branchId === 'string' ? req.query.branchId : null
    const classes = await classService.listClasses(req.user, branchId)
    res.json({ classes })
  } catch (err) {
    next(err)
  }
}

export async function getClass(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const classroom = await classService.getClass(req.user, req.params.id)
    res.json({ class: classroom })
  } catch (err) {
    next(err)
  }
}

export async function createClass(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = classService.createClassSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    const classroom = await classService.createClass(req.user, parsed.data)
    res.status(201).json({ class: classroom })
  } catch (err) {
    next(err)
  }
}

export async function updateClass(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = classService.updateClassSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    const classroom = await classService.updateClass(
      req.user,
      req.params.id,
      parsed.data,
    )
    res.json({ class: classroom })
  } catch (err) {
    next(err)
  }
}

export async function deactivateClass(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const classroom = await classService.deactivateClass(
      req.user,
      req.params.id,
    )
    res.json({ class: classroom })
  } catch (err) {
    next(err)
  }
}
