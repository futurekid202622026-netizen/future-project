import type { NextFunction, Response } from 'express'
import type { AuthedRequest } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import * as authService from './auth.service.js'

export async function login(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const parsed = authService.loginSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }

    const result = await authService.login(
      parsed.data.identifier,
      parsed.data.password,
    )
    res.json(result)
  } catch (err) {
    next(err)
  }
}

export async function refresh(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const refreshToken = req.body?.refreshToken
    if (!refreshToken || typeof refreshToken !== 'string') {
      throw new HttpError(400, 'refreshToken is required')
    }
    const result = await authService.refresh(refreshToken)
    res.json(result)
  } catch (err) {
    next(err)
  }
}

export async function me(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    res.json({ user: req.user })
  } catch (err) {
    next(err)
  }
}

export async function logout(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    await authService.logout(req.user.id)
    res.json({ message: 'Logged out' })
  } catch (err) {
    next(err)
  }
}

export async function changePassword(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = authService.changePasswordSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    await authService.changePassword(
      req.user.id,
      parsed.data.currentPassword,
      parsed.data.newPassword,
    )
    const { writeAudit } = await import('../../lib/audit.js')
    await writeAudit(req.user, 'change_password', 'user', req.user.id, {}, req)
    res.json({ message: 'Password updated' })
  } catch (err) {
    next(err)
  }
}
