import {
  createFieldCipher,
  fieldCipherOptionsFromEnv,
  type Database,
  type FieldCipher,
} from '@fk/db'
import { createFsStorage, createS3Storage, type ObjectStorage } from '@fk/files'
import * as Sentry from '@sentry/node'
import express, { Router, type Express } from 'express'
import helmet from 'helmet'
import type { Redis } from 'ioredis'
import type { Logger } from 'pino'
import { pinoHttp } from 'pino-http'
import type { Config } from './config'
import { errorHandler, notFound } from './http/errors'
import { genRequestId, maskUrl } from './http/requestId'
import { createPasswordHasher } from './auth/password'
import { createAuthService, type AuthService } from './auth/service'
import { createTokenSigner } from './auth/tokens'
import { createFileQueue, type FileQueue } from './files/queue'
import { createFileSigner } from './files/signing'
import {
  createLogNotifier,
  createNotificationQueue,
  createQueuedNotifier,
  type Notifier,
} from './notify'
import { registerModules } from './modules'
import { authRouter } from './routes/auth'
import { healthRouter } from './routes/health'
import { ipRateLimit } from './auth/rateLimit'

export type AppDeps = {
  config: Config
  logger: Logger
  db: Database
  redis: Redis
  /** Account link delivery; manual mode retains test links only in memory and never logs them. */
  notifier?: Notifier
  /** Private file storage and the scan queue. Tests substitute local, in-memory versions. */
  storage?: ObjectStorage
  fileQueue?: FileQueue
}

/** What feature routers need; created once per app. */
export type Services = {
  auth: AuthService
  signer: ReturnType<typeof createTokenSigner>
  cipher: FieldCipher
  storage: ObjectStorage
  fileQueue: FileQueue
  fileSigner: ReturnType<typeof createFileSigner>
  /** Releases background connections (queue); call on shutdown. */
  close: () => Promise<void>
}

export type AppOptions = {
  /** Mounts feature routers under /api (modules arrive in Phase 3; tests use it too). */
  mount?: (api: Router, services: Services) => void
  /** Reuse services created earlier (the server keeps them to close on shutdown). */
  services?: Services
}

export function createServices(deps: AppDeps): Services {
  const { config } = deps
  const signer = createTokenSigner(config.JWT_ACCESS_SECRET)
  const cipher = createFieldCipher(fieldCipherOptionsFromEnv(config))
  const notifier =
    deps.notifier ??
    (config.EMAIL_DELIVERY === 'smtp'
      ? createQueuedNotifier({
          queue: createNotificationQueue(config.REDIS_URL, config.REDIS_KEY_PREFIX),
          cipher,
          logger: deps.logger,
        })
      : createLogNotifier(deps.logger, config.APP_ENV === 'test'))
  const auth = createAuthService({
    config,
    logger: deps.logger,
    db: deps.db,
    redis: deps.redis,
    hasher: createPasswordHasher({
      memoryKib: config.ARGON2_MEMORY_KIB,
      timeCost: config.ARGON2_TIME_COST,
      concurrency: config.ARGON2_CONCURRENCY,
    }),
    signer,
    cipher,
    notifier,
  })
  const storage =
    deps.storage ??
    (config.FILE_STORAGE === 's3'
      ? createS3Storage({
          bucket: config.S3_BUCKET!,
          region: config.S3_REGION,
          accessKeyId: config.S3_ACCESS_KEY_ID!,
          secretAccessKey: config.S3_SECRET_ACCESS_KEY!,
          endpoint: config.S3_ENDPOINT,
        })
      : createFsStorage(config.FILE_STORAGE_DIR))
  const fileQueue = deps.fileQueue ?? createFileQueue(config.REDIS_URL, config.REDIS_KEY_PREFIX)
  return {
    auth,
    signer,
    cipher,
    storage,
    fileQueue,
    fileSigner: createFileSigner(config.JWT_ACCESS_SECRET),
    close: async () => {
      await Promise.all([fileQueue.close(), notifier.close?.()])
    },
  }
}

export function createApp(deps: AppDeps, options: AppOptions = {}): Express {
  const app = express()
  const { config } = deps
  const services = options.services ?? createServices(deps)
  const { auth, signer } = services

  app.disable('x-powered-by')
  app.set('trust proxy', deps.config.TRUST_PROXY_HOPS)

  app.use(
    pinoHttp({
      logger: deps.logger,
      genReqId: genRequestId,
      serializers: {
        req: (req: { url?: string }) => ({ ...req, url: maskUrl(req.url) }),
      },
      autoLogging: { ignore: (req) => req.url?.startsWith('/api/health') ?? false },
      customLogLevel: (_req, res, err) =>
        err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
    }),
  )

  // The API only serves JSON: nothing may be framed, scripted or embedded.
  const helmetFn: any = typeof helmet === 'function' ? helmet : ((helmet as any)?.default ?? helmet)
  // @ts-ignore
  app.use(
    helmetFn({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"] },
      },
      crossOriginResourcePolicy: { policy: 'same-origin' },
      strictTransportSecurity: { maxAge: 31_536_000, includeSubDomains: true },
      referrerPolicy: { policy: 'no-referrer' },
    }),
  )
  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
    next()
  })

  app.use(express.json({ limit: '1mb', strict: true }))

  const api = Router()
  api.use('/health', healthRouter(deps))
  api.use(ipRateLimit(auth.limiter, 'api', config.RATE_LIMIT_PER_MINUTE, 60))
  api.use('/auth', authRouter({ config, db: deps.db, auth, signer }))
  registerModules(api, { config, logger: deps.logger, db: deps.db, services })
  options.mount?.(api, services)
  app.use('/api', api)

  app.use(notFound)
  if (deps.config.SENTRY_DSN) Sentry.setupExpressErrorHandler(app)
  app.use(errorHandler(deps.logger))

  return app
}
