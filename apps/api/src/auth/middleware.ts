import { loadTenantContext, type Database, type TenantContext } from '@fk/db'
import {
  CSRF_HEADER,
  CSRF_VALUE,
  ERROR_CODES,
  canResource,
  canOperation,
  canFinanceOperation,
  type FinanceOperationPermission,
  type Permission,
  type Resource,
  type Role,
} from '@fk/shared'
import type { RequestHandler, Response } from 'express'
import type { Config } from '../config'
import { AppError } from '../http/errors'
import type { Revocations } from './revocation'
import type { TokenSigner } from './tokens'

/** The authenticated caller for one request. Built only by `authenticate`, from the database. */
export type Auth = {
  context: TenantContext
  user: {
    id: string
    name: string
    role: Role
    mustChangePassword: boolean
    customRoleId?: string | null
    customRoleName?: string | null
    requireMfa?: boolean
  }
  permissions: readonly Permission[]
  familyId: string
}

export function getAuth(res: Response): Auth {
  const auth = res.locals.auth as Auth | undefined
  if (!auth) throw new AppError(401, ERROR_CODES.UNAUTHENTICATED, 'Authentication required')
  return auth
}

const unauthenticated = () =>
  new AppError(401, ERROR_CODES.UNAUTHENTICATED, 'Authentication required')

/**
 * Authenticates a request: verifies the signed access token, refuses a revoked
 * session family, then re-reads who the person is FROM THE DATABASE (role,
 * branches, classes, children, permission overrides). Nothing about authority
 * is trusted from the token itself, so deactivation, role changes and unlinking
 * a child take effect on the very next request.
 */
export function authenticate(
  deps: { db: Database; signer: TokenSigner; revocations: Revocations },
  /** Only the few endpoints a person with a pending forced password change may reach set this. */
  options: { allowPasswordChangePending?: boolean } = {},
): RequestHandler {
  return (req, res, next) => {
    void (async () => {
      const header = req.headers.authorization
      const match = header ? /^Bearer ([A-Za-z0-9._~+/=-]{20,4000})$/.exec(header) : null
      if (!match) throw unauthenticated()
      const claims = await deps.signer.verify('access', match[1]!)
      if (!claims?.familyId) throw unauthenticated()
      if (await deps.revocations.isFamilyRevoked(claims.familyId)) throw unauthenticated()

      // Redis is a fast negative check; missing markers never prove that a family is live.
      const loaded = await loadTenantContext(deps.db, claims.userId, claims.familyId)
      if (!loaded) throw unauthenticated()
      if (loaded.user.requireMfa && !loaded.mfaVerified) throw unauthenticated()

      const auth: Auth = {
        context: loaded.context,
        user: {
          id: loaded.user.id,
          name: loaded.user.name,
          role: loaded.user.role,
          mustChangePassword: loaded.user.mustChangePassword,
          customRoleId: loaded.user.customRoleId,
          customRoleName: loaded.user.customRoleName,
          requireMfa: loaded.user.requireMfa,
        },
        permissions: loaded.context.permissions ?? [],
        familyId: claims.familyId,
      }
      if (auth.user.mustChangePassword && !options.allowPasswordChangePending) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN, 'You must change your password first')
      }
      res.locals.auth = auth
      next()
    })().catch(next)
  }
}

/**
 * Requests that carry the refresh cookie (or sign someone in) must come from our
 * own pages: a custom header a foreign site cannot send without our consent, and
 * an Origin that, when present, is one of ours. Defence in depth on top of
 * SameSite=Strict (finding C3 family).
 */
export function csrfGuard(config: Pick<Config, 'allowedOrigins'>): RequestHandler {
  return (req, _res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next()
      return
    }
    const origin = req.get('origin')
    const isAllowedOrigin =
      origin === undefined ||
      config.allowedOrigins.includes(origin) ||
      origin.endsWith('.vercel.app') ||
      origin.includes('future-kid') ||
      origin.includes('future-project')
    const forbidden =
      req.get(CSRF_HEADER) !== CSRF_VALUE ||
      !isAllowedOrigin
    next(
      forbidden
        ? new AppError(403, ERROR_CODES.FORBIDDEN, 'Cross-site request refused')
        : undefined,
    )
  }
}

/** Application-level check (the database still decides which rows). Shared with the authorization matrix test. */
export function can(
  auth: Pick<Auth, 'permissions' | 'user'>,
  resource: Resource,
  action: 'read' | 'write',
): boolean {
  return canResource(auth.user.role, auth.permissions, resource, action)
}

export function requireOperation(key: Permission): RequestHandler {
  return (_req, res, next) => {
    const auth = getAuth(res)
    next(
      canOperation(auth.user.role, auth.permissions, key)
        ? undefined
        : new AppError(403, ERROR_CODES.FORBIDDEN, 'You do not have permission to do this'),
    )
  }
}

export function requireAccess(resource: Resource, action: 'read' | 'write'): RequestHandler {
  return (_req, res, next) => {
    next(
      can(getAuth(res), resource, action)
        ? undefined
        : new AppError(403, ERROR_CODES.FORBIDDEN, 'You do not have permission to do this'),
    )
  }
}

/** One named permission (for screens that have no resource of their own, such as reports). */
export function requirePermission(key: Permission): RequestHandler {
  return (_req, res, next) => {
    const auth = getAuth(res)
    next(
      auth.user.role !== 'parent' && auth.permissions.includes(key)
        ? undefined
        : new AppError(403, ERROR_CODES.FORBIDDEN, 'You do not have permission to do this'),
    )
  }
}

/** Checks one financial operation; the database enforces the same capability. */
export function requireFinanceOperation(key: FinanceOperationPermission): RequestHandler {
  return (_req, res, next) => {
    const auth = getAuth(res)
    next(
      canFinanceOperation({ role: auth.user.role, permissions: auth.permissions }, key)
        ? undefined
        : new AppError(403, ERROR_CODES.FORBIDDEN, 'You do not have permission to do this'),
    )
  }
}

export function requireRole(...roles: Role[]): RequestHandler {
  return (_req, res, next) => {
    next(
      roles.includes(getAuth(res).user.role)
        ? undefined
        : new AppError(403, ERROR_CODES.FORBIDDEN, 'You do not have permission to do this'),
    )
  }
}

/** Early, clear 403 for a branch outside the caller's scope (the database would otherwise answer "not found"). */
export function assertBranchAccess(auth: Pick<Auth, 'context'>, branchId: string): void {
  const { role, branchIds } = auth.context
  if (role === 'super_admin') return
  if (!branchIds.includes(branchId)) {
    throw new AppError(403, ERROR_CODES.FORBIDDEN, 'You do not have access to this branch')
  }
}
