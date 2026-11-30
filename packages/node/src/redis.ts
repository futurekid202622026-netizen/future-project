import { Redis } from 'ioredis'

/**
 * Redis client for request-path use (cache, rate limits). The offline queue is
 * disabled so commands fail fast while Redis is down instead of piling up.
 */
export function createRedis(url: string, connectionName: string): Redis {
  const redis = new Redis(url, {
    connectionName,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 5_000,
    lazyConnect: false,
  })
  // Connection errors are reported through readiness, not as unhandled events.
  redis.on('error', () => undefined)
  return redis
}

/**
 * True only if Redis answers PING within `timeoutMs`. A client that is still
 * (re)connecting is given the same budget to become ready, so a probe right
 * after start-up does not report a false failure.
 */
export async function pingRedis(redis: Redis, timeoutMs = 2_000): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined
  let onReady: (() => void) | undefined
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('redis ping timed out')), timeoutMs)
    })
    const ping = async () => {
      if (redis.status !== 'ready') {
        if (redis.status === 'end') return 'CLOSED'
        await new Promise<void>((resolve) => {
          onReady = resolve
          redis.once('ready', onReady)
        })
      }
      return redis.ping()
    }
    return (await Promise.race([ping(), timeout])) === 'PONG'
  } catch {
    return false
  } finally {
    clearTimeout(timer)
    // Probes repeat every few seconds while Redis is down; never leak listeners.
    if (onReady) redis.off('ready', onReady)
  }
}
