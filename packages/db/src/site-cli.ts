/* eslint-disable no-console -- command-line tool */
import { createDatabase } from './database'
import { seedSiteContent } from './site-seed'
import { validateTenantContext } from './tenant'

const url = process.env.DATABASE_URL
const orgId = process.env.PUBLIC_ORGANIZATION_ID ?? process.env.DEFAULT_ORGANIZATION_ID
if (!url || !orgId) throw new Error('DATABASE_URL and PUBLIC_ORGANIZATION_ID are required')
const context = {
  orgId,
  userId: null,
  role: 'super_admin' as const,
  branchIds: [],
  classIds: [],
  studentIds: [],
}
validateTenantContext(context)
const db = createDatabase({ connectionString: url, applicationName: 'fk-site-seed', max: 1 })
try {
  const added = await seedSiteContent(db, context)
  console.log(`Site content ready: ${added} new items; existing edits preserved.`)
} finally {
  await db.close()
}
