import { pingDatabase, poolOf, type Database } from '@fk/db'
import type { HealthCheck } from '@fk/shared'
import { Router } from 'express'
import type { Redis } from 'ioredis'
import { pingRedis } from '@fk/node'

/**
 * /live  — the process is up (used to restart a wedged container).
 * /ready — dependencies reachable (used by the proxy to route traffic).
 * Neither returns error details.
 */
export function healthRouter(deps: { db: Database; redis: Redis }): Router {
  const router = Router()

  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store')
    next()
  })

  router.get('/live', (_req, res) => {
    const body: HealthCheck = { status: 'ok' }
    res.json(body)
  })

  router.get('/db', async (_req, res) => {
    try {
      const start = Date.now()
      const result = await poolOf(deps.db).query('select 1 as ok')
      res.json({ status: 'ok', database: 'connected', latencyMs: Date.now() - start, result: result.rows })
    } catch (err: any) {
      res.status(500).json({
        status: 'fail',
        database: 'disconnected',
        error: err?.message || String(err),
        code: err?.code,
        detail: err?.detail,
      })
    }
  })

  router.get('/ready', async (_req, res) => {
    const [database, redis] = await Promise.all([pingDatabase(deps.db), pingRedis(deps.redis)])
    const ok = database && redis
    const body: HealthCheck = {
      status: ok ? 'ok' : 'fail',
      checks: { database: database ? 'ok' : 'fail', redis: redis ? 'ok' : 'fail' },
    }
    res.status(ok ? 200 : 503).json(body)
  })

  return router
}
