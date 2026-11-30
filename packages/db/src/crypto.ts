import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

/**
 * Column-level encryption for the most sensitive values (national id numbers,
 * health notes): AES-256-GCM in the application, so the database, its backups
 * and its logs only ever contain ciphertext.
 *
 * Stored format:  v<keyVersion>:<iv>:<tag>:<ciphertext>   (base64url parts)
 *
 *  - A fresh random 96-bit IV per value.
 *  - The `aad` (e.g. "students.health.diseases:<row id>") is authenticated, so a
 *    ciphertext copied into another column or row fails to decrypt.
 *  - Keys are versioned: new values use the current version, old values stay
 *    readable until re-encrypted, so a key can be rotated without downtime.
 *  - Key source: env `DATA_ENCRYPTION_KEY` (base64, 32 bytes) or a KMS that
 *    hands the key to the process at start-up. Nothing is hard-coded.
 */

export type FieldCipherOptions = {
  currentVersion: number
  keys: Record<number, Buffer>
}

export type FieldCipher = {
  encrypt: (plaintext: string, aad: string) => string
  decrypt: (stored: string, aad: string) => string
  /** True if the value was written with a key older than the current one. */
  needsRotation: (stored: string) => boolean
}

const FORMAT = /^v(\d{1,4}):([A-Za-z0-9_-]+):([A-Za-z0-9_-]+):([A-Za-z0-9_-]+)$/

export function keyFromBase64(value: string | undefined, name = 'DATA_ENCRYPTION_KEY'): Buffer {
  if (!value) throw new Error(`${name} is not set`)
  const key = Buffer.from(value, 'base64')
  if (key.length !== 32) throw new Error(`${name} must be 32 bytes, base64-encoded`)
  return key
}

/** API, worker and rotation tooling must read the same versioned key configuration. */
export function fieldCipherOptionsFromEnv(source: {
  DATA_ENCRYPTION_KEY?: string
  DATA_ENCRYPTION_KEYS?: string
  DATA_ENCRYPTION_CURRENT_VERSION?: string | number
}): FieldCipherOptions {
  const currentVersion = Number(source.DATA_ENCRYPTION_CURRENT_VERSION || 1)
  if (!Number.isInteger(currentVersion) || currentVersion < 1 || currentVersion > 9999)
    throw new Error('DATA_ENCRYPTION_CURRENT_VERSION must be an integer between 1 and 9999')
  const keys: Record<number, Buffer> = {}
  if (source.DATA_ENCRYPTION_KEYS) {
    let parsed: unknown
    try {
      parsed = JSON.parse(source.DATA_ENCRYPTION_KEYS)
    } catch {
      throw new Error('DATA_ENCRYPTION_KEYS must be a JSON object of versioned keys')
    }
    if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object')
      throw new Error('DATA_ENCRYPTION_KEYS must be a JSON object of versioned keys')
    for (const [version, encoded] of Object.entries(parsed)) {
      if (!/^[1-9]\d{0,3}$/.test(version) || typeof encoded !== 'string')
        throw new Error('DATA_ENCRYPTION_KEYS contains an invalid key version')
      keys[Number(version)] = keyFromBase64(encoded, `DATA_ENCRYPTION_KEYS v${version}`)
    }
  } else {
    if (currentVersion !== 1) throw new Error('DATA_ENCRYPTION_KEYS is required for key rotation')
    keys[1] = keyFromBase64(source.DATA_ENCRYPTION_KEY)
  }
  if (!keys[currentVersion])
    throw new Error('DATA_ENCRYPTION_CURRENT_VERSION is missing from DATA_ENCRYPTION_KEYS')
  return { currentVersion, keys }
}

export function createFieldCipher(options: FieldCipherOptions): FieldCipher {
  for (const [version, key] of Object.entries(options.keys)) {
    if (key.length !== 32) throw new Error(`Encryption key v${version} must be 32 bytes`)
  }
  const current = options.keys[options.currentVersion]
  if (!current) throw new Error(`Encryption key v${options.currentVersion} is not configured`)

  return {
    encrypt(plaintext, aad) {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', current, iv)
      cipher.setAAD(Buffer.from(aad, 'utf8'))
      const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
      const tag = cipher.getAuthTag()
      return `v${options.currentVersion}:${iv.toString('base64url')}:${tag.toString('base64url')}:${ciphertext.toString('base64url')}`
    },
    decrypt(stored, aad) {
      const match = FORMAT.exec(stored)
      if (!match) throw new Error('Malformed encrypted value')
      const key = options.keys[Number(match[1])]
      if (!key) throw new Error(`Encryption key v${match[1]} is not available`)
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(match[2]!, 'base64url'))
      decipher.setAAD(Buffer.from(aad, 'utf8'))
      decipher.setAuthTag(Buffer.from(match[3]!, 'base64url'))
      try {
        return Buffer.concat([
          decipher.update(Buffer.from(match[4]!, 'base64url')),
          decipher.final(),
        ]).toString('utf8')
      } catch {
        // Wrong key, wrong aad or tampering: never reveal which.
        throw new Error('Could not decrypt value')
      }
    },
    needsRotation(stored) {
      const match = FORMAT.exec(stored)
      return !match || Number(match[1]) !== options.currentVersion
    },
  }
}
