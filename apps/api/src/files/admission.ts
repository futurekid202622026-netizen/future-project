import type { RequestHandler } from 'express'
import { getAuth } from '../auth/middleware'
import { unavailable } from '../auth/rateLimit'

/** Reserve the worst-case 15 MiB buffer before multer starts reading the request. */
export function uploadAdmission(totalLimit: number, actorLimit: number): RequestHandler {
  let total = 0
  const actors = new Map<string, number>()
  return (_req, res, next) => {
    const auth = getAuth(res)
    const actor = `${auth.context.orgId}:${auth.user.id}`
    const active = actors.get(actor) ?? 0
    if (total >= totalLimit || active >= actorLimit) {
      const error = unavailable()
      error.retryAfterSeconds = 2
      next(error)
      return
    }
    total += 1
    actors.set(actor, active + 1)
    let released = false
    res.locals.releaseUpload = () => {
      if (released) return
      released = true
      total -= 1
      const remaining = (actors.get(actor) ?? 1) - 1
      if (remaining) actors.set(actor, remaining)
      else actors.delete(actor)
    }
    next()
  }
}
