import { withTenant, type TenantTx } from './tenant'
import type { Database } from './database'
import type { FieldCipher } from './crypto'

// Fixed SQL plus AAD prefixes exactly match the writer contracts.
const FIELDS = [
  {
    aad: 'guardian_identity.national_id',
    select:
      'SELECT guardian_id AS id, national_id_encrypted AS stored FROM guardian_identity WHERE national_id_encrypted IS NOT NULL AND national_id_encrypted NOT LIKE $1 ORDER BY guardian_id LIMIT $2 FOR UPDATE SKIP LOCKED',
    update: 'UPDATE guardian_identity SET national_id_encrypted = $2 WHERE guardian_id = $1',
    count:
      'SELECT count(*)::int AS count FROM guardian_identity WHERE national_id_encrypted IS NOT NULL AND national_id_encrypted NOT LIKE $1',
  },
  {
    aad: 'student_health.diseases',
    select:
      'SELECT student_id AS id, diseases_encrypted AS stored FROM student_health WHERE diseases_encrypted IS NOT NULL AND diseases_encrypted NOT LIKE $1 ORDER BY student_id LIMIT $2 FOR UPDATE SKIP LOCKED',
    update: 'UPDATE student_health SET diseases_encrypted = $2 WHERE student_id = $1',
    count:
      'SELECT count(*)::int AS count FROM student_health WHERE diseases_encrypted IS NOT NULL AND diseases_encrypted NOT LIKE $1',
  },
  {
    aad: 'student_health.allergies',
    select:
      'SELECT student_id AS id, allergies_encrypted AS stored FROM student_health WHERE allergies_encrypted IS NOT NULL AND allergies_encrypted NOT LIKE $1 ORDER BY student_id LIMIT $2 FOR UPDATE SKIP LOCKED',
    update: 'UPDATE student_health SET allergies_encrypted = $2 WHERE student_id = $1',
    count:
      'SELECT count(*)::int AS count FROM student_health WHERE allergies_encrypted IS NOT NULL AND allergies_encrypted NOT LIKE $1',
  },
  {
    aad: 'student_health.notes',
    select:
      'SELECT student_id AS id, notes_encrypted AS stored FROM student_health WHERE notes_encrypted IS NOT NULL AND notes_encrypted NOT LIKE $1 ORDER BY student_id LIMIT $2 FOR UPDATE SKIP LOCKED',
    update: 'UPDATE student_health SET notes_encrypted = $2 WHERE student_id = $1',
    count:
      'SELECT count(*)::int AS count FROM student_health WHERE notes_encrypted IS NOT NULL AND notes_encrypted NOT LIKE $1',
  },
  {
    aad: 'user_totp',
    select:
      'SELECT user_id AS id, secret_encrypted AS stored FROM user_totp WHERE secret_encrypted IS NOT NULL AND secret_encrypted NOT LIKE $1 ORDER BY user_id LIMIT $2 FOR UPDATE SKIP LOCKED',
    update: 'UPDATE user_totp SET secret_encrypted = $2 WHERE user_id = $1',
    count:
      'SELECT count(*)::int AS count FROM user_totp WHERE secret_encrypted IS NOT NULL AND secret_encrypted NOT LIKE $1',
  },
] as const

/** One bounded batch per column. Re-run safely after interruption; reports contain counts only. */
export async function rotateEncryptionBatch(options: {
  db: Database
  orgId: string
  cipher: FieldCipher
  currentVersion: number
  batchSize?: number
  dryRun?: boolean
}): Promise<{ rotated: number; remaining: number }> {
  const batchSize = options.batchSize ?? 100
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1000)
    throw new Error('Invalid encryption rotation batch size')
  let rotated = 0
  let remaining = 0
  const context = {
    orgId: options.orgId,
    userId: null,
    role: 'super_admin' as const,
    branchIds: [],
    classIds: [],
    studentIds: [],
  }
  for (const field of FIELDS) {
    await withTenant(options.db, context, async (tx: TenantTx) => {
      const pattern = `v${options.currentVersion}:%`
      if (!options.dryRun) {
        const batch = await tx.query<{ id: string; stored: string }>(field.select, [
          pattern,
          batchSize,
        ])
        for (const row of batch.rows) {
          // TOTP UPDATE remains self-only; the operator presents this record owner's context.
          if (field.aad === 'user_totp')
            await tx.query("SELECT set_config('app.user_id', $1, true)", [row.id])
          const encrypted = options.cipher.encrypt(
            options.cipher.decrypt(row.stored, `${field.aad}:${row.id}`),
            `${field.aad}:${row.id}`,
          )
          if (!encrypted.startsWith(`v${options.currentVersion}:`))
            throw new Error('Rotation cipher version does not match the requested version')
          await tx.query(field.update, [row.id, encrypted])
          rotated += 1
        }
        if (field.aad === 'user_totp') await tx.query("SELECT set_config('app.user_id', '', true)")
        if (batch.rows.length)
          await tx.query(
            `INSERT INTO audit_logs (organization_id, action, entity, after_data)
           VALUES ($1,'encryption.rotate',$2,$3::jsonb)`,
            [
              options.orgId,
              field.aad,
              JSON.stringify({ count: batch.rows.length, currentVersion: options.currentVersion }),
            ],
          )
      }
      remaining += (await tx.query<{ count: number }>(field.count, [pattern])).rows[0]!.count
    })
  }
  return { rotated, remaining }
}
