import {
  activateSchema,
  changePasswordSchema,
  loginRequestSchema,
  mfaLoginSchema,
  mfaSetupConfirmSchema,
  mfaSetupStartSchema,
  resetCompleteSchema,
  resetRequestSchema,
  type LoginResponse,
} from '@fk/shared'
import { Router, type Response } from 'express'
import { requestMeta } from '../auth/audit'
import { clearRefreshCookie, readCookie, REFRESH_COOKIE, setRefreshCookie } from '../auth/cookies'
import { authenticate, csrfGuard, getAuth } from '../auth/middleware'
import { ipRateLimit } from '../auth/rateLimit'
import type { AuthService, LoginOutcome, Session } from '../auth/service'
import type { TokenSigner } from '../auth/tokens'
import type { Config } from '../config'
import { AppError } from '../http/errors'
import { validate } from '../http/validate'
import type { Database } from '@fk/db'

type Deps = { config: Config; db: Database; auth: AuthService; signer: TokenSigner }

const input = <T>(res: Response) => res.locals.input as { body: T }

/** Strips the refresh token from the body and puts it in the httpOnly cookie. */
function send(res: Response, config: Config, outcome: LoginOutcome | Session): void {
  res.setHeader('Cache-Control', 'no-store')
  if (outcome.status !== 'authenticated') {
    res.json(outcome satisfies LoginResponse)
    return
  }
  const { refreshToken, refreshExpiresAt, ...body } = outcome
  setRefreshCookie(res, config, refreshToken, refreshExpiresAt)
  res.json(body satisfies LoginResponse)
}

export function authRouter(deps: Deps): Router {
  const { config, auth } = deps
  const router = Router()
  const limiter = auth.limiter

  // Everything here either signs someone in or carries the refresh cookie.
  router.use(csrfGuard(config))
  router.use(ipRateLimit(limiter, 'auth', 120, 60))

  router.post('/login', validate({ body: loginRequestSchema }), (req, res, next) => {
    auth
      .login(input<{ identifier: string; password: string }>(res).body, requestMeta(req))
      .then((outcome) => send(res, config, outcome))
      .catch(next)
  })

  router.post('/mfa/verify', validate({ body: mfaLoginSchema }), (req, res, next) => {
    auth
      .verifyMfa(input<{ challengeToken: string; code: string }>(res).body, requestMeta(req))
      .then((session) => send(res, config, session))
      .catch(next)
  })

  router.post('/mfa/setup/start', validate({ body: mfaSetupStartSchema }), (_req, res, next) => {
    auth
      .startMfaSetup(input<{ setupToken: string }>(res).body.setupToken)
      .then((setup) => {
        res.setHeader('Cache-Control', 'no-store')
        res.json(setup)
      })
      .catch(next)
  })

  router.post('/mfa/setup/confirm', validate({ body: mfaSetupConfirmSchema }), (req, res, next) => {
    auth
      .confirmMfaSetup(input<{ setupToken: string; code: string }>(res).body, requestMeta(req))
      .then((session) => send(res, config, session))
      .catch(next)
  })

  router.post('/refresh', (req, res, next) => {
    const token = readCookie(req, REFRESH_COOKIE)
    if (!token) {
      // No session at all is the normal state of a signed-out visitor, not an
      // error: 204 lets the page start signed out without a failed request (ADR-047).
      res.setHeader('Cache-Control', 'no-store')
      res.status(204).end()
      return
    }
    auth
      .refresh(token, requestMeta(req))
      .then((session) => send(res, config, session))
      .catch((err: unknown) => {
        // A refused refresh token is useless from now on: drop the cookie.
        if (err instanceof AppError && err.status === 401) clearRefreshCookie(res, config)
        next(err)
      })
  })

  router.post('/logout', (req, res, next) => {
    auth
      .logout(readCookie(req, REFRESH_COOKIE))
      .then(() => {
        clearRefreshCookie(res, config)
        res.status(204).end()
      })
      .catch(next)
  })

  router.post('/activate', validate({ body: activateSchema }), (req, res, next) => {
    auth
      .completeOneTimeLink(
        'activation',
        input<{ token: string; password: string }>(res).body,
        requestMeta(req),
      )
      .then(() => res.status(204).end())
      .catch(next)
  })

  router.post(
    '/password-reset/request',
    ipRateLimit(limiter, 'reset', 10, 3600),
    validate({ body: resetRequestSchema }),
    (req, res) => {
      auth.requestPasswordReset(
        input<{ identifier: string }>(res).body.identifier,
        requestMeta(req),
      )
      // Same answer whether or not the account exists.
      res.status(202).json({ status: 'accepted' })
    },
  )

  router.post(
    '/password-reset/complete',
    validate({ body: resetCompleteSchema }),
    (req, res, next) => {
      auth
        .completeOneTimeLink(
          'password_reset',
          input<{ token: string; password: string }>(res).body,
          requestMeta(req),
        )
        .then(() => res.status(204).end())
        .catch(next)
    },
  )

  // Authenticated (Bearer) from here on.
  const authed = authenticate(
    { db: deps.db, signer: deps.signer, revocations: auth.revocations },
    { allowPasswordChangePending: true },
  )

  router.get('/me', authed, (_req, res) => {
    const me = getAuth(res)
    res.setHeader('Cache-Control', 'no-store')
    res.json({
      id: me.user.id,
      name: me.user.name,
      role: me.user.role,
      mustChangePassword: me.user.mustChangePassword,
      permissions: me.permissions,
      branchIds: me.context.branchIds,
      customRoleId: me.user.customRoleId ?? null,
      customRoleName: me.user.customRoleName ?? null,
      scopeMode: me.context.scopeMode ?? null,
      classIds: me.context.classIds,
      requireMfa: me.user.requireMfa ?? false,
    })
  })

  router.post(
    '/change-password',
    authed,
    validate({ body: changePasswordSchema }),
    (req, res, next) => {
      const me = getAuth(res)
      auth
        .changePassword(
          me,
          input<{ currentPassword: string; newPassword: string }>(res).body,
          requestMeta(req),
        )
        .then((session) => send(res, config, session))
        .catch(next)
    },
  )

  return router
}
