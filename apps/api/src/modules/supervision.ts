import { createHash } from 'node:crypto'
import { withTenant, type TenantTx } from '@fk/db'
import {
  canOperation,
  cursorPageQuerySchema,
  serviceScopeRevisionSchema,
  updateSupervisionSchema,
  resolvePermissions,
  idParamsSchema,
  type Permission,
  type SupervisionDetail,
  type SupervisionEntryView,
  type SupervisionVersion,
  type SupervisionRole,
  type Role,
} from '@fk/shared'
import { Router } from 'express'
import { z } from 'zod'
import { getAuth, requireRole, requireAccess, requireOperation } from '../auth/middleware'
import { auditInTx, requestMeta } from '../auth/audit'
import { validate } from '../http/validate'
import {
  inputOf,
  oneOrNotFound,
  conflictError,
  invalidError,
  decodeCursor,
  encodeCursor,
  pageOf,
} from '../http/kit'
import type { ModuleDeps } from './deps'
type Target = SupervisionRole & {
  id: string
  name: string
  status: string
  customStatus: string | null
  rolePermissions: Permission[] | null
}
type VersionRow = Omit<SupervisionVersion, 'entries' | 'createdAt'> & { createdAt: Date }
type EntryRow = SupervisionEntryView & { revision: string }
const TARGET = `SELECT u.id,u.name,u.status,u.role,u.custom_role_id AS "customRoleId",r.status AS "customStatus",r.permissions AS "rolePermissions",CASE WHEN u.role='teacher' THEN 'classes' ELSE coalesce(r.scope_mode,'branches') END AS "scopeMode" FROM users u LEFT JOIN organization_roles r ON r.id=u.custom_role_id WHERE u.id=$1 AND u.deleted_at IS NULL`
const VCOL = `revision::text,role,custom_role_id AS "customRoleId",scope_mode AS "scopeMode",reason,created_at AS "createdAt",created_by AS "createdBy"`
const LATEST = `SELECT ${VCOL} FROM supervision_assignment_versions WHERE user_id=$1 ORDER BY revision DESC LIMIT 1`
const HISTORY = `SELECT ${VCOL} FROM supervision_assignment_versions WHERE user_id=$1 AND ($2::bigint IS NULL OR revision<$2) ORDER BY revision DESC LIMIT $3`
const ENTRIES = `SELECT revision::text,domain,branch_id AS "branchId",class_id AS "classId",service_id AS "serviceId",group_id AS "groupId",teacher_id AS "teacherId",valid_from::text AS "validFrom",valid_until::text AS "validUntil",branch_name AS "branchName",scope_name AS "scopeName",teacher_name AS "teacherName" FROM supervision_assignment_entries WHERE user_id=$1 AND revision=ANY($2::bigint[]) ORDER BY revision DESC,entry_index`
async function target(tx: TenantTx, id: string) {
  const row = oneOrNotFound(
    (await tx.query<Omit<Target, 'role'> & { role: Role }>(TARGET, [id])).rows,
    'Staff member',
  )
  if (row.role === 'parent') throw invalidError('Supervision is available for staff accounts only')
  return { ...row, role: row.role }
}
const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
async function detail(
  tx: TenantTx,
  staff: Target,
  cursor: string | null,
  limit: number,
  filter: string,
): Promise<SupervisionDetail> {
  const today = (
    await tx.query<{ today: string }>('SELECT app.organization_today()::text AS today')
  ).rows[0]!.today
  const latest = (await tx.query<VersionRow>(LATEST, [staff.id])).rows[0]
  const rows = (await tx.query<VersionRow>(HISTORY, [staff.id, cursor, limit + 1])).rows
  const { items, more } = pageOf(rows, limit)
  const revisions = [
    ...new Set([...(latest ? [latest.revision] : []), ...items.map((v) => v.revision)]),
  ]
  const entries = revisions.length
    ? (await tx.query<EntryRow>(ENTRIES, [staff.id, revisions])).rows
    : []
  const mapped = (v: VersionRow): SupervisionVersion => ({
    ...v,
    createdAt: v.createdAt.toISOString(),
    entries: entries
      .filter((e) => e.revision === v.revision)
      .map(({ revision: _r, ...entry }) => entry),
  })
  const current = latest ? mapped(latest) : null
  const overrides = (
    await tx.query<{ permission: string; granted: boolean }>(
      'SELECT permission,granted FROM user_permission_overrides WHERE user_id=$1',
      [staff.id],
    )
  ).rows
  const hasReadPermission =
    staff.status === 'active' &&
    (staff.role !== 'custom_staff' || staff.customStatus === 'active') &&
    canOperation(
      staff.role,
      resolvePermissions(
        staff.role,
        Object.fromEntries(overrides.map((v) => [v.permission, v.granted])),
        staff.rolePermissions,
      ),
      'supervision.read',
    )
  const configurationMatchesRole =
    !current ||
    (current.role === staff.role &&
      current.customRoleId === staff.customRoleId &&
      current.scopeMode === staff.scopeMode)
  return {
    user: {
      id: staff.id,
      name: staff.name,
      status: staff.status,
      role: staff.role,
      customRoleId: staff.customRoleId,
      scopeMode: staff.scopeMode,
    },
    today,
    revision: current?.revision ?? '0',
    hasReadPermission,
    configurationMatchesRole,
    current,
    history: items.map(mapped),
    nextCursor: more ? encodeCursor({ revision: items.at(-1)!.revision, filter }) : null,
    scheduledEntries:
      current && hasReadPermission && configurationMatchesRole
        ? current.entries.filter(
            (e) => e.validFrom <= today && (e.validUntil === null || e.validUntil >= today),
          )
        : [],
  }
}
const historyCursor = z.object({
  revision: serviceScopeRevisionSchema.refine((v) => v !== '0'),
  filter: z.string(),
})
export function supervisionRouters({ db }: Pick<ModuleDeps, 'db'>) {
  const personal = Router(),
    admin = Router({ mergeParams: true })
  for (const r of [personal, admin])
    r.use((_req, res, next) => {
      res.set('Cache-Control', 'private, no-store')
      next()
    })
  const mine = { query: cursorPageQuerySchema }
  personal.get('/mine', requireOperation('supervision.read'), validate(mine), async (_req, res) => {
    const { query } = inputOf(res, mine),
      auth = getAuth(res),
      filter = digest([auth.context.orgId, auth.user.id, auth.user.id])
    const c = decodeCursor(query.cursor, historyCursor)
    if (c && c.filter !== filter)
      throw conflictError('List filters changed; start from the first page')
    res.json(
      await withTenant(
        db,
        auth.context,
        async (tx) =>
          detail(tx, await target(tx, auth.user.id), c?.revision ?? null, query.limit, filter),
        { readOnly: true },
      ),
    )
  })
  admin.use(requireRole('super_admin'))
  const read = { params: idParamsSchema, query: cursorPageQuerySchema }
  admin.get('/', requireAccess('users', 'read'), validate(read), async (_req, res) => {
    const { params, query } = inputOf(res, read),
      auth = getAuth(res),
      filter = digest([auth.context.orgId, auth.user.id, params.id])
    const c = decodeCursor(query.cursor, historyCursor)
    if (c && c.filter !== filter)
      throw conflictError('List filters changed; start from the first page')
    res.json(
      await withTenant(
        db,
        auth.context,
        async (tx) =>
          detail(tx, await target(tx, params.id), c?.revision ?? null, query.limit, filter),
        { readOnly: true },
      ),
    )
  })
  const write = { params: idParamsSchema, body: updateSupervisionSchema }
  admin.put('/', requireAccess('users', 'write'), validate(write), async (req, res) => {
    const { params, body } = inputOf(res, write),
      auth = getAuth(res),
      filter = digest([auth.context.orgId, auth.user.id, params.id])
    const result = await withTenant(db, auth.context, async (tx) => {
      await tx.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('supervision:'||$1::uuid::text,0))",
        [params.id],
      )
      await tx.query('SELECT id FROM users WHERE id=$1 FOR SHARE', [params.id])
      const staff = await target(tx, params.id)
      if (
        staff.role !== body.expectedRole.role ||
        staff.customRoleId !== body.expectedRole.customRoleId ||
        staff.scopeMode !== body.expectedRole.scopeMode
      )
        throw conflictError('Supervision staff role changed; reload before saving')
      const before = (await tx.query<VersionRow>(LATEST, [params.id])).rows[0]
      if ((before?.revision ?? '0') !== body.expectedRevision)
        throw conflictError('Supervision assignments changed; reload before saving')
      if (body.expectedRevision === '9223372036854775807')
        throw conflictError('Supervision revision limit reached')
      const revision = (BigInt(body.expectedRevision) + 1n).toString()
      await tx.query(
        `INSERT INTO supervision_assignment_versions(organization_id,user_id,revision,role,custom_role_id,scope_mode,entry_count,reason,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          auth.context.orgId,
          params.id,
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
          `INSERT INTO supervision_assignment_entries(organization_id,user_id,revision,entry_index,domain,branch_id,class_id,service_id,group_id,teacher_id,valid_from,valid_until,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [
            auth.context.orgId,
            params.id,
            revision,
            i + 1,
            e.domain,
            e.branchId,
            e.classId,
            e.serviceId,
            e.groupId,
            e.teacherId,
            e.validFrom,
            e.validUntil,
            auth.user.id,
          ],
        )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'staff.supervision.configure',
          entity: 'user',
          entityId: params.id,
          after: {
            revision,
            entryCount: body.entries.length,
            entriesDigest: digest(body.entries),
            reason: body.reason,
          },
        },
        requestMeta(req),
      )
      return detail(tx, staff, null, 20, filter)
    })
    res.json(result)
  })
  return { personal, admin }
}
