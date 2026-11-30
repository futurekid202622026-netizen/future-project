import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { requireTestTargets } from '@fk/db'

const envFile = resolve(import.meta.dirname, '../.env.local')
if (existsSync(envFile)) process.loadEnvFile(envFile)
requireTestTargets(process.env)
