import { createHmac, timingSafeEqual } from 'node:crypto'
import { env } from '../config/env.js'

const PURPOSE = 'enrollment-contract:v2'
export const SHARE_LINK_TTL_SECONDS = 7 * 24 * 60 * 60

/**
 * Share-link tokens are signed with a dedicated SHARE_LINK_SECRET (never the
 * access-token secret), carry an expiry, and are rejected for withdrawn
 * students at download time (audit finding H2). Rotating SHARE_LINK_SECRET
 * revokes every outstanding link.
 */
function hmac(studentId: string, expiresAt: number) {
  return createHmac('sha256', env.shareLinkSecret)
    .update(`${PURPOSE}:${studentId}:${expiresAt}`)
    .digest('base64url')
}

function same(a: string, b: string) {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

export function signContractShareToken(studentId: string, now = Date.now()) {
  const expiresAt = Math.floor(now / 1000) + SHARE_LINK_TTL_SECONDS
  return `${studentId}.${expiresAt}.${hmac(studentId, expiresAt)}`
}

export function verifyContractShareToken(token: string, now = Date.now()) {
  const [studentId, expiresRaw, signature, extra] = token.split('.')
  if (extra !== undefined || !studentId || !expiresRaw || !signature) return null
  if (!/^[a-f0-9]{24}$/i.test(studentId) || !/^\d{1,12}$/.test(expiresRaw)) return null
  const expiresAt = Number(expiresRaw)
  if (!same(signature, hmac(studentId, expiresAt))) return null
  if (expiresAt < Math.floor(now / 1000)) return null
  return studentId
}

/** Public base URL comes only from configuration, never from request headers. */
export function publicApiBase() {
  if (env.publicBaseUrl) return env.publicBaseUrl.replace(/\/$/, '')
  return `http://localhost:${env.port}`
}

export function contractShareUrl(studentId: string) {
  return `${publicApiBase()}/api/public/contracts/${signContractShareToken(studentId)}`
}
