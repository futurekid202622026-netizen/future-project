import { withTenant, type TenantTx } from '@fk/db'
import {
  updateStaffServiceAssignmentsSchema,
  idParamsSchema,
  resolvePermissions,
  canOperation,
  type Role,
  type Permission,
  type StaffServiceAssignmentEntry,
  type StaffServiceAssignmentVersion,
  type StaffServiceAssignmentsDetail,
} from '@fk/shared'
import { Router } from 'express'
import { auditInTx, requestMeta } from '../auth/audit'
import { getAuth, requireAccess, requireRole } from '../auth/middleware'
import { conflictError, invalidError, inputOf, oneOrNotFound } from '../http/kit'
import { validate } from '../http/validate'
import { lockAttendanceStaff } from './staff-attendance-cards'
import type { ModuleDeps } from './deps'

const read = { params: idParamsSchema }
const write = { params: idParamsSchema, body: updateStaffServiceAssignmentsSchema }
type Target = {
  id: string
  role: Role
  customRoleId: string | null
  scopeMode: 'branches' | 'classes'
  status: string
  customRoleStatus: string | null
  rolePermissions: Permission[] | null
}
const TARGET = `SELECT u.id,u.role,u.custom_role_id AS "customRoleId",u.status,r.status AS "customRoleStatus",r.permissions AS "rolePermissions",
  CASE WHEN u.role='teacher' THEN 'classes' ELSE coalesce(r.scope_mode,'branches') END AS "scopeMode"
  FROM users u LEFT JOIN organization_roles r ON r.id=u.custom_role_id WHERE u.id=$1 AND u.deleted_at IS NULL`
const LOCKED_TARGET = `${TARGET} FOR UPDATE OF u`
async function target(tx: TenantTx, id: string, lock = false): Promise<Target> {
  const row = oneOrNotFound(
    (await tx.query<Target>(lock ? LOCKED_TARGET : TARGET, [id])).rows,
    'Staff member',
  )
  if (row.role === 'parent' || row.role === 'super_admin')
    throw invalidError('Service assignments are available for staff accounts only')
  return row
}
type EntryRow = StaffServiceAssignmentEntry & { revision: string }
type VersionRow = Omit<StaffServiceAssignmentVersion, 'entries' | 'createdAt'> & { createdAt: Date }
async function detail(tx: TenantTx, staff: Target): Promise<StaffServiceAssignmentsDetail> {
  const today = (
    await tx.query<{ today: string }>('SELECT app.organization_today()::text AS today')
  ).rows[0]!.today
  const versions = (
    await tx.query<VersionRow>(
      `SELECT v.revision::text,v.role,v.custom_role_id AS "customRoleId",v.scope_mode AS "scopeMode",v.reason,v.created_at AS "createdAt",v.created_by AS "createdBy"
    FROM staff_service_assignment_versions v WHERE v.user_id=$1 ORDER BY v.revision DESC LIMIT 20`,
      [staff.id],
    )
  ).rows
  const rows = versions.length
    ? (
        await tx.query<EntryRow>(
          `SELECT e.revision::text,e.service_id AS "serviceId",e.branch_id AS "branchId",e.group_id AS "groupId",e.valid_from AS "validFrom",e.valid_until AS "validUntil"
    FROM staff_service_assignment_entries e WHERE e.user_id=$1 AND e.revision=ANY($2::bigint[]) ORDER BY e.revision DESC,e.entry_index`,
          [staff.id, versions.map((v) => v.revision)],
        )
      ).rows
    : []
  const history = versions.map(({ createdAt, ...v }) => ({
    ...v,
    createdAt: createdAt.toISOString(),
    entries: rows
      .filter((e) => e.revision === v.revision)
      .map(({ revision: _revision, ...e }) => e),
  }))
  const current = history[0] ?? null
  const configurationMatchesRole =
    !current ||
    (current.role === staff.role &&
      current.customRoleId === staff.customRoleId &&
      current.scopeMode === staff.scopeMode)
  const overrides = (
    await tx.query<{ permission: string; granted: boolean }>(
      'SELECT permission,granted FROM user_permission_overrides WHERE user_id=$1',
      [staff.id],
    )
  ).rows
  const hasServicePermission = canOperation(
    staff.role,
    resolvePermissions(
      staff.role,
      Object.fromEntries(overrides.map((r) => [r.permission, r.granted])),
      staff.rolePermissions,
    ),
    'services.read',
  )
  const enabled =
    configurationMatchesRole &&
    staff.status === 'active' &&
    (staff.role !== 'custom_staff' || staff.customRoleStatus === 'active') &&
    hasServicePermission
  const effectiveEntries =
    current && enabled
      ? (
          await tx.query<StaffServiceAssignmentEntry>(
            `SELECT e.service_id AS "serviceId",e.branch_id AS "branchId",e.group_id AS "groupId",e.valid_from AS "validFrom",e.valid_until AS "validUntil"
    FROM staff_service_assignment_entries e JOIN education_services s ON s.id=e.service_id AND s.status='active'
    LEFT JOIN service_groups g ON g.id=e.group_id WHERE e.user_id=$1 AND e.revision=$2::bigint
    AND e.valid_from<=$3::date AND (e.valid_until IS NULL OR e.valid_until>=$3::date) AND (e.group_id IS NULL OR g.status='active') ORDER BY e.entry_index`,
            [staff.id, current.revision, today],
          )
        ).rows
      : []
  return {
    userId: staff.id,
    revision: current?.revision ?? '0',
    assignmentConfigured: !!current,
    configurationMatchesRole,
    role: staff.role,
    customRoleId: staff.customRoleId,
    scopeMode: staff.scopeMode,
    today,
    hasServicePermission,
    effectiveEntries,
    current,
    history,
  }
}
export function staffServiceAssignmentsRouter({ db }: Pick<ModuleDeps, 'db'>): Router {
  const router = Router({ mergeParams: true })
  router.use(requireRole('super_admin'), (_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store')
    next()
  })
  router.get('/', requireAccess('users', 'read'), validate(read), async (_req, res) => {
    const { params } = inputOf(res, read)
    res.json(
      await withTenant(
        db,
        getAuth(res).context,
        async (tx) => detail(tx, await target(tx, params.id)),
        { readOnly: true },
      ),
    )
  })
  router.put('/', requireAccess('users', 'write'), validate(write), async (req, res) => {
    const { params, body } = inputOf(res, write)
    const auth = getAuth(res)
    const result = await withTenant(db, auth.context, async (tx) => {
      await tx.query('SELECT id FROM branches WHERE id=ANY($1::uuid[]) ORDER BY id FOR SHARE', [
        [...new Set(body.entries.map((e) => e.branchId))].sort(),
      ])
      await tx.query(
        'SELECT id FROM education_services WHERE id=ANY($1::uuid[]) ORDER BY id FOR SHARE',
        [[...new Set(body.entries.map((e) => e.serviceId))].sort()],
      )
      await tx.query(
        'SELECT id FROM service_groups WHERE id=ANY($1::uuid[]) ORDER BY id FOR SHARE',
        [[...new Set(body.entries.flatMap((e) => (e.groupId ? [e.groupId] : [])))].sort()],
      )
      await lockAttendanceStaff(tx, params.id)
      const staff = await target(tx, params.id, true)
      if (staff.role === 'custom_staff') {
        const role = oneOrNotFound(
          (
            await tx.query<{
              status: string
              scopeMode: 'branches' | 'classes'
              permissions: Permission[]
            }>(
              'SELECT status,scope_mode AS "scopeMode",permissions FROM organization_roles WHERE id=$1 FOR SHARE',
              [staff.customRoleId],
            )
          ).rows,
          'Role',
        )
        if (role.status !== 'active')
          throw conflictError('Choose an active role before assigning services')
        staff.scopeMode = role.scopeMode
        staff.customRoleStatus = role.status
        staff.rolePermissions = role.permissions
      }
      if (
        body.expectedRole.role !== staff.role ||
        body.expectedRole.customRoleId !== staff.customRoleId ||
        body.expectedRole.scopeMode !== staff.scopeMode
      )
        throw conflictError('Staff role changed; reload and review the assignments before saving')
      const before = await detail(tx, staff)
      if (before.revision !== body.expectedRevision)
        throw conflictError('Service assignments changed; reload before saving')
      if (before.revision === '9223372036854775807')
        throw conflictError('Assignment revision limit reached')
      for (const [i, e] of body.entries.entries()) {
        if ((staff.scopeMode === 'classes') !== (e.groupId !== null))
          throw invalidError(
            staff.scopeMode === 'classes'
              ? 'Choose a group for this role'
              : 'This role uses branch assignments only',
            `entries.${i}.groupId`,
          )
        if (
          !(
            await tx.query(
              "SELECT id FROM branches WHERE id=$1 AND status='active' AND deleted_at IS NULL",
              [e.branchId],
            )
          ).rowCount
        )
          throw invalidError('Branch not found or inactive', `entries.${i}.branchId`)
        if (
          !(
            await tx.query("SELECT id FROM education_services WHERE id=$1 AND status='active'", [
              e.serviceId,
            ])
          ).rowCount
        )
          throw invalidError('Service not found or inactive', `entries.${i}.serviceId`)
        if (
          e.groupId &&
          !(
            await tx.query(
              "SELECT id FROM service_groups WHERE id=$1 AND service_id=$2 AND branch_id=$3 AND status='active'",
              [e.groupId, e.serviceId, e.branchId],
            )
          ).rowCount
        )
          throw invalidError(
            'Group must belong to the service and branch and be active',
            `entries.${i}.groupId`,
          )
      }
      const revision = (BigInt(before.revision) + 1n).toString()
      await tx.query(
        'INSERT INTO staff_service_assignment_versions(organization_id,user_id,revision,role,custom_role_id,scope_mode,entry_count,reason,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [
          auth.context.orgId,
          staff.id,
          revision,
          staff.role,
          staff.customRoleId,
          staff.scopeMode,
          body.entries.length,
          body.reason,
          auth.user.id,
        ],
      )
      for (const [i, e] of body.entries.entries())
        await tx.query(
          'INSERT INTO staff_service_assignment_entries(organization_id,user_id,revision,entry_index,service_id,branch_id,group_id,valid_from,valid_until,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
          [
            auth.context.orgId,
            staff.id,
            revision,
            i,
            e.serviceId,
            e.branchId,
            e.groupId,
            e.validFrom,
            e.validUntil,
            auth.user.id,
          ],
        )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'user.service_assignments',
          entity: 'user',
          entityId: staff.id,
          before: { revision: before.revision },
          after: { revision, entries: body.entries, reason: body.reason },
        },
        requestMeta(req),
      )
      return detail(tx, staff)
    })
    res.json(result)
  })
  return router
}
