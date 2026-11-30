import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { env } from '../../config/env.js'
import type { UserRole } from '../users/user.constants.js'
import type { Permission } from '../users/permissions.js'
import { resolvePermissions } from '../users/permissions.js'
import type { AuthUser } from '../users/user.types.js'

const ACCESS_TTL = '15m'
const REFRESH_TTL = '7d'
const JWT_ALG = 'HS256' as const

export type AccessTokenPayload = {
  sub: string
  role: UserRole
  branchId: string | null
  type: 'access'
}

export type RefreshTokenPayload = {
  sub: string
  type: 'refresh'
  jti: string
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12)
}

export async function verifyPassword(
  password: string,
  passwordHash: string,
): Promise<boolean> {
  return bcrypt.compare(password, passwordHash)
}

/**
 * Refresh tokens are hashed with SHA-256, never bcrypt: bcrypt only reads the
 * first 72 bytes, and every JWT issued to one user shares that prefix, so an
 * old token would still match the stored hash (audit finding C4).
 */
export function hashToken(token: string): string {
  return `sha256:${createHash('sha256').update(token, 'utf8').digest('hex')}`
}

export function verifyTokenHash(token: string, tokenHash: string | null | undefined): boolean {
  if (!tokenHash || !tokenHash.startsWith('sha256:')) return false
  const expected = Buffer.from(hashToken(token))
  const stored = Buffer.from(tokenHash)
  return expected.length === stored.length && timingSafeEqual(expected, stored)
}

// Pre-computed so unknown/inactive accounts spend the same bcrypt time as real ones.
const DUMMY_PASSWORD_HASH = bcrypt.hashSync(randomBytes(16).toString('hex'), 12)

export async function burnPasswordCheck(password: string): Promise<void> {
  await bcrypt.compare(password, DUMMY_PASSWORD_HASH)
}

export function signAccessToken(user: AuthUser): string {
  const payload: AccessTokenPayload = {
    sub: user.id,
    role: user.role,
    branchId: user.branchId,
    type: 'access',
  }
  return jwt.sign(payload, env.jwtAccessSecret, {
    expiresIn: ACCESS_TTL,
    algorithm: JWT_ALG,
  })
}

export function signRefreshToken(userId: string): string {
  const payload: RefreshTokenPayload = {
    sub: userId,
    type: 'refresh',
    jti: randomBytes(16).toString('hex'),
  }
  return jwt.sign(payload, env.jwtRefreshSecret, {
    expiresIn: REFRESH_TTL,
    algorithm: JWT_ALG,
  })
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const decoded = jwt.verify(token, env.jwtAccessSecret, {
    algorithms: [JWT_ALG],
  }) as AccessTokenPayload
  if (decoded.type !== 'access') {
    throw new Error('Invalid access token')
  }
  return decoded
}

export function verifyRefreshToken(token: string): RefreshTokenPayload {
  const decoded = jwt.verify(token, env.jwtRefreshSecret, {
    algorithms: [JWT_ALG],
  }) as RefreshTokenPayload
  if (decoded.type !== 'refresh') {
    throw new Error('Invalid refresh token')
  }
  return decoded
}

export function toAuthUser(doc: {
  _id: { toString(): string }
  name: string
  email: string
  phone?: string | null
  role: UserRole
  branchId?: { toString(): string } | null
  status: 'active' | 'inactive'
  permissionOverrides?: Record<string, boolean> | null
  mustChangePassword?: boolean | null
}): AuthUser {
  const permissionOverrides =
    doc.permissionOverrides && typeof doc.permissionOverrides === 'object'
      ? Object.fromEntries(
          Object.entries(doc.permissionOverrides).filter(
            ([, value]) => typeof value === 'boolean',
          ),
        )
      : {}
  return {
    id: doc._id.toString(),
    name: doc.name,
    email: doc.email,
    phone: doc.phone ?? '',
    role: doc.role,
    branchId: doc.branchId ? doc.branchId.toString() : null,
    status: doc.status,
    permissionOverrides,
    permissions: resolvePermissions(doc.role, permissionOverrides),
    mustChangePassword: Boolean(doc.mustChangePassword),
  }
}
