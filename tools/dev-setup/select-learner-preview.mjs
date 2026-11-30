// Select only a successfully rehearsed fresh clone; preserve original profiles.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { resolve, join } from 'node:path'

const root = resolve(import.meta.dirname, '../..')
const pg = createRequire(join(root, 'packages/db/package.json'))('pg')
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
const report = JSON.parse(
  readFileSync(
    join(
      root,
      `.data/qa/${transportPickup ? 'transport-pickup-recipients' : evaluationDrafts ? 'evaluation-draft-permission' : enrollmentFees ? 'enrollment-fees-permission' : homeworkNotices ? 'homework-notices-20261110' : homeworkRoster ? 'homework-roster-20261110' : homeworkAttachments ? 'homework-attachments-20261108' : homeworkSubmissions ? 'homework-submissions-20261108' : scheduleReminders ? 'schedule-reminders-20261108' : subscriptionPickup ? 'subscription-pickup-20261103' : evaluationReports ? 'evaluation-reports-20261103' : attendanceNotifications ? 'attendance-notifications-20261102' : timetableCapabilities ? 'timetable-capabilities-20261102' : weeklyTimetable ? 'weekly-timetable-20261102' : timetableSessions ? 'timetable-sessions-20261102' : notificationAnnouncements ? 'notification-announcements-20261101' : notificationRegistrations ? 'notification-registrations-20261101' : notificationMeetings ? 'notification-meetings-20261101' : notificationPayments ? 'notification-payments-20261031' : notificationCenter ? 'notification-center-20261030' : learnerRegistryScopes ? 'learner-registry-scopes-20261030' : serviceGroupAssignments ? 'service-group-assignments-20261028' : serviceMonthlyBilling ? 'service-monthly-billing-20261026' : serviceEnrollments ? 'service-enrollments-20261026' : serviceInvoices ? 'service-invoices-20261026' : ledgerAccounts ? 'finance-ledger-accounts-20261025' : serviceOffers ? 'service-offers-20261025' : serviceRequests ? 'service-requests-20261024' : registrationRules ? 'registration-rules-20261024' : supervision ? 'supervision-20261024' : familyServices ? 'learner-family-services-20261023' : servicePolicies ? 'service-policies-20261023' : serviceScopes ? 'service-scopes-20261018' : staffAssignments ? 'staff-nursery-assignments-20261015' : familyRights ? 'family-nursery-rights-20261014' : admission ? 'learner-nursery-admission-20261013' : 'learner-identity-20261013'}/clone-rehearsal.json`,
    ),
    'utf8',
  ),
)
if (
  report.status !== 'passed' ||
  !report.sourceUnchanged ||
  !report.baselineRestored ||
  report.expectedTargetVersion !== expectedVersion ||
  !new RegExp(
    `^futurekid_platform_${transportPickup || evaluationDrafts || enrollmentFees || homeworkNotices || homeworkRoster ? '20261110_0c' : homeworkAttachments || homeworkSubmissions || scheduleReminders ? '20261108_0c' : subscriptionPickup || evaluationReports ? '20261103_0c' : attendanceNotifications || timetableCapabilities || weeklyTimetable || timetableSessions ? '20261102_0c' : notificationAnnouncements || notificationRegistrations || notificationMeetings ? '20261101_0c' : notificationPayments ? '20261031_0c' : learnerRegistryScopes || notificationCenter ? '20261030_0c' : serviceGroupAssignments ? '20261028_0d' : serviceInvoices || serviceEnrollments || serviceMonthlyBilling ? '20261026_0d' : serviceOffers || ledgerAccounts ? '20261025_0d' : serviceRequests ? '20261024_0d' : registrationRules || supervision ? '20261024_0c' : familyServices || servicePolicies ? '20261023_0c' : serviceScopes ? '20261019_0c' : staffAssignments ? '20261015_0c' : familyRights ? '20261014_0c' : '20261013_0b'}_\\d{14}$`,
  ).test(report.target)
)
  throw new Error('A successful local learner rehearsal is required')
const directory = join(root, '.data/local-preview')
const profiles = Object.fromEntries(
  ['api', 'worker', 'web'].map((name) => [
    name,
    JSON.parse(readFileSync(join(directory, `${name}.json`), 'utf8')),
  ]),
)
const savedOwner = new URL(profiles.api.MIGRATION_DATABASE_URL)
if (
  savedOwner.username !== 'app_owner' ||
  profiles.api.APP_ENV !== 'local' ||
  profiles.worker.APP_ENV !== 'local'
)
  throw new Error('Preview requires saved local owner and runtime profiles')
function redirected(value) {
  const url = new URL(value)
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    url.search ||
    url.hash ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    url.hostname !== savedOwner.hostname ||
    (url.port || '5432') !== (savedOwner.port || '5432') ||
    ![`/${report.source}`, `/${report.target}`].includes(url.pathname)
  )
    throw new Error('Only saved local PostgreSQL profiles are supported')
  url.pathname = `/${report.target}`
  return url.toString()
}
const client = new pg.Client({ connectionString: redirected(profiles.api.MIGRATION_DATABASE_URL) })
await client.connect()
try {
  await client.query('BEGIN READ ONLY')
  const row = (
    await client.query(`SELECT current_database() AS database,
    (SELECT max(version) FROM public.schema_migrations) AS version`)
  ).rows[0]
  if (row.database !== report.target || row.version !== expectedVersion)
    throw new Error('The rehearsed clone must be at the expected migration')
  await client.query('COMMIT')
} finally {
  await client.end()
}
const prepared = {}
for (const name of ['api', 'worker']) {
  const profile = { ...profiles[name] }
  if (notificationCenter && name === 'worker' && !profile.NOTIFICATION_ORGANIZATION_IDS) {
    const organizationId =
      profiles.api.PUBLIC_ORGANIZATION_ID ?? profiles.api.DEFAULT_ORGANIZATION_ID
    if (typeof organizationId !== 'string' || !/^[0-9a-f-]{36}$/i.test(organizationId))
      throw new Error('An explicit local notification organization is required')
    profile.NOTIFICATION_ORGANIZATION_IDS = organizationId
  }
  profile.DATABASE_URL = redirected(profile.DATABASE_URL)
  if (profile.MIGRATION_DATABASE_URL)
    profile.MIGRATION_DATABASE_URL = redirected(profile.MIGRATION_DATABASE_URL)
  profile.REDIS_KEY_PREFIX = `fk:learnerpreview:${createHash('sha256').update(report.target).digest('hex').slice(0, 16)}`
  prepared[name] = JSON.stringify(profile)
}
const backup = join(directory, 'profiles-before-learner-0b.json')
if (!existsSync(backup)) writeFileSync(backup, JSON.stringify(profiles))
const transitionBackup = join(directory, `profiles-before-${expectedVersion}-${report.target}.json`)
if (!existsSync(transitionBackup)) writeFileSync(transitionBackup, JSON.stringify(profiles))
for (const name of ['api', 'worker']) writeFileSync(join(directory, `${name}.json`), prepared[name])
writeFileSync(
  join(directory, 'learner-preview-selection.json'),
  JSON.stringify(
    {
      database: report.target,
      originalDatabase: report.source,
      selectedAt: new Date().toISOString(),
      profileBackup: 'profiles-before-learner-0b.json',
      transitionBackup: transitionBackup.split(/[\\/]/).at(-1),
      version: expectedVersion,
    },
    null,
    2,
  ),
)
console.log(
  'Selected the verified learner clone for local preview. Original database and profile backup retained.',
)
