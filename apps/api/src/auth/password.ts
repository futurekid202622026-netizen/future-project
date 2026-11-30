import argon2 from 'argon2'
import { unavailable } from './rateLimit'

export type PasswordHasher = {
  hash: (password: string) => Promise<string>
  /** Constant-work check: an unknown account is verified against a dummy hash. */
  verify: (stored: string | null, password: string) => Promise<boolean>
  needsRehash: (stored: string) => boolean
}

export type PasswordHasherOptions = {
  memoryKib: number
  timeCost: number
  /** Concurrent hashes allowed in this process; the rest wait (protects the CPU during login bursts). */
  concurrency: number
  maxWaiting?: number
}

/**
 * argon2id (finding C4 replaced the legacy bcrypt/plain handling). The cost is
 * configurable and re-measured on production hardware in Phase 6; hashes made
 * with older parameters are upgraded transparently at the next sign-in.
 */
export function createPasswordHasher(options: PasswordHasherOptions): PasswordHasher {
  const params = {
    type: argon2.argon2id,
    memoryCost: options.memoryKib,
    timeCost: options.timeCost,
    parallelism: 1,
  } as const

  let running = 0
  const waiting: (() => void)[] = []
  async function limited<T>(job: () => Promise<T>): Promise<T> {
    if (running >= options.concurrency) {
      if (waiting.length >= (options.maxWaiting ?? 32)) throw unavailable()
      await new Promise<void>((resolve) => waiting.push(resolve))
    } else running += 1
    try {
      return await job()
    } finally {
      const next = waiting.shift()
      if (next)
        next() // Transfer the existing permit; a new caller cannot jump the queue.
      else running -= 1
    }
  }

  let dummy: Promise<string> | undefined
  const dummyHash = () =>
    (dummy ??= limited(() => argon2.hash('fk-dummy-password-for-timing', params)))

  return {
    hash: (password) => limited(() => argon2.hash(password, params)),
    async verify(stored, password) {
      const target = stored ?? (await dummyHash())
      const ok = await limited(() => argon2.verify(target, password).catch(() => false)) // malformed stored hash is a mismatch; admission failure is still 503
      return stored !== null && ok
    },
    needsRehash(stored) {
      try {
        return argon2.needsRehash(stored, params)
      } catch {
        return true
      }
    },
  }
}
