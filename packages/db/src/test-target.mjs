/** Pure validation: call before constructing a client, never print connection URLs. */
const DATABASES = { test: 'futurekid_test', e2e: 'futurekid_e2e' }
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

function target(value, label, role, hosts) {
  if (!value) throw new Error(`${label} is required; production URLs are never a fallback.`)
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error(`${label} must be a PostgreSQL URL.`)
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error(`${label} must be a PostgreSQL URL.`)
  }
  if (!hosts.has(url.hostname.toLowerCase())) {
    throw new Error(`${label} must use an explicitly allowed disposable database host.`)
  }
  if (decodeURIComponent(url.username) !== role) {
    throw new Error(`${label} must use the ${role} role.`)
  }
  // pg accepts query-string overrides of database/user/host; disallow that escape.
  for (const key of url.searchParams.keys()) {
    if (key !== 'sslmode') throw new Error(`${label} contains an unsupported connection override.`)
  }
  if (url.hash) throw new Error(`${label} must not contain a fragment.`)
  const database = decodeURIComponent(url.pathname.slice(1))
  return { url: value, database, host: url.hostname.toLowerCase(), port: url.port || '5432' }
}

export function requireTestTargets(env, purpose = 'test') {
  const database = DATABASES[purpose]
  if (!database) throw new Error('An explicit test or e2e purpose is required.')
  const prefix = purpose === 'test' ? 'TEST' : 'E2E'
  // Remote CI hosts require an explicit allowlist; merely naming a DB _test is insufficient.
  const hosts = new Set([
    ...LOOPBACK,
    ...(env.TEST_DATABASE_HOSTS || '').split(',').filter(Boolean),
  ])
  const runtime = target(env[`${prefix}_DATABASE_URL`], `${prefix}_DATABASE_URL`, 'app_user', hosts)
  const migration = target(
    env[`${prefix}_MIGRATION_DATABASE_URL`],
    `${prefix}_MIGRATION_DATABASE_URL`,
    'app_owner',
    hosts,
  )
  const assertSame = (other) => {
    if (other.database !== database || other.host !== runtime.host || other.port !== runtime.port) {
      throw new Error(
        `${prefix} connections must address the same allowlisted ${database} database.`,
      )
    }
  }
  assertSame(runtime)
  assertSame(migration)
  const readonly =
    purpose === 'test' && env.TEST_READONLY_DATABASE_URL
      ? target(env.TEST_READONLY_DATABASE_URL, 'TEST_READONLY_DATABASE_URL', 'app_readonly', hosts)
      : undefined
  if (readonly) assertSame(readonly)
  return { database: runtime.url, migration: migration.url, readonly: readonly?.url }
}

export function requireResetTarget(value, options) {
  if (!options) throw new Error('Reset requires an explicit purpose and validated target.')
  if (options.purpose === 'test' || options.purpose === 'e2e') {
    const urls = requireTestTargets(options.env, options.purpose)
    if (value !== urls.migration)
      throw new Error('Reset URL must match the validated migration target.')
    return DATABASES[options.purpose]
  }
  if (options.purpose !== 'local' || options.env.APP_ENV !== 'local') {
    throw new Error('Manual reset requires APP_ENV=local and an explicit database confirmation.')
  }
  const parsed = target(value, 'MIGRATION_DATABASE_URL', 'app_owner', LOOPBACK)
  if (!options.confirmDatabase || parsed.database !== options.confirmDatabase) {
    throw new Error('Pass --confirm-database=<exact local database name> to reset it.')
  }
  if (['postgres', 'template0', 'template1'].includes(parsed.database)) {
    throw new Error('System databases cannot be reset.')
  }
  return parsed.database
}
