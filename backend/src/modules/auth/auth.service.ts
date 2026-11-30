import crypto from 'node:crypto'
import { z } from 'zod'
import { env } from '../../config/env.js'
import { User } from '../users/user.model.js'
import { HttpError } from '../users/user.types.js'
import {
  burnPasswordCheck,
  hashPassword,
  hashToken,
  signAccessToken,
  signRefreshToken,
  toAuthUser,
  verifyPassword,
  verifyRefreshToken,
  verifyTokenHash,
} from './auth.tokens.js'

export const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'Email or phone is required').max(200),
  password: z.string().min(1, 'Password is required').max(200),
})

const INVALID_CREDENTIALS = 'Invalid credentials'

/**
 * Unknown account, wrong password and inactive account all return the same 401
 * and all pay for one bcrypt comparison, so responses do not reveal which
 * accounts exist (audit finding M2). A phone shared by several accounts is
 * treated as ambiguous and rejected rather than logging into an arbitrary one.
 */
export async function login(identifier: string, password: string) {
  const normalized = identifier.trim().toLowerCase()
  const phoneCandidate = identifier.trim()

  const candidates = await User.find({
    $or: [{ email: normalized }, { phone: phoneCandidate }],
  })
    .select('+passwordHash +refreshTokenHash')
    .limit(3)

  const byEmail = candidates.find((candidate) => candidate.email === normalized)
  const byPhone = candidates.filter((candidate) => candidate.phone === phoneCandidate)
  const user = byEmail ?? (byPhone.length === 1 ? byPhone[0] : undefined)

  if (!user) {
    await burnPasswordCheck(password)
    throw new HttpError(401, INVALID_CREDENTIALS)
  }

  const valid = await verifyPassword(password, user.passwordHash)
  if (!valid || user.status !== 'active') {
    throw new HttpError(401, INVALID_CREDENTIALS)
  }

  const authUser = toAuthUser(user)
  const accessToken = signAccessToken(authUser)
  const refreshToken = signRefreshToken(authUser.id)

  user.refreshTokenHash = hashToken(refreshToken)
  await user.save()

  return { user: authUser, accessToken, refreshToken }
}

export async function refresh(refreshToken: string) {
  let payload
  try {
    payload = verifyRefreshToken(refreshToken)
  } catch {
    throw new HttpError(401, 'Invalid refresh token')
  }

  const user = await User.findById(payload.sub).select('+refreshTokenHash')
  if (!user || user.status !== 'active') {
    throw new HttpError(401, 'Invalid refresh token')
  }

  if (!verifyTokenHash(refreshToken, user.refreshTokenHash)) {
    // A valid-but-superseded token was presented: treat as possible theft and
    // revoke the current session too.
    user.refreshTokenHash = null
    await user.save()
    throw new HttpError(401, 'Invalid refresh token')
  }

  const authUser = toAuthUser(user)
  const accessToken = signAccessToken(authUser)
  const nextRefresh = signRefreshToken(authUser.id)
  user.refreshTokenHash = hashToken(nextRefresh)
  await user.save()

  return { user: authUser, accessToken, refreshToken: nextRefresh }
}

export async function logout(userId: string) {
  await User.findByIdAndUpdate(userId, { refreshTokenHash: null })
}

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: z.string().min(8, 'Password must be at least 8 characters').max(200),
})

export async function changePassword(
  userId: string,
  currentPassword: string,
  newPassword: string,
) {
  const user = await User.findById(userId).select('+passwordHash +refreshTokenHash')
  if (!user || user.status !== 'active') {
    throw new HttpError(401, 'Authentication required')
  }

  const valid = await verifyPassword(currentPassword, user.passwordHash)
  if (!valid) {
    throw new HttpError(400, 'Current password is incorrect')
  }
  if (currentPassword === newPassword) {
    throw new HttpError(400, 'New password must differ from the current password')
  }

  user.passwordHash = await hashPassword(newPassword)
  user.refreshTokenHash = null
  user.mustChangePassword = false
  await user.save()
}

/**
 * Local development only: creates the first super admin from explicit
 * SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD. There is no default password and it
 * never runs outside APP_ENV=local. Production uses the create-super-admin CLI.
 */
export async function ensureSuperAdminSeed() {
  if (!env.isDev) return
  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase()
  const password = process.env.SEED_ADMIN_PASSWORD
  if (!email || !password) return

  const count = await User.countDocuments()
  if (count > 0) return

  await User.create({
    name: process.env.SEED_ADMIN_NAME ?? 'مدير النظام',
    email,
    phone: '',
    passwordHash: await hashPassword(password),
    role: 'super_admin',
    branchId: null,
    status: 'active',
  })
  console.log(`[seed] Local super admin created: ${email}`)
}

/**
 * Creates a super admin with a random one-time password that must be changed at
 * first login. Used by `npm run create-super-admin`.
 */
export async function createSuperAdmin(email: string, name: string) {
  const normalized = email.trim().toLowerCase()
  if (!z.string().email().safeParse(normalized).success) {
    throw new Error('A valid email is required')
  }
  if (await User.exists({ email: normalized })) {
    throw new Error('A user with this email already exists')
  }
  const oneTimePassword = crypto.randomBytes(18).toString('base64url')
  await User.create({
    name,
    email: normalized,
    phone: '',
    passwordHash: await hashPassword(oneTimePassword),
    role: 'super_admin',
    branchId: null,
    status: 'active',
    mustChangePassword: true,
  })
  return { email: normalized, oneTimePassword }
}
