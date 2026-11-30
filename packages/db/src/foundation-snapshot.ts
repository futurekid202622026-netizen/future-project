import { createHash } from 'node:crypto'
import pg, { type QueryResultRow } from 'pg'

/** This module is deliberately absent from the live package export/ORM. */
export type FoundationSnapshotTableSummary = {
  sourceCount: number
  snapshotCount: number
  insertedCount: number
  fingerprint: string
}

/** Counts and fingerprints only; neither personal metadata nor child IDs escape. */
export type FoundationSnapshotReport = {
  source: 'legacy_snapshot'
  learners: FoundationSnapshotTableSummary
  nurseryEnrollments: FoundationSnapshotTableSummary
  guardianLinks: FoundationSnapshotTableSummary
}

export class FoundationSnapshotDriftError extends Error {
  readonly code = 'FOUNDATION_SNAPSHOT_DRIFT'

  constructor() {
    super('The captured legacy snapshot differs from its source; explicit review is required.')
    this.name = 'FoundationSnapshotDriftError'
  }
}

/** A rehearsal cannot accidentally select primary, preview, E2E or a remote host. */
export function requireFoundationSnapshotTarget(connectionString: string): void {
  let url: URL
  try {
    url = new URL(connectionString)
  } catch {
    throw new Error('Foundation snapshots require the isolated loopback futurekid_test target.')
  }
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    url.pathname !== '/futurekid_test' ||
    decodeURIComponent(url.username) !== 'app_owner' ||
    url.search !== '' ||
    url.hash !== ''
  ) {
    throw new Error('Foundation snapshots require the isolated loopback futurekid_test target.')
  }
}

type SnapshotRow = QueryResultRow & {
  key: string
  id: string
  organization_id: string
  guardian_id?: string
  snapshot: string
  fingerprint?: string
}

type SnapshotGroups = {
  learners: SnapshotRow[]
  nurseryEnrollments: SnapshotRow[]
  guardianLinks: SnapshotRow[]
}

const hash = (value: string): string => createHash('sha256').update(value).digest('hex')
const rowFingerprint = (row: SnapshotRow): string => hash(row.snapshot)
const groupFingerprint = (rows: SnapshotRow[]): string =>
  hash(JSON.stringify(rows.map((row) => [row.key, rowFingerprint(row)])))

async function sourceRows(client: pg.Client, orgId: string): Promise<SnapshotGroups> {
  const learners = await client.query<SnapshotRow>(
    `SELECT s.id::text AS key, s.id, s.organization_id,
       jsonb_build_object('name', s.name, 'dob', s.dob, 'gender', s.gender,
         'address', s.address, 'photoFileId', s.photo_file_id,
         'legacyDeletedAt', s.deleted_at, 'createdAt', s.created_at,
         'updatedAt', s.updated_at, 'createdBy', s.created_by,
         'updatedBy', s.updated_by)::text AS snapshot
     FROM public.students s WHERE s.organization_id = $1 ORDER BY s.id`,
    [orgId],
  )
  const nurseryEnrollments = await client.query<SnapshotRow>(
    `SELECT s.id::text AS key, s.id, s.organization_id,
       jsonb_build_object('branchId', s.branch_id, 'classId', s.class_id,
         'status', s.status, 'enrollmentDate', s.enrollment_date,
         'withdrawnOn', s.withdrawn_on, 'legacyDeletedAt', s.deleted_at,
         'enrollment', to_jsonb(e))::text AS snapshot
     FROM public.students s LEFT JOIN public.student_enrollment e
       ON e.student_id = s.id AND e.organization_id = s.organization_id
     WHERE s.organization_id = $1 ORDER BY s.id`,
    [orgId],
  )
  const guardianLinks = await client.query<SnapshotRow>(
    `SELECT sg.student_id::text || ':' || sg.guardian_id::text AS key,
       sg.student_id AS id, sg.organization_id, sg.guardian_id,
       to_jsonb(sg)::text AS snapshot
     FROM public.student_guardians sg JOIN public.students s
       ON s.id = sg.student_id AND s.organization_id = sg.organization_id
     WHERE sg.organization_id = $1 ORDER BY sg.student_id, sg.guardian_id`,
    [orgId],
  )
  return {
    learners: learners.rows,
    nurseryEnrollments: nurseryEnrollments.rows,
    guardianLinks: guardianLinks.rows,
  }
}

async function snapshotRows(client: pg.Client, orgId: string): Promise<SnapshotGroups> {
  const learners = await client.query<SnapshotRow>(
    `SELECT id::text AS key, id, organization_id, identity_snapshot::text AS snapshot,
       source_fingerprint AS fingerprint
     FROM app_foundation.learners WHERE organization_id = $1 ORDER BY id`,
    [orgId],
  )
  const nurseryEnrollments = await client.query<SnapshotRow>(
    `SELECT id::text AS key, id, organization_id, legacy_snapshot::text AS snapshot,
       source_fingerprint AS fingerprint
     FROM app_foundation.nursery_enrollments WHERE organization_id = $1 ORDER BY id`,
    [orgId],
  )
  const guardianLinks = await client.query<SnapshotRow>(
    `SELECT learner_id::text || ':' || legacy_guardian_id::text AS key,
       learner_id AS id, organization_id, legacy_guardian_id AS guardian_id,
       legacy_snapshot::text AS snapshot, source_fingerprint AS fingerprint
     FROM app_foundation.guardian_links WHERE organization_id = $1
     ORDER BY learner_id, legacy_guardian_id`,
    [orgId],
  )
  return {
    learners: learners.rows,
    nurseryEnrollments: nurseryEnrollments.rows,
    guardianLinks: guardianLinks.rows,
  }
}

const GROUPS = ['learners', 'nurseryEnrollments', 'guardianLinks'] as const

function assertMatch(source: SnapshotGroups, captured: SnapshotGroups): void {
  const hasSnapshot = GROUPS.some((key) => captured[key].length > 0)
  // Without a run-manifest table, a complete owner wipe is indistinguishable
  // from a first capture. This detects partial snapshots, not a complete wipe.
  if (!hasSnapshot) return
  for (const key of GROUPS) {
    const current = source[key]
    const previous = captured[key]
    if (
      current.length !== previous.length ||
      current.some(
        (row, index) =>
          row.key !== previous[index]?.key ||
          rowFingerprint(row) !== previous[index]?.fingerprint ||
          rowFingerprint(previous[index]!) !== previous[index]?.fingerprint,
      )
    ) {
      throw new FoundationSnapshotDriftError()
    }
  }
}

/**
 * Owner-only, isolated test rehearsal. Nothing is read from ambient production
 * configuration. REPEATABLE READ captures one source view; the per-org session
 * lock is taken BEFORE BEGIN so concurrent retries start after the first commit.
 * There is no refresh/overwrite mode: source drift needs a separate reviewed run.
 */
export async function captureFoundationSnapshot(
  testMigrationDatabaseUrl: string,
  orgId: string,
): Promise<FoundationSnapshotReport> {
  requireFoundationSnapshotTarget(testMigrationDatabaseUrl)
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orgId)) {
    throw new Error('A valid organization is required for the snapshot rehearsal.')
  }
  const canonicalOrgId = orgId.toLowerCase()
  const client = new pg.Client({
    connectionString: testMigrationDatabaseUrl,
    application_name: 'fk-foundation-snapshot-test',
    connectionTimeoutMillis: 5_000,
  })
  await client.connect()
  let locked = false
  try {
    const target = await client.query<{ database: string; actor: string }>(
      'SELECT current_database() AS database, current_user AS actor',
    )
    if (target.rows[0]?.database !== 'futurekid_test' || target.rows[0]?.actor !== 'app_owner') {
      throw new Error('The connected snapshot target is not the isolated owner test database.')
    }
    await client.query(
      "SELECT pg_advisory_lock(hashtextextended('foundation-snapshot:' || $1, 0))",
      [canonicalOrgId],
    )
    locked = true
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ')
    await client.query(
      `SELECT set_config('app.org_id', $1, true), set_config('app.role', 'super_admin', true),
         set_config('app.permissions', '[]', true)`,
      [canonicalOrgId],
    )
    const organization = await client.query('SELECT id FROM public.organizations WHERE id = $1', [
      canonicalOrgId,
    ])
    if (organization.rowCount !== 1) throw new Error('The snapshot organization does not exist.')
    const source = await sourceRows(client, canonicalOrgId)
    const before = await snapshotRows(client, canonicalOrgId)
    assertMatch(source, before)
    for (const row of source.learners) {
      await client.query(
        `INSERT INTO app_foundation.learners
           (id, organization_id, legacy_student_id, identity_snapshot, source_fingerprint)
         VALUES ($1, $2, $1, $3::jsonb, $4) ON CONFLICT DO NOTHING`,
        [row.id, row.organization_id, row.snapshot, rowFingerprint(row)],
      )
    }
    for (const row of source.nurseryEnrollments) {
      await client.query(
        `INSERT INTO app_foundation.nursery_enrollments
           (id, organization_id, learner_id, legacy_student_id, legacy_snapshot, source_fingerprint)
         VALUES ($1, $2, $1, $1, $3::jsonb, $4) ON CONFLICT DO NOTHING`,
        [row.id, row.organization_id, row.snapshot, rowFingerprint(row)],
      )
    }
    for (const row of source.guardianLinks) {
      await client.query(
        `INSERT INTO app_foundation.guardian_links
           (organization_id, learner_id, legacy_guardian_id, legacy_snapshot, source_fingerprint)
         VALUES ($1, $2, $3, $4::jsonb, $5) ON CONFLICT DO NOTHING`,
        [row.organization_id, row.id, row.guardian_id, row.snapshot, rowFingerprint(row)],
      )
    }
    const after = await snapshotRows(client, canonicalOrgId)
    assertMatch(source, after)
    const summary = (key: (typeof GROUPS)[number]): FoundationSnapshotTableSummary => ({
      sourceCount: source[key].length,
      snapshotCount: after[key].length,
      insertedCount: after[key].length - before[key].length,
      fingerprint: groupFingerprint(source[key]),
    })
    const report: FoundationSnapshotReport = {
      source: 'legacy_snapshot',
      learners: summary('learners'),
      nurseryEnrollments: summary('nurseryEnrollments'),
      guardianLinks: summary('guardianLinks'),
    }
    await client.query('COMMIT')
    return report
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    if (locked) {
      await client
        .query("SELECT pg_advisory_unlock(hashtextextended('foundation-snapshot:' || $1, 0))", [
          canonicalOrgId,
        ])
        .catch(() => undefined)
    }
    await client.end()
  }
}
