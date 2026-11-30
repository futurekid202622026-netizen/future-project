import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { requireTestTargets } from '../src/test-target.mjs'

// Local runs read the URLs written by `pnpm setup:local`; CI exports them.
const envFile = resolve(import.meta.dirname, '../../../apps/api/.env.local')
if (existsSync(envFile)) process.loadEnvFile(envFile)
requireTestTargets(process.env)
