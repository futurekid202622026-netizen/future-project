import { withTenant, type TenantTx } from '@fk/db'
import {
  idParamsSchema,
  updateStaffNurseryAssignmentsSchema,
  type Role,
  type StaffNurseryAssignmentEntry,
  type StaffNurseryAssignmentsDetail,
  type StaffNurseryAssignmentVersion,
} from '@fk/shared'
import { Router } from 'express'
import { auditInTx, requestMeta } from '../auth/audit'
import { getAuth, requireAccess, requireRole } from '../auth/middleware'
import { conflictError, inputOf, invalidError, oneOrNotFound, SQL_TODAY } from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'
import { lockAttendanceStaff } from './staff-attendance-cards'

const read = { params: idParamsSchema }
const write = { ...read, body: updateStaffNurseryAssignmentsSchema }
const TARGET = `SELECT u.id, u.role, u.custom_role_id AS "customRoleId", u.status,
  CASE WHEN u.role = 'teacher' THEN 'classes' WHEN u.role = 'custom_staff' THEN r.scope_mode ELSE 'branches' END AS "scopeMode",
  r.status AS "customRoleStatus"
 FROM users u LEFT JOIN organization_roles r ON r.id = u.custom_role_id
 WHERE u.id = $1 AND u.deleted_at IS NULL`
const LOCKED_TARGET = `${TARGET} FOR UPDATE OF u`
const CALENDAR = `SELECT ${SQL_TODAY} AS today`
const VERSIONS = `SELECT v.revision::text, role, custom_role_id AS "customRoleId", scope_mode AS "scopeMode",
 reason, created_at AS "createdAt", created_by AS "createdBy"
 FROM staff_nursery_assignment_versions v WHERE user_id = $1 ORDER BY v.revision DESC LIMIT 20`

type Target = {
  id: string
  role: Role
  customRoleId: string | null
  scopeMode: 'branches' | 'classes'
  status: string
  customRoleStatus: string | null
}
type EntryRow = StaffNurseryAssignmentEntry & { revision: string }
type VersionRow = Omit<StaffNurseryAssignmentVersion, 'entries' | 'createdAt'> & {
  createdAt: Date
}

async function target(tx: TenantTx, id: string, lock = false): Promise<Target> {
  const row = oneOrNotFound(
    (await tx.query<Target>(lock ? LOCKED_TARGET : TARGET, [id])).rows,
    'Staff member',
  )
  if (row.role === 'parent' || row.role === 'super_admin')
    throw invalidError('Dated assignments are available for staff accounts only')
  return row
}

/** Public metadata lets existing editors route configured staff to the dated workflow. */
export async function assertLegacyStaffScope(tx: TenantTx, userId: string): Promise<void> {
  // A shared advisory also covers callers allowed to edit a class but unable
  // to UPDATE its teachers' user rows through RLS.
  await lockAttendanceStaff(tx, userId)
  const result = await tx.query(
    'SELECT 1 FROM staff_nursery_assignment_markers WHERE user_id = $1 LIMIT 1',
    [userId],
  )
  if (result.rowCount)
    throw conflictError('This staff member uses dated assignments; open their assignment editor')
}

async function detail(tx: TenantTx, staff: Target): Promise<StaffNurseryAssignmentsDetail> {
  const today = oneOrNotFound((await tx.query<{ today: string }>(CALENDAR)).rows).today
  const versions = (await tx.query<VersionRow>(VERSIONS, [staff.id])).rows
  const rows = versions.length
    ? (
        await tx.query<EntryRow>(
          `SELECT e.revision::text, branch_id AS "branchId", class_id AS "classId",
         valid_from AS "validFrom", valid_until AS "validUntil"
         FROM staff_nursery_assignment_entries e WHERE user_id = $1 AND e.revision = ANY($2::bigint[])
         ORDER BY e.revision DESC, entry_index`,
          [staff.id, versions.map((version) => version.revision)],
        )
      ).rows
    : []
  const history: StaffNurseryAssignmentVersion[] = versions.map(({ createdAt, ...version }) => ({
    ...version,
    createdAt: createdAt.toISOString(),
    entries: rows
      .filter((entry) => entry.revision === version.revision)
      .map(({ revision: _revision, ...entry }) => entry),
  }))
  const current = history[0] ?? null
  const matches =
    !current ||
    (current.role === staff.role &&
      current.customRoleId === staff.customRoleId &&
      current.scopeMode === staff.scopeMode)
  const legacyBranches = (
    await tx.query<{ branchId: string }>(
      'SELECT branch_id AS "branchId" FROM user_branches WHERE user_id = $1 ORDER BY branch_id',
      [staff.id],
    )
  ).rows.map((row) => row.branchId)
  const legacyClasses = (
    await tx.query<{ branchId: string; classId: string }>(
      staff.role === 'teacher'
        ? `SELECT c.branch_id AS "branchId", ct.class_id AS "classId" FROM class_teachers ct JOIN classes c ON c.id = ct.class_id WHERE ct.user_id = $1 ORDER BY c.branch_id, ct.class_id`
        : `SELECT branch_id AS "branchId", class_id AS "classId" FROM user_class_scopes WHERE user_id = $1 ORDER BY branch_id, class_id`,
      [staff.id],
    )
  ).rows
  const legacyBindings = {
    branchIds: legacyBranches,
    classIds: legacyClasses.map((row) => row.classId),
  }
  let effectiveBindings = legacyBindings
  if (current) {
    const active =
      matches &&
      staff.status === 'active' &&
      (staff.role !== 'custom_staff' || staff.customRoleStatus === 'active')
        ? (
            await tx.query<{ branchId: string; classId: string | null }>(
              `SELECT e.branch_id AS "branchId", e.class_id AS "classId" FROM staff_nursery_assignment_entries e
           WHERE e.user_id = $1 AND e.revision::text = $2 AND e.valid_from <= $3::date
             AND (e.valid_until IS NULL OR e.valid_until >= $3::date) ORDER BY e.entry_index`,
              [staff.id, current.revision, today],
            )
          ).rows
        : []
    effectiveBindings = {
      branchIds: [...new Set(active.map((entry) => entry.branchId))].sort(),
      classIds: [
        ...new Set(active.flatMap((entry) => (entry.classId ? [entry.classId] : []))),
      ].sort(),
    }
  }
  return {
    userId: staff.id,
    revision: current?.revision ?? '0',
    mode: current ? 'explicit' : 'legacy',
    assignmentConfigured: current !== null,
    configurationMatchesRole: matches,
    today,
    role: staff.role,
    customRoleId: staff.customRoleId,
    scopeMode: staff.scopeMode,
    legacyBindings,
    effectiveBindings,
    legacyEntries: current
      ? []
      : [...legacyBranches.map((branchId) => ({ branchId, classId: null })), ...legacyClasses],
    current,
    history,
  }
}

/** Mounted at /users/:id/assignments; administrators replace complete immutable snapshots. */
export function staffNurseryAssignmentsRouter({ db }: Pick<ModuleDeps, 'db'>): Router {
  const router = Router({ mergeParams: true })
  router.use(requireRole('super_admin'), (_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store')
    next()
  })
  router.get('/', requireAccess('users', 'read'), validate(read), async (_req, res) => {
    const { params } = inputOf(res, read)
    const auth = getAuth(res)
    res.json(
      await withTenant(db, auth.context, async (tx) => detail(tx, await target(tx, params.id)), {
        readOnly: true,
      }),
    )
  })
  router.put('/', requireAccess('users', 'write'), validate(write), async (req, res) => {
    const { params, body } = inputOf(res, write)
    const auth = getAuth(res)
    const result = await withTenant(db, auth.context, async (tx) => {
      // Class editors lock their catalog row before touching teacher bindings.
      // Take the same order so an assignment cannot deadlock a legacy class edit.
      await tx.query('SELECT id FROM branches WHERE id = ANY($1::uuid[]) ORDER BY id FOR SHARE', [
        [...new Set(body.entries.map((entry) => entry.branchId))].sort(),
      ])
      await tx.query('SELECT id FROM classes WHERE id = ANY($1::uuid[]) ORDER BY id FOR SHARE', [
        [
          ...new Set(body.entries.flatMap((entry) => (entry.classId ? [entry.classId] : []))),
        ].sort(),
      ])
      await lockAttendanceStaff(tx, params.id)
      const staff = await target(tx, params.id, true)
      if (staff.role === 'custom_staff') {
        const definition = oneOrNotFound(
          (
            await tx.query<{ status: string; scopeMode: 'branches' | 'classes' }>(
              'SELECT status, scope_mode AS "scopeMode" FROM organization_roles WHERE id = $1 FOR SHARE',
              [staff.customRoleId],
            )
          ).rows,
          'Role',
        )
        if (definition.status !== 'active')
          throw conflictError('Choose an active custom role before assigning staff')
        staff.scopeMode = definition.scopeMode
        staff.customRoleStatus = definition.status
      }
      const before = await detail(tx, staff)
      if (body.expectedRevision !== before.revision)
        throw conflictError('Staff assignments changed; reload the current version before saving')
      if (before.revision === '9223372036854775807')
        throw conflictError('Staff assignment revision limit reached')
      for (let index = 0; index < body.entries.length; index++) {
        const entry = body.entries[index]!
        if (
          (staff.role === 'branch_manager' ||
            staff.role === 'accountant' ||
            (staff.role === 'custom_staff' && staff.scopeMode === 'branches')) &&
          entry.classId !== null
        )
          throw invalidError(
            'This staff role uses branch assignments only',
            `entries.${index}.classId`,
          )
        if (
          staff.role === 'custom_staff' &&
          staff.scopeMode === 'classes' &&
          entry.classId === null
        )
          throw invalidError(
            'This custom role requires a class assignment',
            `entries.${index}.classId`,
          )
        const branch = await tx.query(
          "SELECT 1 FROM branches WHERE id = $1 AND status = 'active' AND deleted_at IS NULL FOR SHARE",
          [entry.branchId],
        )
        if (!branch.rowCount)
          throw invalidError('Branch not found or inactive', `entries.${index}.branchId`)
        if (entry.classId !== null) {
          const classroom = await tx.query(
            "SELECT 1 FROM classes WHERE id = $1 AND branch_id = $2 AND status = 'active' AND deleted_at IS NULL FOR SHARE",
            [entry.classId, entry.branchId],
          )
          if (!classroom.rowCount)
            throw invalidError(
              'Class must be active and belong to the selected branch',
              `entries.${index}.classId`,
            )
        }
      }
      const revision = (BigInt(before.revision) + 1n).toString()
      await tx.query(
        `INSERT INTO staff_nursery_assignment_versions (organization_id, user_id, revision, role, custom_role_id, scope_mode, reason, created_by, entry_count)
         VALUES ($1,$2,$3::bigint,$4,$5,$6,$7,$8,$9)`,
        [
          auth.context.orgId,
          staff.id,
          revision,
          staff.role,
          staff.customRoleId,
          staff.scopeMode,
          body.reason,
          auth.user.id,
          body.entries.length,
        ],
      )
      for (let index = 0; index < body.entries.length; index++) {
        const entry = body.entries[index]!
        await tx.query(
          `INSERT INTO staff_nursery_assignment_entries (organization_id,user_id,revision,entry_index,branch_id,class_id,valid_from,valid_until,created_by)
          VALUES ($1,$2,$3::bigint,$4,$5,$6,$7::date,$8::date,$9)`,
          [
            auth.context.orgId,
            staff.id,
            revision,
            index,
            entry.branchId,
            entry.classId,
            entry.validFrom,
            entry.validUntil,
            auth.user.id,
          ],
        )
      }
      const branches = [
        ...new Set(body.entries.map((entry) => entry.branchId.toLowerCase())),
      ].sort()
      const classes = [
        ...new Set(
          body.entries.flatMap((entry) => (entry.classId ? [entry.classId.toLowerCase()] : [])),
        ),
      ].sort()
      const teacherClasses = staff.role === 'teacher' ? classes : []
      const customClasses =
        staff.role === 'custom_staff' && staff.scopeMode === 'classes' ? classes : []
      await tx.query(
        'DELETE FROM user_class_scopes WHERE user_id = $1 AND NOT (class_id = ANY($2::uuid[]))',
        [staff.id, customClasses],
      )
      await tx.query(
        'DELETE FROM class_teachers WHERE user_id = $1 AND NOT (class_id = ANY($2::uuid[]))',
        [staff.id, teacherClasses],
      )
      await tx.query(
        'DELETE FROM user_branches WHERE user_id = $1 AND NOT (branch_id = ANY($2::uuid[]))',
        [staff.id, branches],
      )
      for (const branchId of branches)
        await tx.query(
          'INSERT INTO user_branches (organization_id,user_id,branch_id) VALUES ($1,$2,$3) ON CONFLICT (user_id,branch_id) DO NOTHING',
          [auth.context.orgId, staff.id, branchId],
        )
      for (const classId of teacherClasses)
        await tx.query(
          'INSERT INTO class_teachers (organization_id,user_id,class_id) VALUES ($1,$2,$3) ON CONFLICT (class_id,user_id) DO NOTHING',
          [auth.context.orgId, staff.id, classId],
        )
      for (const classId of customClasses) {
        const branchId = body.entries.find(
          (entry) => entry.classId?.toLowerCase() === classId,
        )!.branchId
        await tx.query(
          'INSERT INTO user_class_scopes (organization_id,user_id,branch_id,class_id) VALUES ($1,$2,$3,$4) ON CONFLICT (user_id,class_id) DO NOTHING',
          [auth.context.orgId, staff.id, branchId, classId],
        )
      }
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'user.nursery_assignments',
          entity: 'user',
          entityId: staff.id,
          branchId: body.entries[0]?.branchId ?? null,
          before: { revision: before.revision },
          after: {
            revision,
            role: staff.role,
            customRoleId: staff.customRoleId,
            scopeMode: staff.scopeMode,
            entries: body.entries,
            reason: body.reason,
          },
        },
        requestMeta(req),
      )
      return detail(tx, staff)
    })
    res.json(result)
  })
  return router
}
