import { withTenant, type TenantTx } from '@fk/db'
import {
  createOrganizationRoleSchema,
  updateOrganizationRoleSchema,
  cloneOrganizationRoleSchema,
  roleListQuerySchema,
  requiresMfa,
  idParamsSchema,
  normalizeArabic,
  uuidSchema,
  type Permission,
} from '@fk/shared'
import { Router } from 'express'
import { z } from 'zod'
import { auditInTx, requestMeta } from '../auth/audit'
import { getAuth, requirePermission, requireRole } from '../auth/middleware'
import {
  conflictError,
  decodeCursor,
  encodeCursor,
  inputOf,
  oneOrNotFound,
  orNull,
  pageOf,
} from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'

const create = { body: createOrganizationRoleSchema }
const update = {
  params: idParamsSchema,
  body: updateOrganizationRoleSchema,
}
const clone = {
  params: idParamsSchema,
  body: cloneOrganizationRoleSchema,
}
const one = { params: idParamsSchema }
const list = {
  query: roleListQuerySchema,
}
const cursorSchema = z.object({ n: z.string(), id: uuidSchema })
const COLUMNS = `r.id, r.name, r.description, r.permissions, r.scope_mode AS "scopeMode",
  r.require_mfa AS "requireMfa", r.status, r.revision::text,
  r.created_at AS "createdAt", r.updated_at AS "updatedAt",
  (SELECT count(*)::int FROM users u WHERE u.custom_role_id = r.id AND u.deleted_at IS NULL) AS "memberCount"`
const SELECT_ROLE = `SELECT ${COLUMNS} FROM organization_roles r WHERE r.id = $1`
const SELECT_ROLE_FOR_UPDATE = `${SELECT_ROLE} FOR UPDATE OF r`
const LIST_ROLES = `SELECT ${COLUMNS}, app.normalize_arabic(r.name) AS "sortKey" FROM organization_roles r
  WHERE ($1::text IS NULL OR r.status = $1)
    AND ($2::text IS NULL OR strpos(app.normalize_arabic(r.name), $2) > 0)
    AND ($3::text IS NULL OR (app.normalize_arabic(r.name), r.id) > ($3, $4::uuid))
    AND ($5::boolean OR (r.status = 'active' AND r.permissions <@ $6::text[]))
  ORDER BY app.normalize_arabic(r.name), r.id LIMIT $7`
type RoleRow = {
  id: string
  name: string
  description: string | null
  permissions: Permission[]
  scopeMode: 'branches' | 'classes'
  requireMfa: boolean
  status: 'active' | 'inactive'
  revision: string
  memberCount: number
}

export async function organizationRole(tx: TenantTx, id: string, lock = false): Promise<RoleRow> {
  if (lock) await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 141))', [id])
  return oneOrNotFound(
    (await tx.query<RoleRow>(lock ? SELECT_ROLE_FOR_UPDATE : SELECT_ROLE, [id])).rows,
    'Role',
  )
}

export function rolesRouter({ db }: ModuleDeps): Router {
  const router = Router()
  router.use(requireRole('super_admin', 'branch_manager'), requirePermission('permissions'))
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store')
    next()
  })

  router.get('/', validate(list), async (_req, res) => {
    const { query } = inputOf(res, list)
    const auth = getAuth(res)
    const cursor = decodeCursor(query.cursor, cursorSchema)
    const rows = await withTenant(
      db,
      auth.context,
      async (tx) =>
        (
          await tx.query<RoleRow & { sortKey: string }>(LIST_ROLES, [
            orNull(query.status),
            query.q ? normalizeArabic(query.q) : null,
            cursor?.n ?? null,
            cursor?.id ?? null,
            auth.user.role === 'super_admin',
            auth.permissions,
            query.limit + 1,
          ])
        ).rows,
      { readOnly: true },
    )
    const { items, more } = pageOf(rows, query.limit)
    const last = items[items.length - 1]
    res.json({
      items: items.map(({ sortKey: _sortKey, ...row }) => row),
      nextCursor: more && last ? encodeCursor({ n: last.sortKey, id: last.id }) : null,
    })
  })

  router.get('/:id', validate(one), async (_req, res) => {
    const { params } = inputOf(res, one)
    const auth = getAuth(res)
    const row = await withTenant(db, auth.context, (tx) => organizationRole(tx, params.id), {
      readOnly: true,
    })
    res.json(row)
  })

  router.post('/', requireRole('super_admin'), validate(create), async (req, res) => {
    const { body } = inputOf(res, create)
    const auth = getAuth(res)
    const result = await withTenant(db, auth.context, async (tx) => {
      const inserted = oneOrNotFound(
        (
          await tx.query<{ id: string }>(
            `INSERT INTO organization_roles (organization_id, name, description, permissions, scope_mode, require_mfa, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
            [
              auth.context.orgId,
              body.name,
              body.description ?? null,
              [...new Set(body.permissions)],
              body.scopeMode,
              body.requireMfa,
              body.status,
            ],
          )
        ).rows,
      )
      const after = await organizationRole(tx, inserted.id)
      await auditInTx(
        tx,
        auth.context,
        { action: 'role.create', entity: 'organization_role', entityId: inserted.id, after },
        requestMeta(req),
      )
      return after
    })
    res.status(201).json(result)
  })

  router.post('/:id/clone', requireRole('super_admin'), validate(clone), async (req, res) => {
    const { params, body } = inputOf(res, clone)
    const auth = getAuth(res)
    const result = await withTenant(db, auth.context, async (tx) => {
      const source = await organizationRole(tx, params.id, true)
      const inserted = oneOrNotFound(
        (
          await tx.query<{ id: string }>(
            `INSERT INTO organization_roles (organization_id, name, description, permissions, scope_mode, require_mfa, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'active') RETURNING id`,
            [
              auth.context.orgId,
              body.name,
              body.description === undefined ? source.description : body.description,
              source.permissions,
              source.scopeMode,
              source.requireMfa,
            ],
          )
        ).rows,
      )
      const after = await organizationRole(tx, inserted.id)
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'role.clone',
          entity: 'organization_role',
          entityId: inserted.id,
          before: { sourceRoleId: source.id, sourceRevision: source.revision },
          after,
        },
        requestMeta(req),
      )
      return after
    })
    res.status(201).json(result)
  })

  router.post('/:id/preview', requireRole('super_admin'), validate(update), async (_req, res) => {
    const { params, body } = inputOf(res, update)
    const auth = getAuth(res)
    const result = await withTenant(
      db,
      auth.context,
      async (tx) => {
        const before = await organizationRole(tx, params.id)
        if (before.revision !== body.expectedRevision)
          throw conflictError('This role changed; reload before reviewing it')
        const members = await tx.query<{ id: string; name: string; status: string }>(
          'SELECT id, name, status FROM users WHERE custom_role_id = $1 AND deleted_at IS NULL ORDER BY name_normalized, id',
          [params.id],
        )
        return {
          revision: before.revision,
          memberCount: before.memberCount,
          affectedUsers: members.rows,
          addedPermissions: body.permissions.filter((key) => !before.permissions.includes(key)),
          removedPermissions: before.permissions.filter((key) => !body.permissions.includes(key)),
          scopeChanged: before.scopeMode !== body.scopeMode,
          mfaChanged:
            requiresMfa('custom_staff', before.permissions, before.requireMfa) !==
            requiresMfa('custom_staff', body.permissions, body.requireMfa),
        }
      },
      { readOnly: true },
    )
    res.json(result)
  })

  router.patch('/:id', requireRole('super_admin'), validate(update), async (req, res) => {
    const { params, body } = inputOf(res, update)
    const auth = getAuth(res)
    const result = await withTenant(db, auth.context, async (tx) => {
      const before = await organizationRole(tx, params.id, true)
      if (before.revision !== body.expectedRevision)
        throw conflictError('This role changed; reload before saving')
      if (body.status === 'inactive' && before.memberCount > 0)
        throw conflictError('Reassign this role’s users before deactivating it')
      if (
        before.scopeMode !== body.scopeMode &&
        body.scopeMode === 'classes' &&
        before.memberCount > 0
      ) {
        const missing = await tx.query(
          `SELECT 1 FROM users u WHERE u.custom_role_id = $1 AND u.deleted_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM staff_nursery_assignment_markers v WHERE v.user_id = u.id)
            AND NOT EXISTS (SELECT 1 FROM user_class_scopes s WHERE s.user_id = u.id) LIMIT 1`,
          [params.id],
        )
        if (missing.rowCount)
          throw conflictError(
            'Assign class scopes to every member before changing this role’s scope',
          )
      }
      const changed = await tx.query(
        `UPDATE organization_roles SET name = $2, description = $3, permissions = $4, scope_mode = $5,
           require_mfa = $6, status = $7 WHERE id = $1 AND revision::text = $8 RETURNING id`,
        [
          params.id,
          body.name,
          body.description ?? null,
          [...new Set(body.permissions)],
          body.scopeMode,
          body.requireMfa,
          body.status,
          body.expectedRevision,
        ],
      )
      if (!changed.rowCount) throw conflictError('This role changed; reload before saving')
      const after = await organizationRole(tx, params.id)
      await auditInTx(
        tx,
        auth.context,
        { action: 'role.update', entity: 'organization_role', entityId: params.id, before, after },
        requestMeta(req),
      )
      return after
    })
    res.json(result)
  })
  return router
}
