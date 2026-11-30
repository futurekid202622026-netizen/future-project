import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { requireTestTargets } from '@fk/db'

// Local runs read connection strings written by `pnpm setup:local`;
// CI provides them as environment variables instead.
const envFile = resolve(import.meta.dirname, '../.env.local')
if (existsSync(envFile)) process.loadEnvFile(envFile)
requireTestTargets(process.env)
