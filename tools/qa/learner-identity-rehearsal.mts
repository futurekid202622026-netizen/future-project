/* eslint-disable no-console -- local verification command, outputs aggregate evidence only */
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { createRequire } from 'node:module'
import { readEnvFile } from '../dev-setup/env.mjs'
import { loadMigrations, migrate } from '../../packages/db/src/migrate'

// Fresh local databases only: no DROP, reset, role changes or shared-data writes.
const root = resolve(import.meta.dirname, '../..')
const pg = createRequire(join(root, 'packages/db/package.json'))(
  'pg',
) as typeof import('../../packages/db/node_modules/pg')
const admission = process.argv.includes('--admission')
const familyRights = process.argv.includes('--family-rights')
const staffAssignments = process.argv.includes('--staff-assignments')
const serviceScopes = process.argv.includes('--service-scopes')
const servicePolicies = process.argv.includes('--service-policies')
const familyServices = process.argv.includes('--family-services')
const supervision = process.argv.includes('--supervision')
const registrationRules = process.argv.includes('--registration-rules')
const serviceRequests = process.argv.includes('--service-requests')
const serviceOffers = process.argv.includes('--service-offers')
const ledgerAccounts = process.argv.includes('--ledger-accounts')
const serviceInvoices = process.argv.includes('--service-invoices')
const serviceEnrollments = process.argv.includes('--service-enrollments')
const serviceMonthlyBilling = process.argv.includes('--service-monthly-billing')
const serviceGroupAssignments = process.argv.includes('--service-group-assignments')
const learnerRegistryScopes = process.argv.includes('--learner-registry-scopes')
const subscriptionPickup = process.argv.includes('--subscription-pickup')
const scheduleReminders = process.argv.includes('--schedule-reminders')
const homeworkSubmissions = process.argv.includes('--homework-submissions')
const homeworkAttachments = process.argv.includes('--homework-attachments')
const homeworkRoster = process.argv.includes('--homework-roster')
const homeworkNotices = process.argv.includes('--homework-notices')
const enrollmentFees = process.argv.includes('--enrollment-fees')
const evaluationDrafts = process.argv.includes('--evaluation-drafts')
const transportPickup = process.argv.includes('--transport-pickup-recipients')
const evaluationReports = process.argv.includes('--evaluation-reports')
const attendanceNotifications = process.argv.includes('--attendance-notifications')
const timetableCapabilities = process.argv.includes('--timetable-capabilities')
const weeklyTimetable = process.argv.includes('--weekly-timetable')
const timetableSessions = process.argv.includes('--timetable-sessions')
const notificationAnnouncements = process.argv.includes('--notification-announcements')
const notificationRegistrations = process.argv.includes('--notification-registrations')
const notificationMeetings = process.argv.includes('--notification-meetings')
const notificationPayments = process.argv.includes('--notification-payments')
const notificationCenter = process.argv.includes('--notification-center')
if (
  [
    admission,
    familyRights,
    staffAssignments,
    serviceScopes,
    servicePolicies,
    familyServices,
    supervision,
    registrationRules,
    serviceRequests,
    serviceOffers,
    ledgerAccounts,
    serviceInvoices,
    serviceEnrollments,
    serviceMonthlyBilling,
    serviceGroupAssignments,
    learnerRegistryScopes,
    notificationCenter,
    notificationPayments,
    notificationMeetings,
    notificationRegistrations,
    notificationAnnouncements,
    timetableSessions,
    subscriptionPickup,
    scheduleReminders,
    homeworkSubmissions,
    homeworkAttachments,
    homeworkRoster,
    homeworkNotices,
    enrollmentFees,
    evaluationDrafts,
    transportPickup,
    evaluationReports,
    attendanceNotifications,
    timetableCapabilities,
    weeklyTimetable,
  ].filter(Boolean).length > 1
)
  throw new Error('Select one transition mode')
const followUp =
  transportPickup || evaluationDrafts || enrollmentFees || homeworkNotices || homeworkRoster || homeworkAttachments || homeworkSubmissions || scheduleReminders || admission ||
  familyRights ||
  staffAssignments ||
  serviceScopes ||
  servicePolicies ||
  familyServices ||
  supervision ||
  registrationRules ||
  serviceRequests ||
  serviceOffers ||
  ledgerAccounts ||
  serviceInvoices ||
  serviceEnrollments ||
  serviceMonthlyBilling ||
  serviceGroupAssignments ||
  learnerRegistryScopes ||
  notificationCenter ||
  notificationPayments ||
  notificationMeetings ||
  notificationRegistrations ||
  notificationAnnouncements ||
  subscriptionPickup ||
  evaluationReports ||
  attendanceNotifications ||
  timetableCapabilities ||
  weeklyTimetable ||
  timetableSessions
const selection = followUp
  ? JSON.parse(
      readFileSync(join(root, '.data/local-preview/learner-preview-selection.json'), 'utf8'),
    )
  : null
if (
  followUp &&
  !/^futurekid_platform_(?:20261013_0b|20261014_0c|20261015_0c|20261018_0c|20261019_0c|20261023_0c|20261024_0c|20261024_0d|20261025_0d|20261026_0d|20261028_0d|20261030_0c|20261031_0c|20261101_0c|20261102_0c|20261103_0c|20261108_0c|20261110_0c)_\d{14}$/.test(
    selection.database,
  )
)
  throw new Error('Transition rehearsal requires the selected local learner clone')
const source = followUp ? selection.database : 'futurekid_preview_20261007'
const run = new Date().toISOString().replace(/\D/g, '').slice(0, 14)
const batch =
  transportPickup || evaluationDrafts || enrollmentFees || homeworkNotices || homeworkRoster || homeworkAttachments || homeworkSubmissions || scheduleReminders || learnerRegistryScopes ||
  notificationCenter ||
  notificationPayments ||
  notificationMeetings ||
  notificationRegistrations ||
  notificationAnnouncements ||
  subscriptionPickup ||
  evaluationReports ||
  attendanceNotifications ||
  timetableCapabilities ||
  weeklyTimetable ||
  timetableSessions
    ? '0c'
    : serviceRequests ||
        serviceOffers ||
        ledgerAccounts ||
        serviceInvoices ||
        serviceEnrollments ||
        serviceMonthlyBilling ||
        serviceGroupAssignments
      ? '0d'
      : familyRights ||
          staffAssignments ||
          serviceScopes ||
          servicePolicies ||
          familyServices ||
          supervision ||
          registrationRules ||
          serviceRequests
        ? '0c'
        : '0b'
const clientDate = transportPickup || evaluationDrafts || enrollmentFees || homeworkNotices || homeworkRoster ? '20261110' : homeworkAttachments || homeworkSubmissions || scheduleReminders ? '20261108' : subscriptionPickup || evaluationReports
  ? '20261103'
  : notificationMeetings ||
      notificationRegistrations ||
      notificationAnnouncements ||
      subscriptionPickup ||
  evaluationReports ||
      attendanceNotifications ||
      timetableCapabilities ||
      weeklyTimetable ||
      timetableSessions
    ? evaluationReports ||
      attendanceNotifications ||
      timetableCapabilities ||
      weeklyTimetable ||
      timetableSessions
      ? '20261102'
      : '20261101'
    : notificationPayments
      ? '20261031'
      : learnerRegistryScopes || notificationCenter || notificationPayments
        ? '20261030'
        : serviceGroupAssignments
          ? '20261028'
          : serviceInvoices || serviceEnrollments || serviceMonthlyBilling
            ? '20261026'
            : serviceOffers || ledgerAccounts
              ? '20261025'
              : serviceRequests || registrationRules || supervision
                ? '20261024'
                : familyServices || servicePolicies
                  ? '20261023'
                  : serviceScopes
                    ? '20261019'
                    : staffAssignments
                      ? '20261015'
                      : familyRights
                        ? '20261014'
                        : '20261013'
const target = `futurekid_platform_${clientDate}_${batch}_${run}`
const restored = `futurekid_restore_${clientDate}_${batch}_${run}`
const output = join(
  root,
  `.data/qa/${transportPickup ? 'transport-pickup-recipients' : evaluationDrafts ? 'evaluation-draft-permission' : enrollmentFees ? 'enrollment-fees-permission' : homeworkNotices ? 'homework-notices-20261110' : homeworkRoster ? 'homework-roster-20261110' : homeworkAttachments ? 'homework-attachments-20261108' : homeworkSubmissions ? 'homework-submissions-20261108' : scheduleReminders ? 'schedule-reminders-20261108' : subscriptionPickup ? 'subscription-pickup-20261103' : evaluationReports ? 'evaluation-reports-20261103' : attendanceNotifications ? 'attendance-notifications-20261102' : timetableCapabilities ? 'timetable-capabilities-20261102' : weeklyTimetable ? 'weekly-timetable-20261102' : timetableSessions ? 'timetable-sessions-20261102' : notificationAnnouncements ? 'notification-announcements-20261101' : notificationRegistrations ? 'notification-registrations-20261101' : notificationMeetings ? 'notification-meetings-20261101' : notificationPayments ? 'notification-payments-20261031' : notificationCenter ? 'notification-center-20261030' : learnerRegistryScopes ? 'learner-registry-scopes-20261030' : serviceGroupAssignments ? 'service-group-assignments-20261028' : serviceMonthlyBilling ? 'service-monthly-billing-20261026' : serviceEnrollments ? 'service-enrollments-20261026' : serviceInvoices ? 'service-invoices-20261026' : ledgerAccounts ? 'finance-ledger-accounts-20261025' : serviceOffers ? 'service-offers-20261025' : serviceRequests ? 'service-requests-20261024' : registrationRules ? 'registration-rules-20261024' : supervision ? 'supervision-20261024' : familyServices ? 'learner-family-services-20261023' : servicePolicies ? 'service-policies-20261023' : serviceScopes ? 'service-scopes-20261018' : staffAssignments ? 'staff-nursery-assignments-20261015' : familyRights ? 'family-nursery-rights-20261014' : admission ? 'learner-nursery-admission-20261013' : 'learner-identity-20261013'}`,
)
const secret = readEnvFile(join(root, '.env.local'))
const api = readEnvFile(join(root, 'apps/api/.env.local'))
const admin = new URL(process.env.PG_SUPERUSER_URL ?? secret.PG_SUPERUSER_URL)
const owner = new URL(api.MIGRATION_DATABASE_URL)
const binaries = process.env.FK_PG_BIN ?? 'C:/laragon/bin/postgresql/postgresql/bin'
for (const url of [admin, owner]) {
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    url.search ||
    url.hash ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  )
    throw new Error('Rehearsal requires local PostgreSQL')
}
if (
  owner.username !== 'app_owner' ||
  admin.hostname !== owner.hostname ||
  admin.port !== owner.port
)
  throw new Error('Rehearsal requires the saved local owner connection')
mkdirSync(output, { recursive: true })
const expectedVersion = transportPickup ? '0184' : evaluationDrafts ? '0183' : enrollmentFees ? '0182' : homeworkNotices ? '0181' : homeworkRoster ? '0180' : homeworkAttachments ? '0179' : homeworkSubmissions ? '0178' : scheduleReminders ? '0177' : subscriptionPickup ? '0176' : evaluationReports
  ? '0174'
  : attendanceNotifications
    ? '0173'
    : timetableCapabilities
      ? '0172'
      : weeklyTimetable
        ? '0171'
        : timetableSessions
          ? '0170'
          : notificationAnnouncements
            ? '0169'
            : notificationRegistrations
              ? '0168'
              : notificationMeetings
                ? '0167'
                : notificationPayments
                  ? '0166'
                  : notificationCenter
                    ? '0165'
                    : learnerRegistryScopes
                      ? '0164'
                      : serviceGroupAssignments
                        ? '0163'
                        : serviceMonthlyBilling
                          ? '0162'
                          : serviceEnrollments
                            ? '0161'
                            : serviceInvoices
                              ? '0160'
                              : ledgerAccounts
                                ? '0159'
                                : serviceOffers
                                  ? '0158'
                                  : serviceRequests
                                    ? '0157'
                                    : registrationRules
                                      ? '0156'
                                      : supervision
                                        ? '0155'
                                        : familyServices
                                          ? '0154'
                                          : servicePolicies
                                            ? '0153'
                                            : serviceScopes
                                              ? '0151'
                                              : staffAssignments
                                                ? '0150'
                                                : familyRights
                                                  ? '0149'
                                                  : admission
                                                    ? '0148'
                                                    : '0147'
const snapshot = join(output, `private-before-${expectedVersion}-${run}.dump`)
const evidence: Record<string, unknown> = {
  source,
  target,
  restored,
  startedAt: new Date().toISOString(),
  expectedTargetVersion: expectedVersion,
}

function databaseUrl(url: URL, database: string) {
  const result = new URL(url)
  result.pathname = `/${database}`
  return result.toString()
}
async function connected<T>(
  database: string,
  fn: (client: import('../../packages/db/node_modules/pg').Client) => Promise<T>,
  asOwner = false,
) {
  const client = new pg.Client({
    connectionString: databaseUrl(asOwner ? owner : admin, database),
    connectionTimeoutMillis: 5000,
    application_name: 'fk-learner-rehearsal',
  })
  await client.connect()
  try {
    const actual = (await client.query('SELECT current_database() AS name')).rows[0]?.name
    if (actual !== database) throw new Error('Connected database did not match rehearsal target')
    return await fn(client)
  } finally {
    await client.end()
  }
}
const identifier = (name: string) => `"${name.replaceAll('"', '""')}"`
function pgTool(name: string, args: string[], database: string) {
  const env = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('PG')),
    ),
    PGHOST: admin.hostname,
    PGPORT: admin.port || '5432',
    PGUSER: decodeURIComponent(admin.username),
    PGPASSWORD: decodeURIComponent(admin.password),
    PGDATABASE: database,
    PGCONNECT_TIMEOUT: '5',
  }
  const result = spawnSync(join(binaries, `${name}.exe`), args, {
    env,
    encoding: 'utf8',
    timeout: 180000,
    windowsHide: true,
  })
  if (result.status !== 0) throw new Error(`${name} failed; private diagnostics withheld`)
}
type Fingerprints = Record<string, { rows: number; sha256: string }>
async function fingerprint(database: string, tables?: string[]) {
  return connected(database, async (client) => {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    try {
      const names =
        tables ??
        (
          await client.query<{ name: string }>(
            `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
          WHERE n.nspname='public' AND c.relkind IN ('r','p') AND NOT c.relispartition
          AND c.relname <> 'schema_migrations' ORDER BY 1`,
          )
        ).rows
          .map((r) => r.name)
          .concat('invoice_balances')
      const result: Fingerprints = {}
      for (const name of names) {
        const pickupColumn = transportPickup && name === 'transport_routes' ? " - 'pickup_staff_user_id'" : ''
        const rows = (
          await client.query<{ row: string }>(
            `SELECT (to_jsonb(t)${pickupColumn}${homeworkAttachments && name === 'nursery_homework_submissions' ? " - 'attachment_id'" : scheduleReminders && name === 'organization_notification_settings' ? " - ARRAY['meeting_reminders','meeting_hours','session_reminders','session_hours']" : subscriptionPickup && name === 'student_guardians' ? " - 'pickup_authority_revision'" : subscriptionPickup && name === 'notification_preferences' ? " - 'pickup'" : evaluationReports && name === 'evaluations' ? " - ARRAY['published_report_id','publication_revision']" : evaluationReports && name === 'notification_preferences' ? " - 'evaluations'" : attendanceNotifications && name.startsWith('student_attendance') ? " - ARRAY['attendance_notification_revision','absence_approved_revision','absence_approved_at','absence_approved_by']" : attendanceNotifications && name === 'notification_preferences' ? " - 'attendance'" : weeklyTimetable && name === 'timetable_sessions' ? " - ARRAY['plan_id','plan_slot_id','plan_week_start','plan_generation','plan_exception','superseded_by_plan_revision']" : timetableSessions && name === 'notification_preferences' ? " - 'timetable'" : notificationAnnouncements && name === 'notification_preferences' ? " - 'announcements'" : notificationRegistrations && name === 'notification_preferences' ? " - 'registrations'" : notificationMeetings && name === 'notification_preferences' ? " - 'meetings'" : serviceMonthlyBilling && name === 'invoices' ? " - 'service_monthly_period_id'" : serviceMonthlyBilling && name === 'service_enrollments' ? " - 'monthly_agreement_id'" : serviceInvoices && name === 'invoices' ? " - ARRAY['service_issue_id','service_line','service_account_id']" : serviceInvoices && name === 'payments' ? " - ARRAY['service_account_id','service_invoice_id']" : ''})::text AS row FROM public.${identifier(name)} t ORDER BY 1`,
          )
        ).rows
        const hash = createHash('sha256')
        for (const row of rows) hash.update(row.row).update('\n')
        result[name] = { rows: rows.length, sha256: hash.digest('hex') }
      }
      await client.query('COMMIT')
      return result
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    }
  })
}
function equal(label: string, a: unknown, b: unknown) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${label} comparison failed`)
}
async function createFresh(database: string) {
  if (!new RegExp(`^futurekid_(platform|restore)_${clientDate}_${batch}_\\d{14}$`).test(database))
    throw new Error('Target must be a new named rehearsal database')
  await connected('postgres', async (client) => {
    if ((await client.query('SELECT 1 FROM pg_database WHERE datname=$1', [database])).rowCount)
      throw new Error('Refusing to overwrite an existing database')
    await client.query(
      `CREATE DATABASE ${identifier(database)} OWNER app_owner ENCODING 'UTF8' TEMPLATE template0`,
    )
    await client.query(`REVOKE ALL ON DATABASE ${identifier(database)} FROM PUBLIC`)
    await client.query(
      `GRANT CONNECT ON DATABASE ${identifier(database)} TO app_owner, app_user, app_readonly`,
    )
  })
}
try {
  const sourceVersion = await connected(
    source,
    async (client) =>
      (await client.query('SELECT max(version) AS version FROM public.schema_migrations')).rows[0]
        ?.version,
  )
  const requiredSourceVersion = transportPickup ? '0183' : evaluationDrafts ? '0182' : enrollmentFees ? '0181' : homeworkNotices ? '0180' : homeworkRoster ? '0179' : homeworkAttachments ? '0178' : homeworkSubmissions ? '0177' : scheduleReminders ? '0176' : subscriptionPickup ? '0174' : evaluationReports
    ? '0173'
    : attendanceNotifications
      ? '0172'
      : timetableCapabilities
        ? '0171'
        : weeklyTimetable
          ? '0170'
          : timetableSessions
            ? '0169'
            : notificationAnnouncements
              ? '0168'
              : notificationRegistrations
                ? '0167'
                : notificationMeetings
                  ? '0166'
                  : notificationPayments
                    ? '0165'
                    : notificationCenter
                      ? '0164'
                      : learnerRegistryScopes
                        ? '0163'
                        : serviceGroupAssignments
                          ? '0162'
                          : serviceMonthlyBilling
                            ? '0161'
                            : serviceEnrollments
                              ? '0160'
                              : serviceInvoices
                                ? '0159'
                                : ledgerAccounts
                                  ? '0158'
                                  : serviceOffers
                                    ? '0157'
                                    : serviceRequests
                                      ? '0156'
                                      : registrationRules
                                        ? '0155'
                                        : supervision
                                          ? '0154'
                                          : familyServices
                                            ? '0153'
                                            : servicePolicies
                                              ? '0151'
                                              : serviceScopes
                                                ? '0150'
                                                : staffAssignments
                                                  ? '0149'
                                                  : familyRights
                                                    ? '0148'
                                                    : admission
                                                      ? '0147'
                                                      : '0145'
  if (sourceVersion !== requiredSourceVersion)
    throw new Error('Source must match the exact prior transition version')
  evidence.sourceVersion = sourceVersion
  const before = await fingerprint(source)
  evidence.before = before
  pgTool('pg_dump', ['-Fc', '--lock-wait-timeout=10s', '-f', snapshot], source)
  pgTool('pg_restore', ['-l', snapshot], 'postgres')
  evidence.snapshot = {
    bytes: readFileSync(snapshot).length,
    sha256: createHash('sha256').update(readFileSync(snapshot)).digest('hex'),
  }
  await createFresh(target)
  pgTool('pg_restore', ['--exit-on-error', '-d', target, snapshot], target)
  equal('full initial restore', before, await fingerprint(target))
  // Reproduce this specific transition even after later migrations are added.
  const migrationDirectory = join(output, `migrations-through-${evidence.expectedTargetVersion}`)
  mkdirSync(migrationDirectory, { recursive: true })
  for (const file of await loadMigrations(join(root, 'packages/db/migrations'))) {
    if (file.version <= String(evidence.expectedTargetVersion))
      writeFileSync(join(migrationDirectory, `${file.version}_${file.name}.sql`), file.sql)
  }
  const migration = await migrate(databaseUrl(owner, target), { dir: migrationDirectory })
  const version = await connected(
    target,
    async (client) =>
      (await client.query('SELECT max(version) AS version FROM public.schema_migrations')).rows[0]
        ?.version,
  )
  if (version !== evidence.expectedTargetVersion) throw new Error('Unexpected migrated version')
  evidence.applied = migration.appliedNow
  equal('source rows after migration', before, await fingerprint(target, Object.keys(before)))
  const parity = await connected(
    target,
    async (client) =>
      (
        await client.query(
          `SELECT (SELECT count(*)::text FROM students) AS students,
      (SELECT count(*)::text FROM learners) AS learners,
      (SELECT count(*)::text FROM nursery_enrollments) AS nursery,
      (SELECT count(*)::text FROM students s LEFT JOIN learners l ON l.id=s.id AND l.organization_id=s.organization_id
        WHERE l.id IS NULL OR ROW(s.name,s.dob,s.gender,s.address,s.photo_file_id)
          IS DISTINCT FROM ROW(l.name,l.dob,l.gender,l.address,l.photo_file_id)
        OR (NOT $1::boolean AND (l.origin<>'legacy_nursery' OR l.registration_branch_id IS NOT NULL
          OR ROW(s.created_at,s.updated_at,s.created_by,s.updated_by)
            IS DISTINCT FROM ROW(l.created_at,l.updated_at,l.created_by,l.updated_by)))) AS identity_mismatches,
      (SELECT count(*)::text FROM learners l WHERE l.origin='legacy_nursery' AND NOT EXISTS
        (SELECT 1 FROM students s WHERE s.id=l.id AND s.organization_id=l.organization_id)) AS missing_legacy_students,
      (SELECT count(*)::text FROM students s FULL JOIN nursery_enrollments n ON n.id=s.id AND n.organization_id=s.organization_id
        WHERE s.id IS NULL OR n.id IS NULL OR n.learner_id<>s.id OR n.legacy_student_id<>s.id
        OR ROW(s.branch_id,s.class_id,s.status,s.enrollment_date,s.withdrawn_on,s.deleted_at)
          IS DISTINCT FROM ROW(n.branch_id,n.class_id,n.status,n.enrollment_date,n.withdrawn_on,n.deleted_at)
        OR (NOT $1::boolean AND ROW(s.created_at,s.updated_at,s.created_by,s.updated_by)
          IS DISTINCT FROM ROW(n.created_at,n.updated_at,n.created_by,n.updated_by))) AS nursery_mismatches`,
          [followUp],
        )
      ).rows[0],
  )
  if (
    parity.identity_mismatches !== '0' ||
    parity.nursery_mismatches !== '0' ||
    parity.missing_legacy_students !== '0'
  )
    throw new Error('Backfill parity failed')
  if (!followUp && parity.learners !== parity.students)
    throw new Error('Unexpected independent learner during legacy backfill')
  evidence.parity = parity
  if (
    transportPickup || evaluationDrafts || enrollmentFees || homeworkNotices || homeworkRoster || homeworkAttachments || homeworkSubmissions || scheduleReminders || subscriptionPickup ||
  evaluationReports ||
    attendanceNotifications ||
    timetableCapabilities ||
    weeklyTimetable ||
    timetableSessions ||
    notificationAnnouncements ||
    notificationRegistrations ||
    notificationMeetings ||
    notificationPayments ||
    notificationCenter ||
    learnerRegistryScopes ||
    ledgerAccounts ||
    serviceInvoices ||
    serviceEnrollments ||
    serviceMonthlyBilling ||
    serviceGroupAssignments
  ) {
    const ledgerParity = await connected(
      target,
      async (client) =>
        (
          await client.query(
            transportPickup || evaluationDrafts || enrollmentFees || homeworkNotices || homeworkRoster || homeworkAttachments || homeworkSubmissions || scheduleReminders || subscriptionPickup ||
  evaluationReports ||
              attendanceNotifications ||
              timetableCapabilities ||
              weeklyTimetable ||
              timetableSessions ||
              notificationAnnouncements ||
              notificationRegistrations ||
              notificationMeetings ||
              notificationPayments ||
              notificationCenter ||
              learnerRegistryScopes ||
              serviceEnrollments ||
              serviceMonthlyBilling ||
              serviceGroupAssignments
              ? `SELECT
      (SELECT count(*)::text FROM invoices) AS invoices,(SELECT count(*)::text FROM invoice_ledger_accounts) AS invoice_links,
      (SELECT count(*)::text FROM payments) AS payments,(SELECT count(*)::text FROM payment_ledger_accounts) AS payment_links,
      (SELECT count(*)::text FROM invoices i LEFT JOIN invoice_ledger_accounts l ON l.organization_id=i.organization_id AND l.invoice_id=i.id LEFT JOIN finance_ledger_accounts a ON a.organization_id=l.organization_id AND a.id=l.account_id WHERE a.id IS NULL OR (a.learner_id,a.branch_id,a.currency,a.kind) IS DISTINCT FROM (CASE WHEN i.service_account_id IS NOT NULL THEN a.learner_id ELSE i.student_id END,i.branch_id,i.currency,CASE WHEN i.service_account_id IS NOT NULL THEN 'service' ELSE 'nursery' END) OR (i.service_account_id IS NOT NULL AND a.id IS DISTINCT FROM i.service_account_id)) AS invoice_context_mismatches,
      (SELECT count(*)::text FROM payments p LEFT JOIN payment_ledger_accounts l ON l.organization_id=p.organization_id AND l.payment_id=p.id LEFT JOIN finance_ledger_accounts a ON a.organization_id=l.organization_id AND a.id=l.account_id WHERE a.id IS NULL OR (a.learner_id,a.branch_id,a.currency,a.kind) IS DISTINCT FROM (CASE WHEN p.service_account_id IS NOT NULL THEN a.learner_id ELSE p.student_id END,p.branch_id,p.currency,CASE WHEN p.service_account_id IS NOT NULL THEN 'service' WHEN p.student_id IS NULL THEN 'general' ELSE 'nursery' END) OR (p.service_account_id IS NOT NULL AND a.id IS DISTINCT FROM p.service_account_id)) AS payment_context_mismatches`
              : `SELECT
      (SELECT count(*)::text FROM invoices) AS invoices,(SELECT count(*)::text FROM invoice_ledger_accounts) AS invoice_links,
      (SELECT count(*)::text FROM payments) AS payments,(SELECT count(*)::text FROM payment_ledger_accounts) AS payment_links,
      (SELECT count(*)::text FROM invoices i LEFT JOIN invoice_ledger_accounts l ON l.organization_id=i.organization_id AND l.invoice_id=i.id LEFT JOIN finance_ledger_accounts a ON a.organization_id=l.organization_id AND a.id=l.account_id WHERE a.id IS NULL OR (a.learner_id,a.branch_id,a.currency,a.kind) IS DISTINCT FROM (i.student_id,i.branch_id,i.currency,'nursery'::text)) AS invoice_context_mismatches,
      (SELECT count(*)::text FROM payments p LEFT JOIN payment_ledger_accounts l ON l.organization_id=p.organization_id AND l.payment_id=p.id LEFT JOIN finance_ledger_accounts a ON a.organization_id=l.organization_id AND a.id=l.account_id WHERE a.id IS NULL OR (a.learner_id,a.branch_id,a.currency,a.kind) IS DISTINCT FROM (p.student_id,p.branch_id,p.currency,CASE WHEN p.student_id IS NULL THEN 'general' ELSE 'nursery' END)) AS payment_context_mismatches`,
          )
        ).rows[0],
    )
    if (
      ledgerParity.invoices !== ledgerParity.invoice_links ||
      ledgerParity.payments !== ledgerParity.payment_links ||
      ledgerParity.invoice_context_mismatches !== '0' ||
      ledgerParity.payment_context_mismatches !== '0'
    )
      throw new Error('Ledger account parity failed')
    evidence.ledgerParity = ledgerParity
  }
  await createFresh(restored)
  pgTool('pg_restore', ['--exit-on-error', '-d', restored, snapshot], restored)
  equal('complete baseline recovery', before, await fingerprint(restored))
  equal('source remained unchanged', before, await fingerprint(source))
  evidence.baselineRestored = true
  evidence.sourceUnchanged = true
  evidence.liveMigrationApplied = false
  evidence.completedAt = new Date().toISOString()
  evidence.status = 'passed'
  writeFileSync(join(output, 'clone-rehearsal.json'), JSON.stringify(evidence, null, 2))
  console.log(
    JSON.stringify({
      status: 'passed',
      source,
      target,
      restored,
      parity,
      applied: migration.appliedNow,
    }),
  )
} catch {
  evidence.status = 'failed'
  writeFileSync(
    join(output, `clone-rehearsal-failed-${run}.json`),
    JSON.stringify(evidence, null, 2),
  )
  console.error(
    'Rehearsal failed. Existing databases were not reset; fresh rehearsal databases are retained for inspection.',
  )
  process.exitCode = 1
}
