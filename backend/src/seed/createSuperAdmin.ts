import mongoose from 'mongoose'
import { assertEnv } from '../config/env.js'
import { connectDb } from '../config/db.js'
import { createSuperAdmin } from '../modules/auth/auth.service.js'

/**
 * Usage: npm run create-super-admin -- <email> [name]
 * Prints a one-time password exactly once; the account must change it at first login.
 */
async function main() {
  const [email, ...nameParts] = process.argv.slice(2)
  if (!email) {
    console.error('Usage: npm run create-super-admin -- <email> [name]')
    process.exit(2)
  }
  assertEnv()
  if (!(await connectDb())) {
    console.error('[create-super-admin] Database connection failed')
    process.exit(1)
  }
  const result = await createSuperAdmin(email, nameParts.join(' ') || 'مدير النظام')
  console.log(`[create-super-admin] Created ${result.email}`)
  console.log(`[create-super-admin] One-time password (shown once, change at first login): ${result.oneTimePassword}`)
  await mongoose.disconnect()
}

main().catch(async (err) => {
  console.error('[create-super-admin] Failed:', err instanceof Error ? err.message : err)
  await mongoose.disconnect().catch(() => undefined)
  process.exit(1)
})
