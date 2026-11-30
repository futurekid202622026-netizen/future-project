import type { NextFunction, Response } from 'express'
import type { AuthedRequest } from './user.types.js'
import { HttpError } from './user.types.js'
import * as userService from './user.service.js'

export async function listUsers(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const result = await userService.listUsers(req.user, {
      page: req.query.page,
      limit: req.query.limit,
      search: req.query.search,
    })
    res.json(result)
  } catch (err) {
    next(err)
  }
}

export async function getUser(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const user = await userService.getUser(req.user, req.params.id)
    res.json({ user })
  } catch (err) {
    next(err)
  }
}

export async function createUser(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = userService.createUserSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    const user = await userService.createUser(req.user, parsed.data)
    res.status(201).json({ user })
  } catch (err) {
    next(err)
  }
}

export async function updateUser(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = userService.updateUserSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    const user = await userService.updateUser(req.user, req.params.id, parsed.data)
    res.json({ user })
  } catch (err) {
    next(err)
  }
}

export async function updatePermissions(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = userService.updatePermissionsSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    const user = await userService.updatePermissions(
      req.user,
      req.params.id,
      parsed.data,
    )
    res.json({ user })
  } catch (err) {
    next(err)
  }
}

export async function deactivateUser(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const user = await userService.deactivateUser(req.user, req.params.id)
    const { writeAudit } = await import('../../lib/audit.js')
    await writeAudit(req.user, 'deactivate', 'user', req.params.id, {}, req)
    res.json({ user })
  } catch (err) {
    next(err)
  }
}

export async function deleteUser(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const result = await userService.deleteUser(req.user, req.params.id)
    const { writeAudit } = await import('../../lib/audit.js')
    await writeAudit(req.user, 'delete', 'user', req.params.id, {}, req)
    res.json(result)
  } catch (err) {
    next(err)
  }
}
