import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { localKeys, readEnvFile, writeEnvFile } from '../env.mjs'

test('re-running setup recovers existing API secrets instead of rotating them', () => {
  const saved = { DATA_ENCRYPTION_KEY: 'existing-data-key' }
  const api = { JWT_ACCESS_SECRET: 'existing-signing-key' }
  assert.deepEqual(localKeys({}, saved, api), {
    dataKey: saved.DATA_ENCRYPTION_KEY,
    jwtSecret: api.JWT_ACCESS_SECRET,
  })
  assert.equal(
    localKeys({ JWT_ACCESS_SECRET: 'explicit-rotation' }, saved, api).jwtSecret,
    'explicit-rotation',
  )
})

test('setup keeps custom configuration and correctly round-trips quotes, hashes and spaces', () => {
  const directory = mkdtempSync(join(tmpdir(), 'fk-env-'))
  try {
    const file = join(directory, '.env.local')
    writeEnvFile(file, { SMTP_PASSWORD: 'password # with spaces', CUSTOM: "single'quote" }, 'test')
    writeEnvFile(file, { JWT_ACCESS_SECRET: 'saved-key' }, 'test')
    assert.deepEqual(readEnvFile(file), {
      SMTP_PASSWORD: 'password # with spaces',
      CUSTOM: "single'quote",
      JWT_ACCESS_SECRET: 'saved-key',
    })
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
