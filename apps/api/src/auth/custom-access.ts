import { canOperation, type Permission, type Role } from '@fk/shared'
import type { RequestHandler } from 'express'
import { forbiddenError } from '../http/kit'
import { getAuth, type Auth } from './middleware'

/** Fixed roles retain their ceiling; a neutral staff role must hold this exact capability. */
export function requireRoleOrOperation(key: Permission, ...roles: Role[]): RequestHandler {
  return (_req, res, next) => {
    const auth = getAuth(res)
    const allowed =
      auth.user.role === 'custom_staff'
        ? canOperation(auth.user.role, auth.permissions, key)
        : roles.includes(auth.user.role)
    next(allowed ? undefined : forbiddenError())
  }
}

export function assertOperation(auth: Auth, key: Permission): void {
  if (!canOperation(auth.user.role, auth.permissions, key)) throw forbiddenError()
}
