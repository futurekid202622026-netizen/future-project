import express from 'express'
import type { CorsOptions } from 'cors'
import corsImport from 'cors'
import helmetImport from 'helmet'
import morganImport from 'morgan'
import { env } from './config/env.js'
import { isDbConnected } from './config/db.js'
import { ensureReady } from './lib/bootstrap.js'
import { cjsCallable, type MiddlewareFactory } from './lib/cjsCallable.js'
import { apiRouter } from './routes/index.js'
import { errorHandler, notFound } from './middleware/errorHandler.js'
import { apiRateLimit } from './middleware/rateLimit.js'
import { serveUpload } from './modules/uploads/upload.routes.js'
import { authenticate } from './modules/auth/auth.middleware.js'
import { HttpError } from './modules/users/user.types.js'

const helmet = cjsCallable<MiddlewareFactory>(helmetImport)
const cors = cjsCallable<(options?: CorsOptions) => express.RequestHandler>(corsImport)
const morgan = cjsCallable<(format: string, options?: { skip?: (req: express.Request) => boolean }) => express.RequestHandler>(
  morganImport,
)

function passthrough(_req: express.Request, _res: express.Response, next: express.NextFunction) {
  next()
}

function middlewareOrPassthrough(
  fn: unknown,
): (options?: unknown, extra?: unknown) => express.RequestHandler {
  if (typeof fn === 'function') {
    return fn as (options?: unknown, extra?: unknown) => express.RequestHandler
  }
  console.error('[app] middleware export is not callable')
  return () => passthrough
}

const useHelmet = middlewareOrPassthrough(helmet)
const useCors = middlewareOrPassthrough(cors)
const useMorgan = middlewareOrPassthrough(morgan)

/** Exact-match allow-list only; no wildcard hosts such as *.vercel.app (H3). */
export function isAllowedOrigin(origin: string): boolean {
  const allowed = env.corsOrigin.split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean)
  return allowed.includes(origin)
}

export function createApp() {
  const app = express()

  app.disable('x-powered-by')
  if (env.trustProxy) {
    app.set('trust proxy', 1)
  }

  app.use((req, res, next) => {
    const probe = req.path === '/' || req.path === '/api/health' || req.path === '/health'
    void ensureReady()
      .then(() => {
        if (!probe && !isDbConnected()) {
          next(new HttpError(503, 'Database is unavailable. Check the MongoDB connection.'))
          return
        }
        next()
      })
      .catch((err) => {
        if (probe) {
          console.error('[bootstrap]', err)
          next()
          return
        }
        next(err)
      })
  })

  app.use(
    useHelmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  )
  app.use(
    useCors({
      origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
        if (!origin || isAllowedOrigin(origin)) {
          callback(null, true)
          return
        }
        callback(null, false)
      },
      credentials: true,
    }),
  )
  app.use(express.json({ limit: '2mb' }))
  app.use(
    useMorgan(env.isDev ? 'dev' : 'combined', {
      skip: (req: express.Request) => req.path === '/api/health' || req.path === '/health',
    }),
  )

  app.use('/api', apiRateLimit)

  // Uploaded files (children's photos, ID cards, receipts) require authentication (C3).
  app.get('/uploads/:filename', apiRateLimit, authenticate, serveUpload)

  app.get('/', (_req, res) => {
    res.json({ name: 'FUTURE KID ACADEMY API', version: '1.0.0' })
  })

  app.use('/api', apiRouter)

  app.use(notFound)
  app.use(errorHandler)

  return app
}

const app = createApp()
export default app
