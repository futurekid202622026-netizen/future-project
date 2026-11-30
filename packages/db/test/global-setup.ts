import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { migrate, resetDatabase } from '../src/migrate'
import { requireTestTargets } from '../src/test-target.mjs'

/** Fresh schema for every test run: drop everything, then apply all migrations. */
export default async function setup() {
  const envFile = resolve(import.meta.dirname, '../../../apps/api/.env.local')
  if (existsSync(envFile)) process.loadEnvFile(envFile)
  const { migration: owner } = requireTestTargets(process.env)
  await resetDatabase(owner, { purpose: 'test', env: process.env })
  await migrate(owner)
}
