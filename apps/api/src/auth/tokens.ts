import { createHash, randomBytes, randomInt } from 'node:crypto'
import { jwtVerify, SignJWT } from 'jose'

const ISSUER = 'fk-api'
const AUDIENCE = 'fk-app'

/** What a signed token is allowed to be used for. A token of one purpose never works for another. */
export type TokenPurpose = 'access' | 'mfa_challenge' | 'mfa_setup'

export type TokenClaims = {
  userId: string
  /** Session family the token belongs to (access tokens only). */
  familyId?: string
}

export type TokenSigner = {
  sign: (purpose: TokenPurpose, claims: TokenClaims, ttlSeconds: number) => Promise<string>
  /** Returns null for anything wrong: bad signature, expired, wrong purpose, malformed. */
  verify: (purpose: TokenPurpose, token: string) => Promise<TokenClaims | null>
}

export function createTokenSigner(secret: string): TokenSigner {
  const key = new TextEncoder().encode(secret)
  return {
    sign: (purpose, claims, ttlSeconds) =>
      new SignJWT({ purpose, ...(claims.familyId ? { fam: claims.familyId } : {}) })
        .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
        .setSubject(claims.userId)
        .setIssuer(ISSUER)
        .setAudience(AUDIENCE)
        .setIssuedAt()
        .setExpirationTime(`${ttlSeconds}s`)
        .sign(key),
    async verify(purpose, token) {
      try {
        const { payload } = await jwtVerify(token, key, {
          algorithms: ['HS256'],
          issuer: ISSUER,
          audience: AUDIENCE,
          clockTolerance: 5,
        })
        if (payload.purpose !== purpose || typeof payload.sub !== 'string') return null
        const familyId = typeof payload.fam === 'string' ? payload.fam : undefined
        if (purpose === 'access' && !familyId) return null
        return { userId: payload.sub, ...(familyId ? { familyId } : {}) }
      } catch {
        return null
      }
    },
  }
}

/** 256 bits of randomness: refresh tokens, activation/reset links, share links. */
export function randomToken(): string {
  return randomBytes(32).toString('base64url')
}

/** Stored form of any random token (these are high-entropy, so a fast hash is the right tool, not argon2). */
export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

/** 16 characters from a 31-symbol alphabet (about 79 bits) in four groups: `abcd-efgh-jkmn-pqrs`. */
export function randomRecoveryCode(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'
  let code = ''
  for (let index = 0; index < 16; index += 1) {
    // randomInt draws uniformly (no modulo bias).
    code += alphabet[randomInt(alphabet.length)]
    if (index % 4 === 3 && index < 15) code += '-'
  }
  return code
}
