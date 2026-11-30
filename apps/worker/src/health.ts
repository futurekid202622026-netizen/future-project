import { createServer, type Server } from 'node:http'
import { pingDatabase, type Database } from '@fk/db'
import { pingRedis } from '@fk/node'
import type { HealthCheck } from '@fk/shared'
import type { Redis } from 'ioredis'

/** /health/live and /health/ready for the container orchestrator. Internal only. */
export function startHealthServer(port: number, deps: { db: Database; redis: Redis }): Server {
  const server = createServer(async (req, res) => {
    const send = (status: number, body: HealthCheck) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(body))
    }
    if (req.url === '/health/live') {
      send(200, { status: 'ok' })
      return
    }
    if (req.url === '/health/ready') {
      const [database, redis] = await Promise.all([pingDatabase(deps.db), pingRedis(deps.redis)])
      const ok = database && redis
      send(ok ? 200 : 503, {
        status: ok ? 'ok' : 'fail',
        checks: { database: database ? 'ok' : 'fail', redis: redis ? 'ok' : 'fail' },
      })
      return
    }
    res.writeHead(404).end()
  })
  return server.listen(port)
}
