import type { NextFunction, Response } from 'express'
import { User } from '../users/user.model.js'
import type { UserRole } from '../users/user.constants.js'
import type { Permission } from '../users/permissions.js'
import { hasPermission } from '../users/permissions.js'
import type { AuthedRequest } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import { toAuthUser, verifyAccessToken } from './auth.tokens.js'

/** Routes still reachable while an account must replace its one-time password. */
const PASSWORD_CHANGE_ALLOWED = new Set([
  'GET /api/auth/me',
  'POST /api/auth/change-password',
  'POST /api/auth/logout',
])

function routeKey(req: AuthedRequest) {
  return `${req.method} ${req.originalUrl.split('?')[0]?.replace(/\/+$/, '')}`
}

export async function authenticate(
  req: AuthedRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const header = req.headers.authorization
    if (!header?.startsWith('Bearer ')) {
      throw new HttpError(401, 'Authentication required')
    }

    const token = header.slice('Bearer '.length).trim()
    const payload = verifyAccessToken(token)

    const user = await User.findById(payload.sub)
    if (!user || user.status !== 'active') {
      throw new HttpError(401, 'User not found or inactive')
    }

    req.user = toAuthUser(user)
    if (req.user.mustChangePassword && !PASSWORD_CHANGE_ALLOWED.has(routeKey(req))) {
      throw new HttpError(403, 'Password change required', 'PASSWORD_CHANGE_REQUIRED')
    }
    next()
  } catch (err) {
    if (err instanceof HttpError) {
      next(err)
      return
    }
    next(new HttpError(401, 'Invalid or expired token'))
  }
}

export function authorize(...roles: UserRole[]) {
  return (req: AuthedRequest, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new HttpError(401, 'Authentication required'))
      return
    }
    if (roles.length > 0 && !roles.includes(req.user.role)) {
      next(new HttpError(403, 'Insufficient permissions'))
      return
    }
    next()
  }
}

export function requirePermission(...keys: Permission[]) {
  return (req: AuthedRequest, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new HttpError(401, 'Authentication required'))
      return
    }
    if (keys.length === 0 || keys.some((key) => hasPermission(req.user!, key))) {
      next()
      return
    }
    next(new HttpError(403, 'Insufficient permissions'))
  }
}
