import { assertEnv, env } from '../config/env.js'
import { connectDb, getDbError, isDbConnected } from '../config/db.js'
import { ensureSuperAdminSeed } from '../modules/auth/auth.service.js'
import { ensureDemoSeed, ensureLmsDemoSeed } from '../seed/demoSeed.js'

let ready: Promise<void> | null = null
let seeded = false

export function ensureReady(): Promise<void> {
  if (!ready) {
    ready = bootstrap().catch((err) => {
      ready = null
      throw err
    })
  }
  return ready.then(async () => {
    if (isDbConnected()) {
      await afterConnect()
      return
    }
    const connected = await connectDb()
    if (connected) await afterConnect()
  })
}

async function afterConnect(): Promise<void> {
  if (seeded || !isDbConnected()) return
  seeded = true
  if (env.isDev) {
    await ensureSuperAdminSeed()
    await ensureDemoSeed()
    await ensureLmsDemoSeed()
  }
}

async function bootstrap(): Promise<void> {
  assertEnv()

  const connected = await connectDb()
  if (!connected) {
    if (!env.isDev) {
      console.error('[bootstrap] MongoDB connection failed:', getDbError())
      throw new Error('[bootstrap] Database is required')
    }
    console.warn(
      '[bootstrap] Starting without a MongoDB connection. /api/health will report degraded until DB is available.',
    )
    return
  }

  await afterConnect()
}
