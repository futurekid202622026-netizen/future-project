/* eslint-disable no-console -- count-only operator output */
import { createDatabase } from './database'
import { maintenanceStatus } from './maintenance-status'

const orgId = process.argv
  .find((arg) => arg.startsWith('--organization-id='))
  ?.slice('--organization-id='.length)
const url = process.env.MAINTENANCE_DATABASE_URL ?? process.env.MIGRATION_DATABASE_URL
if (
  !orgId ||
  !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orgId) ||
  !url
) {
  throw new Error('A maintenance database URL and --organization-id=<uuid> are required.')
}
const db = createDatabase({
  connectionString: url,
  applicationName: 'fk-maintenance-status',
  max: 1,
})
try {
  console.log(JSON.stringify(await maintenanceStatus(db, orgId)))
} finally {
  await db.close()
}
