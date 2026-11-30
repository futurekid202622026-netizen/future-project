import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import {
  createDatabase,
  createFieldCipher,
  migrate,
  migrationStatus,
  requireTestTargets,
  seedSiteContent,
} from '@fk/db'
import { processFileScan } from '@fk/files'
import { createLogger, createRedis } from '@fk/node'
import { CSRF_HEADER, CSRF_VALUE } from '@fk/shared'
import sharp from 'sharp'
import request from 'supertest'
import type * as Pg from '../../../packages/db/node_modules/@types/pg/index.d.ts'
import { dispatchPendingScans } from '../../worker/src/file-dispatch'
import { dispatchInAppNotifications } from '../../worker/src/in-app-notifications'
import { createApp, createServices } from '../src/app'
import { currentCode } from '../src/auth/totp'
import { loadConfig } from '../src/config'
import { adminCtx, PASSWORD, seedFixture } from './fixture'

// Run from apps/api. The only database writes outside the generated names are
// catalog operations needed to create the two new databases. All records are synthetic.
const root = resolve(import.meta.dirname, '../../..')
const env = parseEnv(await readFile(join(root, '.env.local'), 'utf8'))
const apiEnv = parseEnv(await readFile(join(root, 'apps/api/.env.local'), 'utf8'))
const loopback = new Set(['localhost', '127.0.0.1', '[::1]'])
const pgAdmin = new URL(env.PG_SUPERUSER_URL!)
const testTargets = requireTestTargets(apiEnv)
const pgRuntime = new URL(testTargets.database)
const pgOwner = new URL(testTargets.migration)
// This client is only for loopback catalog operations and read-only snapshot checks.
const pg = createRequire(import.meta.url)('pg') as typeof Pg
const redisUrl = new URL(apiEnv.REDIS_URL!)
for (const url of [pgAdmin, pgRuntime, pgOwner]) {
  assert.ok(loopback.has(url.hostname) && !url.search && !url.hash, 'Loopback PostgreSQL required')
  assert.equal(url.hostname, pgAdmin.hostname, 'Database roles must share one local instance')
  assert.equal(url.port || '5432', pgAdmin.port || '5432', 'Database ports must match')
}
assert.ok(
  loopback.has(redisUrl.hostname) &&
    redisUrl.protocol === 'redis:' &&
    !redisUrl.search &&
    !redisUrl.hash,
)

const run = new Date().toISOString().replace(/\D/g, '').slice(0, 14)
const source = `futurekid_recovery_source_${run}`
const target = `futurekid_recovery_restore_${run}`
const output = join(root, '.data/qa', `local-recovery-${run}`)
await mkdir(output, { recursive: true, mode: 0o700 })
const backup = join(output, 'synthetic-database.dump')
const sourceFiles = join(output, 'source-files')
const archivedFiles = join(output, 'backup-files')
const restoredFiles = join(output, 'restored-files')
const keyBackup = join(output, 'synthetic-key.sealed')
const summary = join(output, 'summary.json')
const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const identifier = (name: string) => `"${name.replaceAll('"', '""')}"`
const logger = createLogger('silent', 'local-recovery')
const signingKey = randomBytes(48).toString('base64url')
const dataKey = randomBytes(32).toString('base64')
const wrapper = createFieldCipher({ currentVersion: 1, keys: { 1: randomBytes(32) } })
const keyContext = `local-recovery:${run}`

function urlFor(base: URL, database: string) {
  assert.ok([source, target, 'postgres'].includes(database))
  const url = new URL(base)
  url.pathname = `/${database}`
  return url.toString()
}

async function connection<T>(database: string, use: (client: Pg.Client) => Promise<T>) {
  const client = new pg.Client({
    connectionString: urlFor(pgAdmin, database),
    connectionTimeoutMillis: 5000,
    application_name: 'fk-local-recovery',
  })
  await client.connect()
  try {
    assert.equal((await client.query('SELECT current_database() AS name')).rows[0].name, database)
    return await use(client)
  } finally {
    await client.end()
  }
}

async function createDatabaseShell(database: string) {
  assert.ok(database === source || database === target)
  await connection('postgres', async (client) => {
    const name = identifier(database)
    // eslint-disable-next-line no-restricted-syntax -- Generated, checked database identifier; DDL cannot bind it.
    await client.query(`CREATE DATABASE ${name} OWNER app_owner ENCODING 'UTF8' TEMPLATE template0`)
    // eslint-disable-next-line no-restricted-syntax -- Same checked identifier.
    await client.query(`REVOKE ALL ON DATABASE ${name} FROM PUBLIC`)
    // eslint-disable-next-line no-restricted-syntax -- Same checked identifier.
    await client.query(`GRANT CONNECT ON DATABASE ${name} TO app_owner, app_user, app_readonly`)
  })
  await connection(database, async (client) => {
    await client.query('ALTER SCHEMA public OWNER TO app_owner')
    await client.query('REVOKE ALL ON SCHEMA public FROM PUBLIC')
    await client.query('GRANT USAGE ON SCHEMA public TO app_user, app_readonly')
  })
}

function backupCommand(program: 'pg_dump' | 'pg_restore', args: string[], database: string) {
  assert.ok(
    (program === 'pg_dump' && database === source) ||
      (program === 'pg_restore' && database === target),
  )
  const child = spawnSync(program, args, {
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^PG/i.test(key))),
      PGHOST: pgAdmin.hostname.replace(/^\[|\]$/g, ''),
      PGPORT: pgAdmin.port || '5432',
      PGUSER: decodeURIComponent(pgAdmin.username),
      PGPASSWORD: decodeURIComponent(pgAdmin.password),
      PGDATABASE: database,
      PGCONNECT_TIMEOUT: '5',
    },
    timeout: 120_000,
    windowsHide: true,
  })
  assert.equal(child.status, 0, `${program} failed; credentials and diagnostics withheld`)
}

async function manifest(directory: string) {
  const paths = (await readdir(directory, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(directory.length + 1))
    .sort()
  return Promise.all(
    paths.map(async (path) => [path, sha256(await readFile(join(directory, path)))]),
  )
}

async function fingerprint(database: string) {
  return connection(database, async (client) => {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const { rows } = await client.query<{ name: string }>(
      `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname='public' AND c.relkind IN ('r','p') AND NOT c.relispartition ORDER BY 1`,
    )
    const result = []
    for (const { name } of [...rows, { name: 'invoice_balances' }]) {
      const values = await client.query<{ row: string }>(
        // eslint-disable-next-line no-restricted-syntax -- Identifier from the catalog, escaped above; read-only query.
        `SELECT to_jsonb(t)::text AS row FROM public.${identifier(name)} t ORDER BY 1`,
      )
      result.push([
        name,
        values.rows.length,
        sha256(values.rows.map((entry) => entry.row).join('\n')),
      ] as const)
    }
    const rls = (
      await client.query(
        `SELECT c.relname,c.relrowsecurity,c.relforcerowsecurity,pg_get_userbyid(c.relowner) AS owner
         FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
         WHERE n.nspname='public' AND c.relkind IN ('r','p') ORDER BY c.relname`,
      )
    ).rows
    const policies = (
      await client.query(
        "SELECT * FROM pg_policies WHERE schemaname='public' ORDER BY tablename,policyname",
      )
    ).rows
    await client.query('COMMIT')
    return { result, rls, policies }
  })
}

function runtime(
  database: string,
  files: string,
  org: string,
  encryptionKey: string,
  stage: string,
) {
  const config = loadConfig({
    APP_ENV: 'test',
    DATABASE_URL: urlFor(pgRuntime, database),
    REDIS_URL: redisUrl.toString(),
    REDIS_KEY_PREFIX: `fk-recovery-${run}-${stage}`,
    JWT_ACCESS_SECRET: signingKey,
    DATA_ENCRYPTION_KEY: encryptionKey,
    FILE_STORAGE_DIR: files,
    PUBLIC_ORGANIZATION_ID: org,
    ARGON2_MEMORY_KIB: '8192',
    ARGON2_TIME_COST: '1',
    EMAIL_DELIVERY: 'manual',
  })
  const db = createDatabase({
    connectionString: config.DATABASE_URL,
    max: 3,
    applicationName: 'fk-recovery-runtime',
  })
  const redis = createRedis(config.REDIS_URL, 'fk-local-recovery')
  const deps = { config, logger, db, redis }
  const services = createServices(deps)
  const http = request(createApp(deps, { services }))
  return {
    db,
    http,
    services,
    close: async () => {
      await services.auth.idle()
      await Promise.allSettled([services.close(), db.close(), redis.quit()])
      redis.disconnect()
    },
  }
}

async function checked<T extends { status: number }>(
  call: PromiseLike<T>,
  status: number,
  step: string,
) {
  const response = await call
  assert.equal(response.status, status, `${step} (HTTP ${response.status}, expected ${status})`)
  return response
}

const csrf = { [CSRF_HEADER]: CSRF_VALUE }
const auth = (token: string) => ({ ...csrf, Authorization: `Bearer ${token}` })
const note = 'synthetic encrypted recovery note'
let stage = 'create isolated source'
try {
  await createDatabaseShell(source)
  await migrate(urlFor(pgOwner, source))
  const seedDb = createDatabase({
    connectionString: urlFor(pgRuntime, source),
    max: 2,
    applicationName: 'fk-recovery-seed',
  })
  const fixture = await seedFixture(seedDb, urlFor(pgOwner, source)).finally(() => seedDb.close())
  const context = adminCtx(fixture.org)
  stage = 'write synthetic recovery records'
  const original = runtime(source, sourceFiles, fixture.org, dataKey, 'source')
  let details: {
    secret: string
    confirmedAt: number
    studentId: string
    foreignStudentId: string
    paymentId: string
    fileId: string
    pendingId: string
  }
  try {
    await checked(original.http.get('/api/health/ready'), 200, 'source ready')
    await seedSiteContent(original.db, { ...context, userId: fixture.id.admin! })
    const first = await checked(
      original.http
        .post('/api/auth/login')
        .set(csrf)
        .send({ identifier: fixture.email('admin'), password: PASSWORD }),
      200,
      'source password',
    )
    assert.equal(first.body.status, 'mfa_setup_required')
    const setupToken = first.body.setupToken as string
    const started = await checked(
      original.http.post('/api/auth/mfa/setup/start').set(csrf).send({ setupToken }),
      200,
      'enrol TOTP',
    )
    const secret = started.body.secret as string
    const confirmedAt = Date.now()
    const confirmed = await checked(
      original.http
        .post('/api/auth/mfa/setup/confirm')
        .set(csrf)
        .send({ setupToken, code: currentCode(secret, confirmedAt) }),
      200,
      'confirm TOTP',
    )
    const headers = auth(confirmed.body.accessToken)
    const createStudent = async (branchId: string, name: string, phone: string) =>
      (
        await checked(
          original.http
            .post('/api/students')
            .set(headers)
            .send({
              branchId,
              name,
              dob: '2021-06-01',
              gender: 'girl',
              guardians: [{ name: 'Synthetic recovery guardian', phone, relation: 'mother' }],
              enrollment: { consent: true },
              health: { diseases: note },
            }),
          201,
          'create synthetic student',
        )
      ).body.id as string
    const studentId = await createStudent(fixture.id.a1!, 'Recovery child A', '01067500096')
    const foreignStudentId = await createStudent(fixture.id.a2!, 'Recovery child B', '01067500097')
    const invoice = await checked(
      original.http.post('/api/finance/invoices').set(headers).send({
        studentId,
        feeType: 'tuition',
        amountMinor: 50000,
        dueOn: '2030-01-10',
      }),
      201,
      'create synthetic invoice',
    )
    const payment = await checked(
      original.http
        .post(`/api/finance/invoices/${invoice.body.id}/collect`)
        .set(headers)
        .set('Idempotency-Key', randomUUID())
        .send({ amountMinor: 10000, expectedOutstandingMinor: 50000, method: 'cash' }),
      201,
      'record synthetic payment',
    )
    const image = await sharp({
      create: { width: 24, height: 24, channels: 3, background: '#237196' },
    })
      .png()
      .toBuffer()
    const upload = async () =>
      (
        await checked(
          original.http
            .post('/api/files')
            .set(headers)
            .field('purpose', 'student_photo')
            .field('branchId', fixture.id.a1!)
            .attach('file', image, { filename: 'synthetic-photo.png', contentType: 'image/png' }),
          202,
          'upload synthetic file',
        )
      ).body.id as string
    const fileId = await upload()
    assert.equal(
      await processFileScan(
        { db: original.db, storage: original.services.storage, logger },
        {
          orgId: fixture.org,
          fileId,
        },
      ),
      'clean',
    )
    const pendingId = await upload()
    await checked(
      original.http.post('/api/public/enquiries').set(csrf).send({
        kind: 'visit',
        name: 'Synthetic recovery visit',
        phone: '01067500098',
        message: 'Disposable recovery drill',
        consent: true,
      }),
      202,
      'store pending notification event',
    )
    details = {
      secret,
      confirmedAt,
      studentId,
      foreignStudentId,
      paymentId: payment.body.id,
      fileId,
      pendingId,
    }
  } finally {
    await original.close()
  }

  stage = 'snapshot database files and key'
  const sourceState = await fingerprint(source)
  const sourceObjects = await manifest(sourceFiles)
  assert.equal(sourceObjects.length, 2)
  const backupStarted = Date.now()
  backupCommand('pg_dump', ['-Fc', '--lock-wait-timeout=10s', '-f', backup], source)
  await cp(sourceFiles, archivedFiles, { recursive: true, errorOnExist: true, force: false })
  await writeFile(keyBackup, wrapper.encrypt(dataKey, keyContext), { mode: 0o600 })
  const backupMs = Date.now() - backupStarted

  stage = 'restore to new database and object directory'
  const recoveryStarted = Date.now()
  await createDatabaseShell(target)
  backupCommand('pg_restore', ['--exit-on-error', '-d', target, backup], target)
  await cp(archivedFiles, restoredFiles, { recursive: true, errorOnExist: true, force: false })
  const recoveredKey = wrapper.decrypt(await readFile(keyBackup, 'utf8'), keyContext)
  assert.deepEqual(
    await fingerprint(target),
    sourceState,
    'restored DB rows, ownership, RLS and policies',
  )
  assert.deepEqual(
    await manifest(restoredFiles),
    sourceObjects,
    'restored private files byte for byte',
  )
  const migrations = await migrationStatus(urlFor(pgOwner, target))
  assert.deepEqual(migrations.pending, [], 'restore uses current checksummed migrations')

  stage = 'verify restored API, credentials, files and durable jobs'
  const restored = runtime(target, restoredFiles, fixture.org, recoveredKey, 'restore')
  try {
    await checked(restored.http.get('/api/health/ready'), 200, 'restored runtime ready')
    const site = await checked(
      restored.http.get('/api/public/site'),
      200,
      'public content restored',
    )
    assert.ok(Object.keys(site.body).length > 0)
    const first = await checked(
      restored.http
        .post('/api/auth/login')
        .set(csrf)
        .send({ identifier: fixture.email('admin'), password: PASSWORD }),
      200,
      'restored password',
    )
    assert.equal(first.body.status, 'mfa_required')
    const confirmed = await checked(
      restored.http
        .post('/api/auth/mfa/verify')
        .set(csrf)
        .send({
          challengeToken: first.body.challengeToken,
          code: currentCode(details.secret, Math.max(Date.now(), details.confirmedAt + 30000)),
        }),
      200,
      'restored TOTP',
    )
    const headers = auth(confirmed.body.accessToken)
    const health = await checked(
      restored.http.get(`/api/students/${details.studentId}/health`).set(headers),
      200,
      'read restored encrypted record',
    )
    assert.equal(health.body.value.diseases, note)
    const cashier = await checked(
      restored.http
        .post('/api/auth/login')
        .set(csrf)
        .send({ identifier: fixture.email('acc1'), password: PASSWORD }),
      200,
      'restored accountant',
    )
    const cashierHeaders = auth(cashier.body.accessToken)
    const statement = await checked(
      restored.http.get(`/api/finance/students/${details.studentId}/statement`).set(cashierHeaders),
      200,
      'restored statement',
    )
    assert.equal(statement.body.totals.outstandingMinor, 40000)
    const receipt = await checked(
      restored.http.get(`/api/finance/payments/${details.paymentId}/receipt`).set(cashierHeaders),
      200,
      'restored receipt',
    )
    assert.equal(receipt.body.amountMinor, 10000)
    await checked(
      restored.http
        .get(`/api/finance/students/${details.foreignStudentId}/statement`)
        .set(cashierHeaders),
      404,
      'other branch denied',
    )
    await checked(
      restored.http.get(`/api/students/${details.studentId}/health`).set(cashierHeaders),
      403,
      'accountant cannot read health',
    )
    const signed = await checked(
      restored.http.get(`/api/files/${details.fileId}/url`).set(headers),
      200,
      'sign restored private file',
    )
    assert.ok(signed.body.url.startsWith('/api/files/raw?'))
    const downloaded = await checked(
      restored.http.get(signed.body.url),
      200,
      'download restored private file',
    )
    assert.equal(downloaded.headers['content-type'], 'image/png')
    assert.ok(sourceObjects.some(([, hash]) => hash === sha256(downloaded.body)))
    await checked(
      restored.http.get(`/api/files/${details.pendingId}/url`).set(headers),
      409,
      'pending file stays unavailable',
    )
    const replayScans = () =>
      dispatchPendingScans({
        db: restored.db,
        orgIds: [fixture.org],
        enqueue: async (job) => {
          assert.equal(job.fileId, details.pendingId)
          assert.equal(
            await processFileScan(
              { db: restored.db, storage: restored.services.storage, logger },
              job,
            ),
            'clean',
          )
        },
      })
    assert.equal(await replayScans(), 1)
    assert.equal(await replayScans(), 0)
    await checked(
      restored.http.get(`/api/files/${details.pendingId}/url`).set(headers),
      200,
      'scan recovered file',
    )
    const inbox = async () =>
      (
        await checked(
          restored.http.get('/api/notifications?kind=site').set(headers),
          200,
          'restored inbox',
        )
      ).body.items
    assert.equal((await inbox()).length, 0)
    await dispatchInAppNotifications({ db: restored.db, orgIds: [fixture.org] })
    await dispatchInAppNotifications({ db: restored.db, orgIds: [fixture.org] })
    const notices = await inbox()
    assert.equal(notices.length, 1)
    assert.equal(notices[0].kind, 'site_request')
  } finally {
    await restored.close()
  }
  const recoveryMs = Date.now() - recoveryStarted
  assert.deepEqual(await fingerprint(source), sourceState, 'source rows and policies unchanged')
  assert.deepEqual(await manifest(sourceFiles), sourceObjects, 'source objects unchanged')
  const result = {
    status: 'passed',
    source,
    target,
    schemaVersion: migrations.applied.at(-1)?.version,
    matchedRelations: sourceState.result.length,
    matchedRows: sourceState.result.reduce((total, [, count]) => total + count, 0),
    matchedPolicies: sourceState.policies.length,
    matchedPrivateFiles: sourceObjects.length,
    backupMs,
    recoveryMs,
    dumpSha256: sha256(await readFile(backup)),
    checks: [
      'source unchanged',
      'fresh runtime',
      'TOTP',
      'encrypted health',
      'finance balance and receipt',
      'branch and role isolation',
      'private object',
      'pending scan replay',
      'notification replay without duplicates',
    ],
  }
  await writeFile(summary, JSON.stringify(result, null, 2) + '\n')
  process.stdout.write(JSON.stringify(result) + '\n')
} catch (error) {
  // No request payloads, tokens, object locations, or connection strings in run output.
  const reason =
    error instanceof assert.AssertionError ? error.message.split('\n')[0] : 'See the failing stage.'
  await writeFile(summary, JSON.stringify({ status: 'failed', stage, reason }) + '\n')
  process.stderr.write(`Recovery drill failed at ${stage}: ${reason}\n`)
  process.exitCode = 1
}
