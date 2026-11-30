import mongoose from 'mongoose'
import app from './app.js'
import { env } from './config/env.js'
import { ensureReady } from './lib/bootstrap.js'
import { ORG_NAME_EN } from './lib/brand.js'

async function main() {
  await ensureReady()

  const server = app.listen(env.port, () => {
    console.log(`[server] ${ORG_NAME_EN} API listening on http://localhost:${env.port}`)
    console.log(`[server] Health: http://localhost:${env.port}/api/health`)
  })

  const shutdown = (signal: string) => {
    console.log(`[server] Received ${signal}; shutting down`)
    server.close(() => {
      void mongoose.disconnect().finally(() => process.exit(0))
    })
    setTimeout(() => process.exit(1), 10_000).unref()
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'))
  process.on('SIGINT', () => shutdown('SIGINT'))
}

main().catch((err) => {
  console.error('[server] Fatal startup error:', err)
  process.exit(1)
})
