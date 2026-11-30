import type { NextFunction, Response } from 'express'
import type { AuthedRequest } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import * as service from './meeting.service.js'

export async function list(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const branchId =
      typeof req.query.branchId === 'string' ? req.query.branchId : null
    res.json({ meetings: await service.listMeetings(req.user, branchId) })
  } catch (err) {
    next(err)
  }
}

export async function listParent(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    res.json({ meetings: await service.listParentMeetings(req.user) })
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
    const parsed = service.createMeetingSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    res.status(201).json({ meeting: await service.createMeeting(req.user, parsed.data) })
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
    const parsed = service.updateMeetingSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    res.json({ meeting: await service.updateMeeting(req.user, req.params.id, parsed.data) })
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
    res.json(await service.deleteMeeting(req.user, req.params.id))
  } catch (err) {
    next(err)
  }
}
