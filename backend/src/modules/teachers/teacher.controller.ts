import type { NextFunction, Response } from 'express'
import type { AuthedRequest } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import * as teacherService from './teacher.service.js'

export async function listTeachers(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const result = await teacherService.listTeachers(req.user, {
      branchId:
        typeof req.query.branchId === 'string' ? req.query.branchId : null,
      page: req.query.page,
      limit: req.query.limit,
      search: req.query.search,
    })
    res.json(result)
  } catch (err) {
    next(err)
  }
}

export async function getTeacher(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const teacher = await teacherService.getTeacher(req.user, req.params.id)
    res.json({ teacher })
  } catch (err) {
    next(err)
  }
}

export async function updateTeacher(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = teacherService.updateTeacherSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    const teacher = await teacherService.updateTeacher(
      req.user,
      req.params.id,
      parsed.data,
    )
    res.json({ teacher })
  } catch (err) {
    next(err)
  }
}
