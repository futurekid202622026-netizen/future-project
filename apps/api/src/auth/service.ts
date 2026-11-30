import {
  findAuthTokenByHash,
  findLoginCandidates,
  findSessionByTokenHash,
  loadTenantContext,
  withTenant,
  type Database,
  type FieldCipher,
  type LoadedContext,
  type TenantContext,
  type TenantTx,
} from '@fk/db'
import { ERROR_CODES, normalizePhone, passwordProblems, type AuthUser } from '@fk/shared'
import type { Redis } from 'ioredis'
import type { Logger } from 'pino'
import type { Config } from '../config'
import { AppError } from '../http/errors'
import type { Notifier } from '../notify'
import { auditAnonymous, auditInTx, type RequestMeta } from './audit'
import type { PasswordHasher } from './password'
import { createRateLimiter, tooManyRequests, type RateLimiter } from './rateLimit'
import { createRevocations, type Revocations } from './revocation'
import { randomRecoveryCode, randomToken, sha256Hex, type TokenSigner } from './tokens'
import { newTotpSecret, totpUri, verifyTotp } from './totp'

/** Limits are per 15 minutes unless stated. Chosen so a person who mistypes is never locked out by accident. */
const LOGIN_WINDOW = 15 * 60
const LOGIN_PAIR_LIMIT = 5 // same account from the same address
const LOGIN_ACCOUNT_LIMIT = 20 // same account from anywhere (a distributed guess)
const LOGIN_IP_LIMIT = 30 // one address against any account
const MFA_WINDOW = 10 * 60
const MFA_LIMIT = 5
const PASSWORD_WINDOW = 15 * 60
const PASSWORD_LIMIT = 5
const RESET_WINDOW = 60 * 60
const RESET_ACCOUNT_LIMIT = 3
const CHALLENGE_TTL = 5 * 60
const SETUP_TTL = 15 * 60
const ACTIVATION_TTL_MS = 72 * 3_600_000
const RESET_TTL_MS = 60 * 60_000
const RECOVERY_CODE_COUNT = 10

/** Who is performing an action: the verified identity from `authenticate` (or a freshly loaded one). */
export type Actor = { context: TenantContext; user: { id: string } }

export type Session = {
  status: 'authenticated'
  accessToken: string
  expiresIn: number
  user: AuthUser
  recoveryCodes?: string[]
  /** Never sent in the body: the route moves it into the httpOnly cookie. */
  refreshToken: string
  refreshExpiresAt: Date
}

export type LoginOutcome =
  | Session
  | { status: 'mfa_required'; challengeToken: string }
  | { status: 'mfa_setup_required'; setupToken: string }

export type AuthDeps = {
  config: Config
  logger: Logger
  db: Database
  redis: Redis
  hasher: PasswordHasher
  signer: TokenSigner
  cipher: FieldCipher
  notifier: Notifier
}

const invalidCredentials = () =>
  new AppError(401, ERROR_CODES.UNAUTHENTICATED, 'Invalid email/phone or password')
const invalidCode = () =>
  new AppError(401, ERROR_CODES.UNAUTHENTICATED, 'Invalid verification code')
const invalidLink = () =>
  new AppError(400, ERROR_CODES.VALIDATION_FAILED, 'This link is invalid or has expired')
const unauthenticated = () =>
  new AppError(401, ERROR_CODES.UNAUTHENTICATED, 'Authentication required')

function passwordError(path: string, problems: string[]): AppError {
  return new AppError(
    400,
    ERROR_CODES.VALIDATION_FAILED,
    'Password does not meet the requirements',
    problems.map((message) => ({ path, message })),
  )
}

function normalizeIdentifier(raw: string): string {
  const value = raw.trim().toLowerCase()
  return value.includes('@') ? value : (normalizePhone(value) ?? value)
}

export function createAuthService(deps: AuthDeps) {
  const { config, db, logger, hasher, signer, cipher, notifier } = deps
  const prefix = config.REDIS_KEY_PREFIX
  const limiter: RateLimiter = createRateLimiter(deps.redis, prefix)
  const revocations: Revocations = createRevocations(
    deps.redis,
    prefix,
    config.ACCESS_TOKEN_TTL_SECONDS,
  )
  const pending = new Set<Promise<unknown>>()
  const baseUrl = config.PUBLIC_BASE_URL ?? 'http://localhost:3000'

  /** The DB commit is authoritative; cache failure cannot turn a consumed reset into an apparent failure. */
  async function cacheRevocations(familyIds: readonly string[]): Promise<void> {
    try {
      await revocations.revokeFamilies(familyIds)
    } catch {
      logger.warn(
        { familyCount: familyIds.length },
        'session revocation markers unavailable; database revocation remains authoritative',
      )
    }
  }

  const permissionsOf = (loaded: LoadedContext) => loaded.context.permissions ?? []

  async function hashTemporaryPassword(
    password: string,
    personal: readonly string[],
  ): Promise<string> {
    const problems = passwordProblems(password, personal)
    if (problems.length) throw passwordError('temporaryPassword', problems)
    return hasher.hash(password)
  }

  const authUser = (loaded: LoadedContext): AuthUser => ({
    id: loaded.user.id,
    name: loaded.user.name,
    role: loaded.user.role,
    customRoleId: loaded.user.customRoleId,
    customRoleName: loaded.user.customRoleName,
    requireMfa: loaded.user.requireMfa,
    mustChangePassword: loaded.user.mustChangePassword,
    permissions: [...permissionsOf(loaded)],
  })

  /** Ends every open session of a user inside `tx`; the caller marks the families revoked in Redis after commit. */
  async function revokeAllInTx(tx: TenantTx, userId: string, reason: string): Promise<string[]> {
    const result = await tx.query<{ family_id: string }>(
      `UPDATE sessions SET revoked_at = now(), revoked_reason = $2
        WHERE user_id = $1 AND revoked_at IS NULL AND family_expires_at > now()
        RETURNING family_id`,
      [userId, reason],
    )
    return [...new Set(result.rows.map((row) => row.family_id))]
  }

  async function issue(
    loaded: LoadedContext,
    meta: RequestMeta,
    options: {
      mfaVerified: boolean
      family?: { id: string; expiresAt: Date }
      audit?: string
      recoveryCodes?: string[]
    },
  ): Promise<Session> {
    const now = Date.now()
    const refreshToken = randomToken()
    const result = await withTenant(db, loaded.context, async (tx) => {
      const family =
        options.family ??
        ({
          id: (await tx.query<{ id: string }>('SELECT app.uuid_v7() AS id')).rows[0]!.id,
          expiresAt: new Date(now + config.SESSION_MAX_DAYS * 86_400_000),
        } as const)
      const expiresAt = new Date(
        Math.min(now + config.REFRESH_TOKEN_TTL_DAYS * 86_400_000, family.expiresAt.getTime()),
      )
      await tx.query(
        `INSERT INTO sessions
           (organization_id, user_id, family_id, token_hash, expires_at, family_expires_at, ip, user_agent, mfa_verified)
         VALUES ($1, $2, $3, $4, $5, $6, $7::inet, $8, $9)`,
        [
          loaded.context.orgId,
          loaded.user.id,
          family.id,
          sha256Hex(refreshToken),
          expiresAt,
          family.expiresAt,
          meta.ip,
          meta.userAgent,
          options.mfaVerified,
        ],
      )
      if (options.audit) {
        await tx.query('UPDATE users SET last_login_at = now() WHERE id = $1', [loaded.user.id])
        await auditInTx(
          tx,
          loaded.context,
          { action: options.audit, entity: 'user', entityId: loaded.user.id },
          meta,
        )
      }
      return { familyId: family.id, expiresAt }
    })
    const accessToken = await signer.sign(
      'access',
      { userId: loaded.user.id, familyId: result.familyId },
      config.ACCESS_TOKEN_TTL_SECONDS,
    )
    return {
      status: 'authenticated',
      accessToken,
      expiresIn: config.ACCESS_TOKEN_TTL_SECONDS,
      user: authUser(loaded),
      ...(options.recoveryCodes ? { recoveryCodes: options.recoveryCodes } : {}),
      refreshToken,
      refreshExpiresAt: result.expiresAt,
    }
  }

  async function failLogin(
    identifierKey: string,
    ip: string | null,
    candidate: { id: string; organizationId: string } | undefined,
    reason: string,
    meta: RequestMeta,
  ): Promise<void> {
    const address = ip ?? 'unknown'
    const [pair] = await Promise.all([
      limiter.hit(`login:pair:${identifierKey}:${address}`, LOGIN_WINDOW),
      limiter.hit(`login:acct:${identifierKey}`, LOGIN_WINDOW),
      limiter.hit(`login:ip:${address}`, LOGIN_WINDOW),
    ])
    if (!candidate) {
      logger.warn({ ip, reason }, 'login failed for unknown identifier')
      return
    }
    await auditAnonymous(
      db,
      logger,
      candidate.organizationId,
      {
        action: pair.count === LOGIN_PAIR_LIMIT ? 'auth.login_locked' : 'auth.login_failed',
        entity: 'user',
        entityId: candidate.id,
        after: { reason },
      },
      meta,
    )
  }

  /** Reads the second-factor row (if any) of a loaded user. */
  async function totpState(loaded: LoadedContext) {
    return withTenant(db, loaded.context, async (tx) => {
      const row = (
        await tx.query<{ confirmed_at: Date | null }>(
          'SELECT confirmed_at FROM user_totp WHERE user_id = $1',
          [loaded.user.id],
        )
      ).rows[0]
      return { enrolled: Boolean(row?.confirmed_at) }
    })
  }

  async function guardMfa(userId: string): Promise<void> {
    const state = await limiter.peek(`mfa:${userId}`)
    if (state.count >= MFA_LIMIT) throw tooManyRequests(state.retryAfterSeconds)
  }

  async function loadOrFail(userId: string): Promise<LoadedContext> {
    const loaded = await loadTenantContext(db, userId)
    if (!loaded) throw unauthenticated()
    return loaded
  }

  const service = {
    revocations,
    limiter,

    /** Resolves when every background task (e.g. reset e-mails) has finished; used by tests and graceful shutdown. */
    async idle(): Promise<void> {
      await Promise.allSettled([...pending])
    },

    async login(
      input: { identifier: string; password: string },
      meta: RequestMeta,
    ): Promise<LoginOutcome> {
      const identifier = normalizeIdentifier(input.identifier)
      const key = sha256Hex(identifier)
      const address = meta.ip ?? 'unknown'

      const [pair, account, ip] = await Promise.all([
        limiter.peek(`login:pair:${key}:${address}`),
        limiter.peek(`login:acct:${key}`),
        limiter.peek(`login:ip:${address}`),
      ])
      if (
        pair.count >= LOGIN_PAIR_LIMIT ||
        account.count >= LOGIN_ACCOUNT_LIMIT ||
        ip.count >= LOGIN_IP_LIMIT
      ) {
        throw tooManyRequests(Math.max(pair.retryAfterSeconds, account.retryAfterSeconds))
      }

      const candidates = await findLoginCandidates(db, identifier)
      // An identifier that matches two accounts is refused like a wrong password (finding M2).
      const candidate = candidates.length === 1 ? candidates[0] : undefined
      const usable = candidate && candidate.status === 'active' ? candidate : undefined
      const ok = await hasher.verify(usable?.passwordHash ?? null, input.password)
      if (!ok || !usable) {
        await failLogin(key, meta.ip, candidate, usable ? 'bad_password' : 'unusable_account', meta)
        throw invalidCredentials()
      }

      await limiter.reset(`login:pair:${key}:${address}`)
      const loaded = await loadOrFail(usable.id)

      if (usable.passwordHash && hasher.needsRehash(usable.passwordHash)) {
        const upgraded = await hasher.hash(input.password)
        await withTenant(db, loaded.context, (tx) =>
          tx.query('UPDATE users SET password_hash = $2 WHERE id = $1', [usable.id, upgraded]),
        )
      }

      const { enrolled } = await totpState(loaded)
      if (enrolled) {
        return {
          status: 'mfa_required',
          challengeToken: await signer.sign('mfa_challenge', { userId: usable.id }, CHALLENGE_TTL),
        }
      }
      if (loaded.user.requireMfa) {
        return {
          status: 'mfa_setup_required',
          setupToken: await signer.sign('mfa_setup', { userId: usable.id }, SETUP_TTL),
        }
      }
      return issue(loaded, meta, { mfaVerified: false, audit: 'auth.login' })
    },

    async verifyMfa(
      input: { challengeToken: string; code: string },
      meta: RequestMeta,
    ): Promise<Session> {
      const claims = await signer.verify('mfa_challenge', input.challengeToken)
      if (!claims) throw unauthenticated()
      await guardMfa(claims.userId)
      const loaded = await loadOrFail(claims.userId)
      const code = input.code.trim().toLowerCase()

      const accepted = await withTenant(db, loaded.context, async (tx) => {
        const row = (
          await tx.query<{ secret_encrypted: string; last_step: string | null }>(
            `SELECT secret_encrypted, last_step FROM user_totp
              WHERE user_id = $1 AND confirmed_at IS NOT NULL FOR UPDATE`,
            [loaded.user.id],
          )
        ).rows[0]
        if (!row) return false
        if (/^\d{6}$/.test(code)) {
          const secret = cipher.decrypt(row.secret_encrypted, `user_totp:${loaded.user.id}`)
          const match = verifyTotp(secret, code)
          // A code is single-use: the step must be newer than the last accepted one (replay).
          if (!match || (row.last_step !== null && match.step <= Number(row.last_step)))
            return false
          await tx.query('UPDATE user_totp SET last_step = $2 WHERE user_id = $1', [
            loaded.user.id,
            match.step,
          ])
          return true
        }
        const used = await tx.query(
          `UPDATE user_recovery_codes SET used_at = now()
            WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL`,
          [loaded.user.id, sha256Hex(code)],
        )
        if ((used.rowCount ?? 0) === 1) {
          await auditInTx(
            tx,
            loaded.context,
            { action: 'auth.recovery_code_used', entity: 'user', entityId: loaded.user.id },
            meta,
          )
          return true
        }
        return false
      })

      if (!accepted) {
        await limiter.hit(`mfa:${claims.userId}`, MFA_WINDOW)
        await withTenant(db, loaded.context, (tx) =>
          auditInTx(
            tx,
            loaded.context,
            { action: 'auth.mfa_failed', entity: 'user', entityId: loaded.user.id },
            meta,
          ),
        )
        throw invalidCode()
      }
      await limiter.reset(`mfa:${claims.userId}`)
      return issue(loaded, meta, { mfaVerified: true, audit: 'auth.login' })
    },

    async startMfaSetup(setupToken: string): Promise<{ secret: string; otpauthUri: string }> {
      const claims = await signer.verify('mfa_setup', setupToken)
      if (!claims) throw unauthenticated()
      const loaded = await loadOrFail(claims.userId)
      const aad = `user_totp:${loaded.user.id}`
      // Idempotent: the first secret created for this enrolment is kept and returned to every
      // later call (a double request or a second tab must never show a QR code that is not the one stored).
      const { secret, label } = await withTenant(db, loaded.context, async (tx) => {
        await tx.query(
          `INSERT INTO user_totp (organization_id, user_id, secret_encrypted)
           VALUES ($1, $2, $3)
           ON CONFLICT (user_id) DO NOTHING`,
          [loaded.context.orgId, loaded.user.id, cipher.encrypt(newTotpSecret(), aad)],
        )
        const row = (
          await tx.query<{ secret_encrypted: string; confirmed_at: Date | null }>(
            'SELECT secret_encrypted, confirmed_at FROM user_totp WHERE user_id = $1',
            [loaded.user.id],
          )
        ).rows[0]
        if (!row || row.confirmed_at) {
          throw new AppError(
            409,
            ERROR_CODES.CONFLICT,
            'Two-factor authentication is already set up',
          )
        }
        const me = await tx.query<{ email: string | null; phone_e164: string | null }>(
          'SELECT email, phone_e164 FROM users WHERE id = $1',
          [loaded.user.id],
        )
        return {
          secret: cipher.decrypt(row.secret_encrypted, aad),
          label: me.rows[0]?.email ?? me.rows[0]?.phone_e164 ?? loaded.user.name,
        }
      })
      return { secret, otpauthUri: totpUri(secret, label) }
    },

    async confirmMfaSetup(
      input: { setupToken: string; code: string },
      meta: RequestMeta,
    ): Promise<Session> {
      const claims = await signer.verify('mfa_setup', input.setupToken)
      if (!claims) throw unauthenticated()
      await guardMfa(claims.userId)
      const loaded = await loadOrFail(claims.userId)
      const recoveryCodes = Array.from({ length: RECOVERY_CODE_COUNT }, randomRecoveryCode)

      const accepted = await withTenant(db, loaded.context, async (tx) => {
        const row = (
          await tx.query<{ secret_encrypted: string }>(
            `SELECT secret_encrypted FROM user_totp
              WHERE user_id = $1 AND confirmed_at IS NULL FOR UPDATE`,
            [loaded.user.id],
          )
        ).rows[0]
        if (!row) return false
        const match = verifyTotp(
          cipher.decrypt(row.secret_encrypted, `user_totp:${loaded.user.id}`),
          input.code,
        )
        if (!match) return false
        await tx.query(
          'UPDATE user_totp SET confirmed_at = now(), last_step = $2 WHERE user_id = $1',
          [loaded.user.id, match.step],
        )
        await tx.query('DELETE FROM user_recovery_codes WHERE user_id = $1', [loaded.user.id])
        for (const code of recoveryCodes) {
          await tx.query(
            'INSERT INTO user_recovery_codes (organization_id, user_id, code_hash) VALUES ($1, $2, $3)',
            [loaded.context.orgId, loaded.user.id, sha256Hex(code)],
          )
        }
        await auditInTx(
          tx,
          loaded.context,
          { action: 'auth.mfa_enrolled', entity: 'user', entityId: loaded.user.id },
          meta,
        )
        return true
      })
      if (!accepted) {
        await limiter.hit(`mfa:${claims.userId}`, MFA_WINDOW)
        throw invalidCode()
      }
      await limiter.reset(`mfa:${claims.userId}`)
      return issue(loaded, meta, { mfaVerified: true, audit: 'auth.login', recoveryCodes })
    },

    /**
     * Rotates a refresh token. A token that was already rotated is a replay (stolen
     * or duplicated): the whole family is ended and the person must sign in again.
     */
    async refresh(rawToken: string, meta: RequestMeta): Promise<Session> {
      const found = await findSessionByTokenHash(db, sha256Hex(rawToken))
      if (!found) throw unauthenticated()
      const now = new Date()
      const loaded = await loadTenantContext(db, found.userId, found.familyId)

      if (found.rotatedAt && !found.revokedAt) {
        const families = await endFamily(found.familyId, found.userId, 'refresh_token_reuse')
        await cacheRevocations(families)
        if (loaded) {
          await withTenant(db, loaded.context, (tx) =>
            auditInTx(
              tx,
              loaded.context,
              { action: 'auth.refresh_reuse_detected', entity: 'user', entityId: found.userId },
              meta,
            ),
          )
        }
        throw unauthenticated()
      }
      if (found.revokedAt || found.expiresAt <= now || found.familyExpiresAt <= now)
        throw unauthenticated()
      if (!loaded) {
        await cacheRevocations([found.familyId])
        throw unauthenticated()
      }

      if (loaded.user.requireMfa && !found.mfaVerified) {
        const families = await endFamily(found.familyId, found.userId, 'role_requires_mfa')
        await cacheRevocations(families)
        throw unauthenticated()
      }

      const claimed = await withTenant(db, loaded.context, async (tx) => {
        const result = await tx.query(
          'UPDATE sessions SET rotated_at = now() WHERE id = $1 AND rotated_at IS NULL AND revoked_at IS NULL',
          [found.id],
        )
        return (result.rowCount ?? 0) === 1
      })
      // Lost a race with a parallel refresh of the same token: refuse this one.
      if (!claimed) throw unauthenticated()
      return issue(loaded, meta, {
        mfaVerified: found.mfaVerified,
        family: { id: found.familyId, expiresAt: found.familyExpiresAt },
      })
    },

    async logout(rawToken: string | null): Promise<void> {
      if (!rawToken) return
      const found = await findSessionByTokenHash(db, sha256Hex(rawToken))
      if (!found) return
      const families = await endFamily(found.familyId, found.userId, 'logout')
      await cacheRevocations(families.length ? families : [found.familyId])
    },

    async changePassword(
      actor: Actor,
      input: { currentPassword: string; newPassword: string },
      meta: RequestMeta,
    ): Promise<Session> {
      const state = await limiter.peek(`password:${actor.user.id}`)
      if (state.count >= PASSWORD_LIMIT) throw tooManyRequests(state.retryAfterSeconds)

      const account = await withTenant(db, actor.context, async (tx) => {
        const row = (
          await tx.query<{
            password_hash: string | null
            email: string | null
            phone_e164: string | null
            name: string
          }>('SELECT password_hash, email, phone_e164, name FROM users WHERE id = $1', [
            actor.user.id,
          ])
        ).rows[0]
        return row
      })
      if (!account) throw unauthenticated()
      // A new account that has no password yet has nothing to confirm (it arrived through an activation link).
      const confirmed = account.password_hash
        ? await hasher.verify(account.password_hash, input.currentPassword)
        : false
      if (!confirmed) {
        await limiter.hit(`password:${actor.user.id}`, PASSWORD_WINDOW)
        throw new AppError(400, ERROR_CODES.VALIDATION_FAILED, 'Current password is incorrect', [
          { path: 'currentPassword', message: 'incorrect' },
        ])
      }
      const problems: string[] = passwordProblems(input.newPassword, [
        account.email ?? '',
        account.phone_e164 ?? '',
        account.name,
      ])
      if (input.newPassword === input.currentPassword) problems.push('same_as_current')
      if (problems.length) throw passwordError('newPassword', problems)

      const hash = await hasher.hash(input.newPassword)
      const families = await withTenant(db, actor.context, async (tx) => {
        await tx.query(
          `UPDATE users SET password_hash = $2, password_changed_at = now(), must_change_password = false
            WHERE id = $1`,
          [actor.user.id, hash],
        )
        const ended = await revokeAllInTx(tx, actor.user.id, 'password_changed')
        await auditInTx(
          tx,
          actor.context,
          { action: 'auth.password_changed', entity: 'user', entityId: actor.user.id },
          meta,
        )
        return ended
      })
      await limiter.reset(`password:${actor.user.id}`)
      await cacheRevocations(families)
      const fresh = await loadOrFail(actor.user.id)
      return issue(fresh, meta, { mfaVerified: true })
    },

    /** Ends all sessions of a person (deactivation, forced sign-out). The caller's role decides, in the database, whose. */
    async revokeUserSessions(actor: Actor, userId: string, reason: string): Promise<number> {
      const families = await withTenant(db, actor.context, (tx) =>
        revokeAllInTx(tx, userId, reason),
      )
      await cacheRevocations(families)
      return families.length
    },

    /** Only internal creation code receives a hash; plaintext never enters a DTO or audit event. */
    hashTemporaryPassword,

    async setTemporaryPassword(
      actor: Actor,
      userId: string,
      password: string,
      meta: RequestMeta,
    ): Promise<void> {
      if (actor.user.id === userId)
        throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Use change password for your own account')
      const families = await withTenant(db, actor.context, async (tx) => {
        const account = (
          await tx.query<{ name: string; email: string | null; phone_e164: string | null }>(
            `SELECT name, email, phone_e164 FROM users
             WHERE id = $1 AND deleted_at IS NULL AND role <> 'parent' FOR UPDATE`,
            [userId],
          )
        ).rows[0]
        if (!account) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'User not found')
        const hash = await hashTemporaryPassword(password, [
          account.name,
          account.email ?? '',
          account.phone_e164 ?? '',
        ])
        await tx.query(
          `UPDATE users SET password_hash = $2, password_changed_at = now(), must_change_password = true
           WHERE id = $1`,
          [userId, hash],
        )
        await tx.query(
          'UPDATE auth_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL',
          [userId],
        )
        const ended = await revokeAllInTx(tx, userId, 'temporary_password_set')
        await auditInTx(
          tx,
          actor.context,
          {
            action: 'user.temporary_password_set',
            entity: 'user',
            entityId: userId,
            after: { forceChangeOnLogin: true },
          },
          meta,
        )
        return ended
      })
      await cacheRevocations(families)
    },

    /** Sets the password from an activation or reset link. The link is single-use. */
    async completeOneTimeLink(
      purpose: 'activation' | 'password_reset',
      input: { token: string; password: string },
      meta: RequestMeta,
    ): Promise<void> {
      const record = await findAuthTokenByHash(db, sha256Hex(input.token))
      if (
        !record ||
        record.purpose !== purpose ||
        record.usedAt ||
        record.expiresAt <= new Date()
      ) {
        throw invalidLink()
      }
      const loaded = await loadTenantContext(db, record.userId)
      if (!loaded) throw invalidLink()

      const account = await withTenant(
        db,
        loaded.context,
        async (tx) =>
          (
            await tx.query<{ email: string | null; phone_e164: string | null; name: string }>(
              'SELECT email, phone_e164, name FROM users WHERE id = $1',
              [loaded.user.id],
            )
          ).rows[0],
      )
      if (!account) throw invalidLink()
      const problems = passwordProblems(input.password, [
        account.email ?? '',
        account.phone_e164 ?? '',
        account.name,
      ])
      if (problems.length) throw passwordError('password', problems)

      const hash = await hasher.hash(input.password)
      const families = await withTenant(db, loaded.context, async (tx) => {
        const claimed = await tx.query(
          'UPDATE auth_tokens SET used_at = now() WHERE id = $1 AND used_at IS NULL AND expires_at > now()',
          [record.id],
        )
        if ((claimed.rowCount ?? 0) !== 1) throw invalidLink()
        // Any other open link of this person dies with this one.
        await tx.query(
          'UPDATE auth_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL',
          [loaded.user.id],
        )
        await tx.query(
          `UPDATE users SET password_hash = $2, password_changed_at = now(), must_change_password = false
            WHERE id = $1`,
          [loaded.user.id, hash],
        )
        const ended = await revokeAllInTx(tx, loaded.user.id, purpose)
        await auditInTx(
          tx,
          loaded.context,
          {
            action: purpose === 'activation' ? 'auth.account_activated' : 'auth.password_reset',
            entity: 'user',
            entityId: loaded.user.id,
          },
          meta,
        )
        return ended
      })
      await cacheRevocations(families)
    },

    /**
     * Always answers the same way. The work happens after the response so that
     * neither the content nor the timing reveals whether the account exists.
     */
    requestPasswordReset(identifierRaw: string, meta: RequestMeta): void {
      const task = (async () => {
        const identifier = normalizeIdentifier(identifierRaw)
        const key = sha256Hex(identifier)
        const attempts = await limiter.hit(`reset:acct:${key}`, RESET_WINDOW)
        if (attempts.count > RESET_ACCOUNT_LIMIT) return
        const candidates = await findLoginCandidates(db, identifier)
        const candidate = candidates.length === 1 ? candidates[0] : undefined
        if (!candidate || candidate.status !== 'active' || !candidate.passwordHash) return
        const loaded = await loadTenantContext(db, candidate.id)
        if (!loaded) return
        await service.issueLink(loaded, loaded.user.id, 'password_reset', meta)
      })().catch((err) => logger.error({ err }, 'password reset request failed'))
      pending.add(task)
      void task.finally(() => pending.delete(task))
    },

    /**
     * Creates and delivers an activation / reset link for `targetUserId`, acting as
     * `actor`. The database decides whether the actor may do it for that account
     * (admin: anyone; branch manager: their staff and parents; anyone: their own reset).
     */
    async issueLink(
      actor: Actor,
      targetUserId: string,
      kind: 'activation' | 'password_reset',
      meta: RequestMeta,
    ): Promise<{ expiresAt: Date; delivery: 'queued' | 'manual' }> {
      const raw = randomToken()
      const expiresAt = new Date(
        Date.now() + (kind === 'activation' ? ACTIVATION_TTL_MS : RESET_TTL_MS),
      )
      const email = await withTenant(db, actor.context, async (tx) => {
        await tx.query(
          `UPDATE auth_tokens SET used_at = now()
            WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL`,
          [targetUserId, kind],
        )
        await tx.query(
          `INSERT INTO auth_tokens (organization_id, user_id, purpose, token_hash, expires_at)
           VALUES ($1, $2, $3, $4, $5)`,
          [actor.context.orgId, targetUserId, kind, sha256Hex(raw), expiresAt],
        )
        await auditInTx(
          tx,
          actor.context,
          {
            action:
              kind === 'activation' ? 'auth.activation_link_issued' : 'auth.reset_link_issued',
            entity: 'user',
            entityId: targetUserId,
          },
          meta,
        )
        const recipient = await tx.query<{ email: string | null }>(
          'SELECT email FROM users WHERE id = $1',
          [targetUserId],
        )
        return recipient.rows[0]?.email ?? null
      })
      const path = kind === 'activation' ? 'activate' : 'reset-password'
      const delivery = await notifier.sendOneTimeLink({
        kind,
        userId: targetUserId,
        organizationId: actor.context.orgId,
        email,
        url: `${baseUrl}/${path}?token=${raw}`,
        expiresAt,
      })
      return { expiresAt, delivery }
    },
  }

  /** Ends one family (and returns it) without needing a signed-in actor: the cookie holder owns it. */
  async function endFamily(familyId: string, userId: string, reason: string): Promise<string[]> {
    const loaded = await loadTenantContext(db, userId)
    if (!loaded) return [familyId]
    await withTenant(db, loaded.context, (tx) =>
      tx.query(
        `UPDATE sessions SET revoked_at = now(), revoked_reason = $2
          WHERE family_id = $1 AND revoked_at IS NULL`,
        [familyId, reason],
      ),
    )
    return [familyId]
  }

  return service
}

export type AuthService = ReturnType<typeof createAuthService>
