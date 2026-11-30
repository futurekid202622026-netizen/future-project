import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'

const payloadSchema = z.object({
  /** Storage location (`<org>/<random key>`). */
  l: z.string().max(100),
  /** Content type, fixed when the URL is issued. */
  m: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  /** Download file name. */
  n: z.string().max(100),
  /** Expiry, seconds since the epoch. */
  e: z.number().int(),
})
export type SignedFile = { location: string; mime: string; filename: string }

/**
 * Short-lived download links for the local-disk storage used in development and
 * tests. Production serves files from the object store's own signed URLs; this
 * only exists so the same code path works without S3.
 */
export function createFileSigner(secret: string) {
  const key = `fk-file-url:${secret}`
  const mac = (body: string) => createHmac('sha256', key).update(body).digest('base64url')
  return {
    sign(
      file: SignedFile,
      ttlSeconds: number,
      now = Date.now(),
    ): { token: string; expiresAt: Date } {
      const e = Math.floor(now / 1000) + ttlSeconds
      const body = Buffer.from(
        JSON.stringify({ l: file.location, m: file.mime, n: file.filename, e }),
      ).toString('base64url')
      return { token: `${body}.${mac(body)}`, expiresAt: new Date(e * 1000) }
    },
    verify(token: string, now = Date.now()): SignedFile | null {
      const [body, signature] = token.split('.')
      if (!body || !signature || token.split('.').length !== 2) return null
      const expected = Buffer.from(mac(body))
      const given = Buffer.from(signature)
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
      try {
        const parsed = payloadSchema.parse(
          JSON.parse(Buffer.from(body, 'base64url').toString('utf8')),
        )
        if (parsed.e * 1000 < now) return null
        return { location: parsed.l, mime: parsed.m, filename: parsed.n }
      } catch {
        return null
      }
    },
  }
}
