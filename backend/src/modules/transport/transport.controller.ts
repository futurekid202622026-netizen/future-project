import type { NextFunction, Response } from 'express'
import type { AuthedRequest } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import * as service from './transport.service.js'

export async function list(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const branchId =
      typeof req.query.branchId === 'string' ? req.query.branchId : null
    res.json({ routes: await service.listRoutes(req.user, branchId) })
  } catch (err) {
    next(err)
  }
}

export async function create(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = service.createTransportSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    res.status(201).json({ route: await service.createRoute(req.user, parsed.data) })
  } catch (err) {
    next(err)
  }
}

export async function update(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = service.updateTransportSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    res.json({ route: await service.updateRoute(req.user, req.params.id, parsed.data) })
  } catch (err) {
    next(err)
  }
}

export async function remove(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    res.json(await service.deleteRoute(req.user, req.params.id))
  } catch (err) {
    next(err)
  }
}
