import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseEnv } from 'node:util'

const composeFile = new URL('../../docker-compose.yml', import.meta.url)
const project = 'futurekid-staging'
const composeKeys = new Set([
  'COMPOSE_PROJECT_NAME',
  ...Array.from(
    readFileSync(composeFile, 'utf8').matchAll(/\$\{([A-Z][A-Z0-9_]*)(?=[:}?])/g),
    ([, key]) => key,
  ),
])
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const key32 = (value) =>
  typeof value === 'string' &&
  /^[A-Za-z0-9+/]{43}=$/.test(value) &&
  Buffer.from(value, 'base64').length === 32
const password = /^[a-f0-9]{48,128}$/i

function https(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
      ? url
      : undefined
  } catch {
    return undefined
  }
}

export function validateStaging(env, { bootstrap = false } = {}) {
  const issues = []
  const check = (ok, key, message) => {
    if (!ok) issues.push(`${key}: ${message}`)
  }
  for (const [key, value] of Object.entries(env)) {
    // Keep the file's meaning identical in the validator and Compose interpolation.
    if (composeKeys.has(key))
      check(!/[\r\n$]/.test(value), key, 'use one literal value without variable interpolation')
    else check(false, 'profile', 'contains a setting not used by this Compose stack')
  }
  check(env.COMPOSE_PROJECT_NAME === project, 'COMPOSE_PROJECT_NAME', `must be ${project}`)
  check(env.APP_ENV === 'staging', 'APP_ENV', 'must be staging')
  check(env.REDIS_KEY_PREFIX === 'fk-staging', 'REDIS_KEY_PREFIX', 'must be fk-staging')
  check(env.EMAIL_DELIVERY === 'manual', 'EMAIL_DELIVERY', 'must be manual during initial setup')
  check(
    (env.HTTP_PORT || '80') === '80' && (env.HTTPS_PORT || '443') === '443',
    'HTTP_PORT/HTTPS_PORT',
    'use ports 80 and 443 on the dedicated staging host',
  )
  check(
    !env.MIGRATION_DB_HOST || env.MIGRATION_DB_HOST === 'postgres',
    'MIGRATION_DB_HOST',
    'use the isolated Compose PostgreSQL service',
  )
  check(
    !env.PGBOUNCER_DB_HOST || env.PGBOUNCER_DB_HOST === 'postgres',
    'PGBOUNCER_DB_HOST',
    'use the isolated Compose PostgreSQL service',
  )

  const publicUrl = https(env.PUBLIC_BASE_URL)
  check(
    publicUrl &&
      !publicUrl.port &&
      publicUrl.origin === env.PUBLIC_BASE_URL &&
      /^staging[.-]/i.test(publicUrl.hostname) &&
      !/\.(?:invalid|example|localhost|test)$/i.test(publicUrl.hostname),
    'PUBLIC_BASE_URL',
    'set the HTTPS origin of a staging-prefixed hostname',
  )
  check(
    publicUrl && env.SITE_ADDRESS === publicUrl.host,
    'SITE_ADDRESS',
    'must match the public hostname, without a scheme',
  )
  check(
    (bootstrap && !env.PUBLIC_ORGANIZATION_ID) || uuid.test(env.PUBLIC_ORGANIZATION_ID ?? ''),
    'PUBLIC_ORGANIZATION_ID',
    'set the staging organization ID after bootstrap',
  )

  const passwordNames = [
    'POSTGRES_PASSWORD',
    'APP_OWNER_PASSWORD',
    'APP_USER_PASSWORD',
    'APP_READONLY_PASSWORD',
  ]
  for (const key of passwordNames)
    check(
      password.test(env[key] ?? ''),
      key,
      'use a fresh hexadecimal password of at least 24 bytes',
    )
  check(
    new Set(passwordNames.map((key) => env[key]?.toLowerCase())).size === passwordNames.length,
    'database passwords',
    'must be different',
  )
  check(
    /^[A-Za-z0-9_-]{64,128}$/.test(env.JWT_ACCESS_SECRET ?? ''),
    'JWT_ACCESS_SECRET',
    'use a fresh base64url signing secret of at least 48 bytes',
  )
  const version = env.DATA_ENCRYPTION_CURRENT_VERSION || '1'
  if (env.DATA_ENCRYPTION_KEYS) {
    let ring
    try {
      ring = JSON.parse(env.DATA_ENCRYPTION_KEYS)
    } catch {}
    check(
      !env.DATA_ENCRYPTION_KEY &&
        ring &&
        typeof ring === 'object' &&
        !Array.isArray(ring) &&
        Object.entries(ring).every(([key, value]) => /^[1-9]\d{0,3}$/.test(key) && key32(value)) &&
        /^[1-9]\d{0,3}$/.test(version) &&
        key32(ring[version]),
      'DATA_ENCRYPTION_KEYS',
      'supply a valid versioned key ring containing the active version',
    )
  } else {
    check(
      version === '1' && key32(env.DATA_ENCRYPTION_KEY),
      'DATA_ENCRYPTION_KEY',
      'use an independent 32-byte base64 key with version 1',
    )
  }

  const endpoint = https(env.S3_ENDPOINT)
  check(
    endpoint &&
      endpoint.pathname === '/' &&
      endpoint.origin !== publicUrl?.origin &&
      !/^(?:localhost|s3)(?:\.|$)|^\d+\.\d+\.\d+\.\d+$|^\[|\.(?:invalid|example|localhost|test)$/i.test(
        endpoint.hostname,
      ),
    'S3_ENDPOINT',
    'use a provider HTTPS origin separate from the application',
  )
  check(
    endpoint && env.FILES_PUBLIC_ORIGIN === endpoint.origin,
    'FILES_PUBLIC_ORIGIN',
    'must match the file provider origin used by signed URLs',
  )
  check(
    /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(env.S3_BUCKET ?? '') &&
      /(?:^|-)staging(?:-|$)/.test(env.S3_BUCKET),
    'S3_BUCKET',
    'use a dedicated bucket with staging in its name',
  )
  for (const key of ['S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'])
    check(
      env[key] && !/^(?:local|example|replace|<)/i.test(env[key]),
      key,
      'use a staging-bucket credential',
    )
  return issues
}

export function stagingComposeEnv(ambient) {
  return Object.fromEntries(
    Object.entries(ambient).filter(
      ([key]) => !key.toUpperCase().startsWith('COMPOSE_') && !composeKeys.has(key.toUpperCase()),
    ),
  )
}

export function stagingOverrides(ambient, profile) {
  return Object.entries(ambient).flatMap(([name, value]) => {
    const key = name.toUpperCase()
    if (composeKeys.has(key)) return value === profile[key] ? [] : [key]
    return key.startsWith('COMPOSE_') ? ['COMPOSE_*'] : []
  })
}

function main() {
  const args = process.argv.slice(2)
  const profile = args.filter((arg) => !arg.startsWith('--'))
  if (
    profile.length !== 1 ||
    args.some((arg) => arg.startsWith('--') && !['--bootstrap', '--compose'].includes(arg))
  ) {
    process.stderr.write(
      'Usage: node infra/staging/preflight.mjs <profile> [--bootstrap] [--compose]\n',
    )
    return 2
  }
  let env
  try {
    env = parseEnv(readFileSync(profile[0], 'utf8'))
  } catch {
    process.stderr.write('Could not read or parse the staging profile.\n')
    return 1
  }
  const issues = validateStaging(env, { bootstrap: args.includes('--bootstrap') })
  for (const key of new Set(stagingOverrides(process.env, env)))
    issues.push(`${key}: remove the conflicting setting from the deployment shell`)
  if (issues.length) {
    process.stderr.write(issues.map((issue) => `- ${issue}\n`).join(''))
    return 1
  }
  if (args.includes('--compose')) {
    const checked = spawnSync(
      'docker',
      [
        'compose',
        '--project-name',
        project,
        '--env-file',
        resolve(profile[0]),
        '--file',
        fileURLToPath(composeFile),
        'config',
        '--quiet',
      ],
      {
        env: stagingComposeEnv(process.env),
        windowsHide: true,
        timeout: 30000,
      },
    )
    if (checked.status !== 0) {
      process.stderr.write(
        checked.error?.code === 'ENOENT'
          ? 'Docker Compose is unavailable on this host.\n'
          : 'Docker Compose configuration check failed. Output suppressed to protect profile values.\n',
      )
      return 1
    }
  }
  process.stdout.write(
    `Staging profile validated${args.includes('--compose') ? ' with Docker Compose' : ''}. No services started.\n`,
  )
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  process.exitCode = main()
