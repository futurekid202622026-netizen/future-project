import { connectDb } from '../config/db.js'
import { ensureSuperAdminSeed } from '../modules/auth/auth.service.js'
import { ensureDemoSeed, ensureLmsDemoSeed } from './demoSeed.js'

async function main() {
  const ok = await connectDb()
  if (!ok) {
    console.error('[seed] MongoDB connection failed')
    process.exit(1)
  }
  await ensureSuperAdminSeed()
  await ensureDemoSeed()
  await ensureLmsDemoSeed()
  console.log('[seed] Finished')
  process.exit(0)
}

main().catch((err) => {
  console.error('[seed] Failed:', err)
  process.exit(1)
})
