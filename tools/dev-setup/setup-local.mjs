// Prepares a developer machine (or CI job) without Docker:
//   - creates the PostgreSQL roles app_owner / app_user / app_readonly
//   - creates the databases futurekid, futurekid_test and futurekid_e2e owned by app_owner
//   - applies role-level timeouts and least-privilege grants
//   - writes .env.local files for apps/api, apps/worker and apps/web
// Idempotent: re-running keeps existing passwords and only fixes drift.
//
// Superuser connection: PG_SUPERUSER_URL (default postgres://postgres@127.0.0.1:5432/postgres,
// which matches Laragon's PostgreSQL). Generated passwords live in the repo-root
// .env.local (git-ignored) and are never printed.
import { randomBytes } from 'node:crypto'
import net from 'node:net'
import tls from 'node:tls'
import { join, resolve } from 'node:path'
import pg from 'pg'
import { localKeys, readEnvFile, writeEnvFile } from './env.mjs'

const root = resolve(import.meta.dirname, '../..')
const ROLES = ['app_owner', 'app_user', 'app_readonly']
const DATABASES = ['futurekid', 'futurekid_test', 'futurekid_e2e']

function redisReachable(url) {
  const { hostname, port, protocol, username, password } = new URL(url)
  return new Promise((resolvePromise) => {
    const secure = protocol === 'rediss:'
    const options = { host: hostname, port: Number(port || 6379) }
    const socket = secure ? tls.connect({ ...options, servername: hostname }) : net.connect(options)
    let settled = false
    const done = (ok) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolvePromise(ok)
    }
    socket.setTimeout(2000, () => done(false))
    socket.once('error', () => done(false))
    socket.once(secure ? 'secureConnect' : 'connect', () => {
      const command = (parts) =>
        `*${parts.length}\r\n${parts.map((part) => `$${Buffer.byteLength(part)}\r\n${part}\r\n`).join('')}`
      if (password) {
        socket.write(
          command(
            username
              ? ['AUTH', decodeURIComponent(username), decodeURIComponent(password)]
              : ['AUTH', decodeURIComponent(password)],
          ),
        )
      }
      socket.write(command(['PING']))
    })
    let reply = ''
    socket.on('data', (data) => {
      reply += data.toString()
      if (reply.includes('+PONG\r\n')) done(true)
      else if (reply.includes('-')) done(false)
    })
    socket.once('end', () => done(false))
  })
}

const rootEnvFile = join(root, '.env.local')
const secrets = readEnvFile(rootEnvFile)
const superUrl =
  process.env.PG_SUPERUSER_URL ??
  secrets.PG_SUPERUSER_URL ??
  'postgres://postgres@127.0.0.1:5432/postgres'
const redisUrl = process.env.REDIS_URL ?? secrets.REDIS_URL ?? 'redis://127.0.0.1:6379'
const pgHost = new URL(superUrl)
const hostPort = `${pgHost.hostname}:${pgHost.port || 5432}`

const { dataKey, jwtSecret } = localKeys(
  process.env,
  secrets,
  readEnvFile(join(root, 'apps/api/.env.local')),
  readEnvFile(join(root, 'apps/worker/.env.local')),
)

const passwords = {}
for (const role of ROLES) {
  const key = `${role.toUpperCase()}_PASSWORD`
  passwords[role] = process.env[key] ?? secrets[key] ?? randomBytes(24).toString('hex')
}

async function withClient(database, fn) {
  const url = new URL(superUrl)
  url.pathname = `/${database}`
  const client = new pg.Client({ connectionString: url.toString(), connectionTimeoutMillis: 5000 })
  await client.connect()
  try {
    return await fn(client)
  } finally {
    await client.end()
  }
}

await withClient(new URL(superUrl).pathname.slice(1) || 'postgres', async (client) => {
  const version = (await client.query('show server_version_num')).rows[0].server_version_num
  if (Number(version) < 160000) throw new Error(`PostgreSQL 16+ required (found ${version})`)

  for (const role of ROLES) {
    const exists = (await client.query('select 1 from pg_roles where rolname = $1', [role]))
      .rowCount
    const password = client.escapeLiteral(passwords[role])
    // app_user / app_readonly must never bypass RLS (Section 2.4).
    const attributes = 'LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS'
    await client.query(
      exists
        ? `ALTER ROLE ${role} WITH ${attributes} PASSWORD ${password}`
        : `CREATE ROLE ${role} WITH ${attributes} PASSWORD ${password}`,
    )
  }
  await client.query(
    "DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_maintenance') THEN CREATE ROLE app_maintenance NOLOGIN; END IF; END $$",
  )
  await client.query('GRANT app_maintenance TO app_owner')
  for (const role of ['app_user', 'app_readonly']) {
    await client.query(`ALTER ROLE ${role} SET statement_timeout = '15s'`)
    await client.query(`ALTER ROLE ${role} SET idle_in_transaction_session_timeout = '30s'`)
  }
  await client.query(`ALTER ROLE app_readonly SET default_transaction_read_only = on`)

  for (const database of DATABASES) {
    const exists = (await client.query('select 1 from pg_database where datname = $1', [database]))
      .rowCount
    if (!exists)
      await client.query(
        `CREATE DATABASE ${database} OWNER app_owner ENCODING 'UTF8' TEMPLATE template0`,
      )
    await client.query(`REVOKE ALL ON DATABASE ${database} FROM PUBLIC`)
    await client.query(`GRANT CONNECT ON DATABASE ${database} TO app_owner, app_user, app_readonly`)
  }
})

for (const database of DATABASES) {
  await withClient(database, async (client) => {
    await client.query('ALTER SCHEMA public OWNER TO app_owner')
    await client.query('REVOKE ALL ON SCHEMA public FROM PUBLIC')
    await client.query('GRANT USAGE ON SCHEMA public TO app_user, app_readonly')
  })
}

const url = (role, database) => {
  const connection = new URL(superUrl)
  connection.username = role
  connection.password = passwords[role]
  connection.pathname = `/${database}`
  return connection.toString()
}

writeEnvFile(
  rootEnvFile,
  {
    PG_SUPERUSER_URL: superUrl,
    REDIS_URL: redisUrl,
    APP_OWNER_PASSWORD: passwords.app_owner,
    APP_USER_PASSWORD: passwords.app_user,
    APP_READONLY_PASSWORD: passwords.app_readonly,
    DATA_ENCRYPTION_KEY: dataKey,
    JWT_ACCESS_SECRET: jwtSecret,
  },
  'Local database role passwords',
)
writeEnvFile(
  join(root, 'apps/api/.env.local'),
  {
    APP_ENV: 'local',
    PORT: '4000',
    DATABASE_URL: url('app_user', 'futurekid'),
    TEST_DATABASE_URL: url('app_user', 'futurekid_test'),
    TEST_MIGRATION_DATABASE_URL: url('app_owner', 'futurekid_test'),
    TEST_READONLY_DATABASE_URL: url('app_readonly', 'futurekid_test'),
    E2E_DATABASE_URL: url('app_user', 'futurekid_e2e'),
    E2E_MIGRATION_DATABASE_URL: url('app_owner', 'futurekid_e2e'),
    MIGRATION_DATABASE_URL: url('app_owner', 'futurekid'),
    DATA_ENCRYPTION_KEY: dataKey,
    JWT_ACCESS_SECRET: jwtSecret,
    REDIS_URL: redisUrl,
    LOG_LEVEL: 'info',
  },
  'API — local development',
)
writeEnvFile(
  join(root, 'apps/worker/.env.local'),
  {
    APP_ENV: 'local',
    DATABASE_URL: url('app_user', 'futurekid'),
    TEST_DATABASE_URL: url('app_user', 'futurekid_test'),
    TEST_MIGRATION_DATABASE_URL: url('app_owner', 'futurekid_test'),
    DATA_ENCRYPTION_KEY: dataKey,
    REDIS_URL: redisUrl,
    FILE_STORAGE_DIR: join(root, 'apps/api/.data/files'),
    WORKER_HEALTH_PORT: '4100',
    LOG_LEVEL: 'info',
  },
  'Worker — local development',
)
writeEnvFile(
  join(root, 'apps/web/.env.local'),
  {
    API_INTERNAL_URL: 'http://127.0.0.1:4000',
    PUBLIC_BASE_URL:
      readEnvFile(join(root, 'apps/web/.env.local')).PUBLIC_BASE_URL ?? 'http://localhost:3000',
  },
  'Web — local development',
)

const redisOk = await redisReachable(redisUrl)
process.stdout.write(
  [
    `PostgreSQL: roles ${ROLES.join(', ')} and databases ${DATABASES.join(', ')} are ready (${hostPort}).`,
    `Redis: ${redisOk ? 'reachable' : 'NOT reachable — check REDIS_URL and start Redis'}.`,
    'Wrote .env.local files for apps/api, apps/worker, apps/web.',
    '',
  ].join('\n'),
)
if (!redisOk) process.exitCode = 1
