import { createDatabase } from '@fk/db'
import { createApp, createServices } from './create-app'
import { loadConfig } from './config'
import { createLogger, createRedis } from '@fk/node'

let appInstance: any = null
let initError: any = null

export function getApp() {
  if (appInstance) return appInstance
  if (initError) throw initError

  try {
    const config = loadConfig()
    const logger = createLogger(config.LOG_LEVEL, 'api')
    const db = createDatabase({
      connectionString: config.DATABASE_URL,
      max: config.DATABASE_POOL_MAX,
      applicationName: 'fk-api',
    })
    const redis = createRedis(config.REDIS_URL, 'fk-api')
    const services = createServices({ config, logger, db, redis })
    const app = createApp({ config, logger, db, redis }, { services })

    app.get('/', (_req, res) => {
      res.json({
        status: 'ok',
        service: 'Future Kid API',
        time: new Date().toISOString(),
      })
    })

    appInstance = app
    return appInstance
  } catch (err) {
    initError = err
    throw err
  }
}

export default function handler(req: any, res: any) {
  try {
    const app = getApp()
    return app(req, res)
  } catch (err: any) {
    res.statusCode = 500
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(
      JSON.stringify(
        {
          error: 'API Startup Error',
          message: err?.message || String(err),
          missingOrInvalidEnv: err?.issues || undefined,
        },
        null,
        2,
      ),
    )
  }
}

function main() {
  let config
  try {
    config = loadConfig()
  } catch (err) {
    process.stderr.write(`[api] ${(err as Error).message}\n`)
    process.exit(1)
  }

  const logger = createLogger(config.LOG_LEVEL, 'api')
  const db = createDatabase({
    connectionString: config.DATABASE_URL,
    max: config.DATABASE_POOL_MAX,
    applicationName: 'fk-api',
  })
  const redis = createRedis(config.REDIS_URL, 'fk-api')
  const services = createServices({ config, logger, db, redis })
  const app = createApp({ config, logger, db, redis }, { services })

  app.get('/', (_req, res) => {
    res.json({ status: 'ok', service: 'Future Kid API', time: new Date().toISOString() })
  })

  const server = app.listen(config.PORT, () => {
    logger.info({ port: config.PORT, appEnv: config.APP_ENV }, 'api listening')
  })
  server.keepAliveTimeout = 65_000

  let stopping = false
  const shutdown = (signal: string) => {
    if (stopping) return
    stopping = true
    logger.info({ signal }, 'shutting down')
    const force = setTimeout(() => process.exit(1), 10_000)
    force.unref()
    server.close(() => {
      void Promise.allSettled([
        services.auth.idle(),
        services.close(),
        db.close(),
        redis.quit(),
      ]).then(() => process.exit(0))
    })
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'))
  process.on('SIGINT', () => shutdown('SIGINT'))
}

if (!process.env.VERCEL) {
  main()
}
