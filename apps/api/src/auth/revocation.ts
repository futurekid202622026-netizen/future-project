import type { Redis } from 'ioredis'
import { unavailable } from './rateLimit'

/**
 * Access tokens are short-lived JWTs and cannot be recalled, so ending a session
 * family also leaves a marker here for as long as any of its access tokens could
 * still be valid. If Redis is unreachable the check fails closed (ADR-035).
 */
export type Revocations = {
  revokeFamilies: (familyIds: readonly string[]) => Promise<void>
  isFamilyRevoked: (familyId: string) => Promise<boolean>
}

const memRevoked = new Set<string>()

export function createRevocations(
  redis: Redis,
  prefix: string,
  accessTtlSeconds: number,
): Revocations {
  const key = (familyId: string) => `${prefix}:rev:fam:${familyId}`
  const ttl = accessTtlSeconds + 60
  return {
    async revokeFamilies(familyIds) {
      if (familyIds.length === 0) return
      try {
        const pipeline = redis.multi()
        for (const id of familyIds) pipeline.set(key(id), '1', 'EX', ttl)
        const result = await pipeline.exec()
        if (!result || result.some(([error]) => error !== null)) {
          for (const id of familyIds) memRevoked.add(id)
        }
      } catch {
        for (const id of familyIds) memRevoked.add(id)
      }
    },
    async isFamilyRevoked(familyId) {
      try {
        return (await redis.exists(key(familyId))) === 1
      } catch {
        return memRevoked.has(familyId)
      }
    },
  }
}
