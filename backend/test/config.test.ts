/** C1 — configuration fails closed: no fallback secrets, no implicit dev mode. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setTestEnv } from './helpers.js'

const saved = { ...process.env }

beforeEach(() => {
  vi.resetModules()
  setTestEnv({ MONGODB_URI: 'mongodb://127.0.0.1:1/unused' })
})

afterEach(() => {
  process.env = { ...saved }
})

async function loadEnv() {
  return import('../src/config/env.js')
}

describe('C1 — environment validation', () => {
  it('accepts a complete configuration', async () => {
    const { assertEnv } = await loadEnv()
    expect(() => assertEnv()).not.toThrow()
  })

  it('refuses to start without JWT secrets (no dev-access-secret fallback)', async () => {
    delete process.env.JWT_ACCESS_SECRET
    delete process.env.JWT_REFRESH_SECRET
    const { assertEnv, env } = await loadEnv()
    expect(env.jwtAccessSecret).toBe('')
    expect(() => assertEnv()).toThrow(/JWT_ACCESS_SECRET is not set/)
  })

  it('rejects short, placeholder and duplicated secrets', async () => {
    for (const [value, pattern] of [
      ['short', /at least 32 bytes/],
      ['change-me-access-secret-phase2-use-32chars', /placeholder/],
    ] as const) {
      vi.resetModules()
      process.env.JWT_ACCESS_SECRET = value
      const { assertEnv } = await loadEnv()
      expect(() => assertEnv()).toThrow(pattern)
    }
    vi.resetModules()
    process.env.JWT_ACCESS_SECRET = process.env.JWT_REFRESH_SECRET
    const { assertEnv } = await loadEnv()
    expect(() => assertEnv()).toThrow(/must all differ/)
  })

  it('treats a missing or unknown APP_ENV as production (dev mode is opt-in)', async () => {
    for (const value of [undefined, 'development', 'dev']) {
      vi.resetModules()
      if (value === undefined) delete process.env.APP_ENV
      else process.env.APP_ENV = value
      process.env.NODE_ENV = 'development'
      process.env.SEED_DEMO = 'true'
      const { env } = await loadEnv()
      expect(env.appEnv).toBe('production')
      expect(env.isDev).toBe(false)
      expect(env.seedDemo).toBe(false)
    }
  })

  it('production requires CORS_ORIGIN and PUBLIC_BASE_URL', async () => {
    process.env.APP_ENV = 'production'
    delete process.env.CORS_ORIGIN
    delete process.env.PUBLIC_BASE_URL
    const { configProblems } = await loadEnv()
    expect(configProblems()).toEqual(
      expect.arrayContaining(['CORS_ORIGIN is not set', 'PUBLIC_BASE_URL is not set']),
    )
  })
})
