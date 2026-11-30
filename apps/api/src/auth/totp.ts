import { Secret, TOTP } from 'otpauth'

const ISSUER = 'Future Kid Academy'
const STEP_SECONDS = 30
const DIGITS = 6

function totpFor(secretBase32: string, label: string): TOTP {
  return new TOTP({
    issuer: ISSUER,
    label,
    algorithm: 'SHA1', // the only algorithm every authenticator app supports
    digits: DIGITS,
    period: STEP_SECONDS,
    secret: Secret.fromBase32(secretBase32),
  })
}

export function newTotpSecret(): string {
  return new Secret({ size: 20 }).base32
}

export function totpUri(secretBase32: string, label: string): string {
  return totpFor(secretBase32, label).toString()
}

/**
 * Checks a 6-digit code within ±1 step of clock drift. Returns the matched time
 * step (so the caller can refuse to accept the same step twice) or null.
 */
export function verifyTotp(
  secretBase32: string,
  code: string,
  now = Date.now(),
): { step: number } | null {
  if (!/^\d{6}$/.test(code)) return null
  const delta = totpFor(secretBase32, 'x').validate({ token: code, timestamp: now, window: 1 })
  if (delta === null) return null
  return { step: Math.floor(now / 1000 / STEP_SECONDS) + delta }
}

export function currentCode(secretBase32: string, now = Date.now()): string {
  return totpFor(secretBase32, 'x').generate({ timestamp: now })
}
