/* eslint-disable no-console -- operator-only CLI, count output contains no plaintext or keys */
import { createDatabase } from './database'
import { createFieldCipher, fieldCipherOptionsFromEnv } from './crypto'
import { rotateEncryptionBatch } from './rotate-encryption'

const orgId = process.argv
  .find((arg) => arg.startsWith('--organization-id='))
  ?.slice('--organization-id='.length)
const url = process.env.MIGRATION_DATABASE_URL
if (!orgId || !/^[0-9a-f-]{36}$/i.test(orgId) || !url)
  throw new Error('MIGRATION_DATABASE_URL and --organization-id=<uuid> are required')
const keys = fieldCipherOptionsFromEnv(process.env)
const db = createDatabase({
  connectionString: url,
  applicationName: 'fk-encryption-rotation',
  max: 1,
})
try {
  const result = await rotateEncryptionBatch({
    db,
    orgId,
    cipher: createFieldCipher(keys),
    currentVersion: keys.currentVersion,
    dryRun: process.argv.includes('--dry-run'),
  })
  console.log(JSON.stringify(result))
} finally {
  await db.close()
}
