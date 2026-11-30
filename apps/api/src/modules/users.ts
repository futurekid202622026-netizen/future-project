import { withTenant, type TenantTx } from '@fk/db'
import {
  MANAGER_LOCKED_PERMISSIONS,
  FINANCE_OPERATION_PERMISSIONS,
  canFinanceOperation,
  PERMISSIONS,
  ROLE_DEFAULT_PERMISSIONS,
  createUserSchema,
  idParamsSchema,
  linkKindSchema,
  normalizeArabic,
  resolvePermissions,
  staffProfileSchema,
  temporaryPasswordSchema,
  updateUserSchema,
  userBranchesSchema,
  userListQuerySchema,
  userPermissionsSchema,
  userScopeSchema,
  uuidSchema,
  type Role,
  type Permission,
} from '@fk/shared'
import { Router } from 'express'
import { z } from 'zod'
import { auditInTx, requestMeta } from '../auth/audit'
import { getAuth, requireAccess, requireRole, type Auth } from '../auth/middleware'
import {
  conflictError,
  decodeCursor,
  encodeCursor,
  forbiddenError,
  inputOf,
  invalidError,
  oneOrNotFound,
  orNull,
  pageOf,
} from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'
import { organizationRole } from './roles'
import { assertLegacyStaffScope, staffNurseryAssignmentsRouter } from './staff-nursery-assignments'
import { lockAttendanceStaff } from './staff-attendance-cards'

const COLUMNS = `u.id, u.name, u.email, u.phone_e164 AS phone, u.role, u.status,
  u.custom_role_id AS "customRoleId",
  (SELECT r.name FROM organization_roles r WHERE r.id = u.custom_role_id) AS "customRoleName",
  (SELECT r.permissions FROM organization_roles r WHERE r.id = u.custom_role_id) AS "rolePermissions",
  (SELECT r.scope_mode FROM organization_roles r WHERE r.id = u.custom_role_id) AS "scopeMode",
  (SELECT r.require_mfa FROM organization_roles r WHERE r.id = u.custom_role_id) AS "requireMfa",
  EXISTS (SELECT 1 FROM staff_nursery_assignment_markers v WHERE v.user_id = u.id) AS "assignmentConfigured",
  CASE WHEN u.role = 'teacher' THEN coalesce((SELECT array_agg(s.class_id ORDER BY s.class_id) FROM class_teachers s WHERE s.user_id = u.id), '{}')
    ELSE coalesce((SELECT array_agg(s.class_id ORDER BY s.class_id) FROM user_class_scopes s
             WHERE s.user_id = u.id), '{}') END AS "classIds",
  (u.password_hash IS NOT NULL) AS activated, u.must_change_password AS "mustChangePassword",
  u.last_login_at AS "lastLoginAt", u.created_at AS "createdAt",
  coalesce((SELECT array_agg(ub.branch_id ORDER BY ub.branch_id) FROM user_branches ub
             WHERE ub.user_id = u.id), '{}') AS "branchIds"`

const SELECT_ONE = `SELECT ${COLUMNS},
  (SELECT hire_date FROM staff_profiles sp WHERE sp.user_id = u.id) AS "hireDate",
  (SELECT base_salary_minor FROM staff_profiles sp WHERE sp.user_id = u.id) AS "baseSalaryMinor"
  FROM users u WHERE u.id = $1 AND u.deleted_at IS NULL AND u.role <> 'parent'`

const SELECT_LIST = `SELECT ${COLUMNS}, u.name_normalized AS "sortKey"
  FROM users u
 WHERE u.deleted_at IS NULL AND u.role <> 'parent'
   AND ($1::text IS NULL OR u.role = $1)
   AND ($2::text IS NULL OR u.status = $2)
   AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM user_branches ub WHERE ub.user_id = u.id AND ub.branch_id = $3))
   AND ($4::text IS NULL OR strpos(u.name_normalized, $4) > 0 OR strpos(lower(coalesce(u.email, '')), $4) > 0
        OR strpos(coalesce(u.phone_e164, ''), $4) > 0)
   AND ($5::text IS NULL OR (u.name_normalized, u.id) > ($5, $6::uuid))
 ORDER BY u.name_normalized, u.id
 LIMIT $7`

const PATCH_USER = `UPDATE users u SET
  name = CASE WHEN $2::jsonb ? 'name' THEN $2::jsonb->>'name' ELSE u.name END,
  email = CASE WHEN $2::jsonb ? 'email' THEN $2::jsonb->>'email' ELSE u.email END,
  phone_e164 = CASE WHEN $2::jsonb ? 'phone' THEN $2::jsonb->>'phone' ELSE u.phone_e164 END,
  role = CASE WHEN $2::jsonb ? 'role' THEN $2::jsonb->>'role' ELSE u.role END,
  custom_role_id = CASE WHEN $2::jsonb ? 'customRoleId' THEN ($2::jsonb->>'customRoleId')::uuid
    WHEN $2::jsonb ? 'role' AND $2::jsonb->>'role' <> 'custom_staff' THEN NULL ELSE u.custom_role_id END,
  status = CASE WHEN $2::jsonb ? 'status' THEN $2::jsonb->>'status' ELSE u.status END
 WHERE u.id = $1`

const cursorSchema = z.object({ n: z.string(), id: uuidSchema })

const list = { query: userListQuerySchema }
const create = { body: createUserSchema }
const one = { params: idParamsSchema }
const update = { params: idParamsSchema, body: updateUserSchema }
const branches = { params: idParamsSchema, body: userBranchesSchema }
const permissions = { params: idParamsSchema, body: userPermissionsSchema }
const profile = { params: idParamsSchema, body: staffProfileSchema }
const link = { params: idParamsSchema, body: linkKindSchema }
const scope = { params: idParamsSchema, body: userScopeSchema }
const temporaryPassword = { params: idParamsSchema, body: temporaryPasswordSchema }

type Row = {
  id: string
  role: Role
  status: string
  branchIds: string[]
  classIds: string[]
  customRoleId: string | null
  customRoleName: string | null
  rolePermissions: Permission[] | null
  scopeMode: 'branches' | 'classes' | null
  requireMfa: boolean | null
  assignmentConfigured: boolean
}

async function validateRoleAssignment(
  tx: TenantTx,
  auth: Auth,
  role: Role,
  customRoleId: string | null | undefined,
): Promise<Awaited<ReturnType<typeof organizationRole>> | null> {
  if (role !== 'custom_staff') {
    if (customRoleId) throw invalidError('Only custom staff can have a custom role', 'customRoleId')
    return null
  }
  if (!customRoleId) throw invalidError('Choose a custom role', 'customRoleId')
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 141))', [customRoleId])
  const definition = await organizationRole(tx, customRoleId, auth.user.role === 'super_admin')
  if (definition.status !== 'active')
    throw conflictError('This role is inactive; choose an active role')
  if (
    auth.user.role !== 'super_admin' &&
    definition.permissions.some((key) => key === 'learners' || key.startsWith('learners.'))
  )
    throw forbiddenError('Only a super admin can assign a role with learner registry permissions')
  if (
    auth.user.role !== 'super_admin' &&
    definition.permissions.some((key) => !auth.permissions.includes(key))
  ) {
    throw forbiddenError('You cannot assign a role with permissions you do not have')
  }
  return definition
}

async function replaceClassScopes(
  tx: TenantTx,
  organizationId: string,
  userId: string,
  branchIds: readonly string[],
  classIds: readonly string[],
  scopeMode: 'branches' | 'classes',
): Promise<void> {
  if (scopeMode === 'branches') {
    await tx.query('DELETE FROM user_class_scopes WHERE user_id = $1', [userId])
    return
  }
  const wanted = [...new Set(classIds)]
  if (scopeMode === 'classes' && wanted.length === 0)
    throw invalidError('Choose at least one class', 'classIds')
  if (wanted.length > 0) {
    const found = await tx.query<{ id: string; branch_id: string }>(
      `SELECT id, branch_id FROM classes WHERE id = ANY($1::uuid[]) AND branch_id = ANY($2::uuid[])
        AND deleted_at IS NULL AND status = 'active' ORDER BY id`,
      [wanted, branchIds],
    )
    if (found.rows.length !== wanted.length)
      throw forbiddenError('Every selected class must belong to a selected branch')
    await tx.query('DELETE FROM user_class_scopes WHERE user_id = $1', [userId])
    if (scopeMode === 'classes')
      for (const row of found.rows) {
        await tx.query(
          'INSERT INTO user_class_scopes (organization_id, user_id, branch_id, class_id) VALUES ($1, $2, $3, $4)',
          [organizationId, userId, row.branch_id, row.id],
        )
      }
  } else await tx.query('DELETE FROM user_class_scopes WHERE user_id = $1', [userId])
}

/** Match the canonical catalog → employee advisory → user row lock order. */
async function lockScopeCatalog(
  tx: TenantTx,
  branchIds: readonly string[],
  classIds: readonly string[],
): Promise<void> {
  await tx.query('SELECT id FROM branches WHERE id = ANY($1::uuid[]) ORDER BY id FOR SHARE', [
    [...new Set(branchIds)].sort(),
  ])
  await tx.query('SELECT id FROM classes WHERE id = ANY($1::uuid[]) ORDER BY id FOR SHARE', [
    [...new Set(classIds)].sort(),
  ])
}

function assertLockedScope(
  before: Row,
  lockedBranches: readonly string[],
  lockedClasses: readonly string[],
) {
  if (
    before.branchIds.some((id) => !lockedBranches.includes(id)) ||
    before.classIds.some((id) => !lockedClasses.includes(id))
  )
    throw conflictError('Staff scopes changed; reload before saving')
}

export function usersRouter({ db, services }: ModuleDeps): Router {
  const router = Router()
  const { auth: authService } = services
  const read = requireAccess('users', 'read')
  const write = requireAccess('users', 'write')
  router.use('/:id/assignments', staffNurseryAssignmentsRouter({ db }))

  async function target(tx: TenantTx, id: string): Promise<Row> {
    return oneOrNotFound((await tx.query<Row>(SELECT_ONE, [id])).rows, 'User')
  }

  router.get('/', read, validate(list), async (_req, res) => {
    const { query } = inputOf(res, list)
    const { context } = getAuth(res)
    const cursor = decodeCursor(query.cursor, cursorSchema)
    const rows = await withTenant(
      db,
      context,
      async (tx) =>
        (
          await tx.query<{ sortKey: string }>(SELECT_LIST, [
            orNull(query.role),
            orNull(query.status),
            orNull(query.branchId),
            query.q ? normalizeArabic(query.q) : null,
            cursor?.n ?? null,
            cursor?.id ?? null,
            query.limit + 1,
          ])
        ).rows,
    )
    const { items, more } = pageOf(rows, query.limit)
    const last = items[items.length - 1] as { sortKey: string; id: string } | undefined
    res.json({
      items: items.map(({ sortKey: _sortKey, ...user }) => user),
      nextCursor: more && last ? encodeCursor({ n: last.sortKey, id: last.id }) : null,
    })
  })

  router.get('/:id', read, validate(one), async (_req, res) => {
    const { params } = inputOf(res, one)
    const { context } = getAuth(res)
    const user = await withTenant(db, context, async (tx) => {
      const row = await target(tx, params.id)
      const overrides = await tx.query<{ permission: string; granted: boolean }>(
        'SELECT permission, granted FROM user_permission_overrides WHERE user_id = $1',
        [params.id],
      )
      const map = Object.fromEntries(overrides.rows.map((o) => [o.permission, o.granted]))
      return {
        ...row,
        permissions: resolvePermissions(row.role, map, row.rolePermissions ?? undefined),
      }
    })
    res.json(user)
  })

  router.post('/', write, validate(create), async (req, res) => {
    const { body } = inputOf(res, create)
    const auth = getAuth(res)
    if (
      auth.user.role !== 'super_admin' &&
      body.role !== 'teacher' &&
      body.role !== 'accountant' &&
      body.role !== 'custom_staff'
    ) {
      throw forbiddenError(
        'Branch managers can only create teachers, accountants and permitted custom staff',
      )
    }
    const branchIds = [...new Set(body.branchIds)]
    const passwordHash = body.temporaryPassword
      ? await authService.hashTemporaryPassword(body.temporaryPassword, [
          body.name,
          body.email,
          body.phone ?? '',
        ])
      : null
    const created = await withTenant(db, auth.context, async (tx) => {
      const definition = await validateRoleAssignment(tx, auth, body.role, body.customRoleId)
      const inserted = oneOrNotFound(
        (
          await tx.query<{ id: string }>(
            `INSERT INTO users (organization_id, role, custom_role_id, name, email, phone_e164,
              password_hash, must_change_password, password_changed_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CASE WHEN $8 THEN now() ELSE NULL END) RETURNING id`,
            [
              auth.context.orgId,
              body.role,
              definition?.id ?? null,
              body.name,
              body.email,
              orNull(body.phone),
              passwordHash,
              passwordHash !== null,
            ],
          )
        ).rows,
      )
      for (const branchId of branchIds) {
        await tx.query(
          'INSERT INTO user_branches (organization_id, user_id, branch_id) VALUES ($1, $2, $3)',
          [auth.context.orgId, inserted.id, branchId],
        )
      }
      if (definition)
        await replaceClassScopes(
          tx,
          auth.context.orgId,
          inserted.id,
          branchIds,
          body.classIds ?? [],
          definition.scopeMode,
        )
      if (auth.user.role === 'branch_manager' && body.role === 'accountant') {
        for (const permission of FINANCE_OPERATION_PERMISSIONS) {
          if (
            ROLE_DEFAULT_PERMISSIONS.accountant.includes(permission) &&
            !canFinanceOperation(
              { role: auth.user.role, permissions: auth.permissions },
              permission,
            )
          ) {
            await tx.query(
              `INSERT INTO user_permission_overrides (organization_id, user_id, permission, granted)
               VALUES ($1, $2, $3, false)`,
              [auth.context.orgId, inserted.id, permission],
            )
          }
        }
      }
      if (body.role !== 'super_admin') {
        await tx.query(
          `INSERT INTO staff_profiles (organization_id, user_id, hire_date, base_salary_minor)
           VALUES ($1, $2, $3, $4)`,
          [auth.context.orgId, inserted.id, orNull(body.hireDate), body.baseSalaryMinor],
        )
      }
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'user.create',
          entity: 'user',
          entityId: inserted.id,
          branchId: branchIds[0] ?? null,
          after: {
            role: body.role,
            customRoleId: definition?.id ?? null,
            email: body.email,
            branchIds,
            classIds: definition?.scopeMode === 'classes' ? (body.classIds ?? []) : [],
            credentialSetup: passwordHash ? 'temporary_password' : 'activation_link',
          },
        },
        requestMeta(req),
      )
      return target(tx, inserted.id)
    })
    res.set('Cache-Control', 'private, no-store')
    if (passwordHash) {
      res.status(201).json({ ...created, delivery: 'temporary_password' })
      return
    }
    const issued = await authService.issueLink(auth, created.id, 'activation', requestMeta(req))
    res.status(201).json({ ...created, delivery: issued.delivery })
  })

  router.patch('/:id', write, validate(update), async (req, res) => {
    const { params, body } = inputOf(res, update)
    const auth = getAuth(res)
    const self = params.id === auth.user.id
    if (
      self &&
      (body.role !== undefined || body.customRoleId !== undefined || body.status !== undefined)
    ) {
      throw forbiddenError('You cannot change your own role or status')
    }
    if (
      (body.role !== undefined || body.customRoleId !== undefined) &&
      auth.user.role !== 'super_admin'
    ) {
      throw forbiddenError('Only a super admin can change a role')
    }
    const updated = await withTenant(db, auth.context, async (tx) => {
      const initial = await target(tx, params.id)
      const changesScope =
        body.classIds !== undefined || body.role !== undefined || body.customRoleId !== undefined
      const lockedClasses = [...new Set([...initial.classIds, ...(body.classIds ?? [])])]
      if (changesScope && !initial.assignmentConfigured)
        await lockScopeCatalog(tx, initial.branchIds, lockedClasses)
      await lockAttendanceStaff(tx, params.id)
      const before = await target(tx, params.id)
      if (changesScope && !before.assignmentConfigured)
        assertLockedScope(before, initial.branchIds, lockedClasses)
      if (body.classIds !== undefined) await assertLegacyStaffScope(tx, params.id)
      const assignmentChanged = body.role !== undefined || body.customRoleId !== undefined
      if (before.role === 'custom_staff' && assignmentChanged && auth.user.role !== 'super_admin')
        throw forbiddenError('Only a super admin can change a custom role')
      const effectiveRole = body.role ?? before.role
      const effectiveCustomRoleId =
        body.customRoleId !== undefined
          ? body.customRoleId
          : effectiveRole === 'custom_staff'
            ? before.customRoleId
            : null
      const definition = assignmentChanged
        ? await validateRoleAssignment(tx, auth, effectiveRole, effectiveCustomRoleId)
        : null
      if (
        assignmentChanged &&
        auth.user.role !== 'super_admin' &&
        !['teacher', 'accountant', 'custom_staff'].includes(before.role)
      ) {
        throw forbiddenError('You cannot change this account’s role')
      }
      await tx.query(PATCH_USER, [params.id, JSON.stringify(body)])
      if (definition && !before.assignmentConfigured)
        await replaceClassScopes(
          tx,
          auth.context.orgId,
          params.id,
          before.branchIds,
          body.classIds ?? before.classIds,
          definition.scopeMode,
        )
      else if (body.classIds !== undefined) {
        if (before.role !== 'custom_staff')
          throw invalidError('Custom class scopes are only available for custom staff', 'classIds')
        await replaceClassScopes(
          tx,
          auth.context.orgId,
          params.id,
          before.branchIds,
          body.classIds,
          before.scopeMode ?? 'branches',
        )
      }
      if (
        assignmentChanged &&
        (effectiveRole !== before.role || effectiveCustomRoleId !== before.customRoleId)
      ) {
        // A new role starts from that role's defaults.
        await tx.query('DELETE FROM user_permission_overrides WHERE user_id = $1', [params.id])
        if (!before.assignmentConfigured && definition?.scopeMode !== 'classes')
          await tx.query('DELETE FROM user_class_scopes WHERE user_id = $1', [params.id])
      }
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'user.update',
          entity: 'user',
          entityId: params.id,
          branchId: before.branchIds[0] ?? null,
          before: { role: before.role, customRoleId: before.customRoleId, status: before.status },
          after: body,
        },
        requestMeta(req),
      )
      return {
        user: await target(tx, params.id),
        ended: body.status === 'inactive' || assignmentChanged,
      }
    })
    if (updated.ended) await authService.revokeUserSessions(auth, params.id, 'account_changed')
    res.json(updated.user)
  })

  router.delete('/:id', write, validate(one), async (req, res) => {
    const { params } = inputOf(res, one)
    const auth = getAuth(res)
    if (params.id === auth.user.id) throw invalidError('You cannot delete your own account')
    await withTenant(db, auth.context, async (tx) => {
      // The manager pointer is cleared below. Acquire that catalog lock before
      // the employee advisory used by canonical assignment writes.
      await tx.query(
        'SELECT id FROM branches WHERE manager_user_id = $1 ORDER BY id FOR NO KEY UPDATE',
        [params.id],
      )
      await lockAttendanceStaff(tx, params.id)
      const before = await target(tx, params.id)
      if (before.role === 'super_admin' && auth.user.role !== 'super_admin') throw forbiddenError()
      await tx.query("UPDATE users SET deleted_at = now(), status = 'inactive' WHERE id = $1", [
        params.id,
      ])
      await tx.query('UPDATE branches SET manager_user_id = NULL WHERE manager_user_id = $1', [
        params.id,
      ])
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'user.delete',
          entity: 'user',
          entityId: params.id,
          branchId: before.branchIds[0] ?? null,
          before: { role: before.role },
        },
        requestMeta(req),
      )
    })
    await authService.revokeUserSessions(auth, params.id, 'account_deleted')
    res.status(204).end()
  })

  router.put('/:id/branches', write, validate(branches), async (req, res) => {
    const { params, body } = inputOf(res, branches)
    const auth = getAuth(res)
    const wanted = [...new Set(body.branchIds)]
    const result = await withTenant(db, auth.context, async (tx) => {
      const initial = await target(tx, params.id)
      const lockedBranches = [...new Set([...initial.branchIds, ...wanted])]
      await lockScopeCatalog(tx, lockedBranches, initial.classIds)
      await assertLegacyStaffScope(tx, params.id)
      const before = await target(tx, params.id)
      assertLockedScope(before, lockedBranches, initial.classIds)
      if (before.role === 'super_admin') throw invalidError('A super admin works in every branch')
      if (before.role === 'custom_staff' && before.scopeMode === 'classes') {
        const retained = await tx.query(
          `SELECT 1 FROM user_class_scopes WHERE user_id = $1 AND branch_id = ANY($2::uuid[]) LIMIT 1`,
          [params.id, wanted],
        )
        if (!retained.rowCount)
          throw invalidError(
            'Use the scope editor to keep at least one class in the selected branches',
          )
      }
      // Rows outside the caller's own branches are invisible to a manager, so they stay as they are.
      const removed = await tx.query<{ branch_id: string }>(
        `DELETE FROM user_branches WHERE user_id = $1 AND NOT (branch_id = ANY ($2::uuid[]))
         RETURNING branch_id`,
        [params.id, wanted],
      )
      for (const branchId of wanted) {
        await tx.query(
          `INSERT INTO user_branches (organization_id, user_id, branch_id) VALUES ($1, $2, $3)
           ON CONFLICT (user_id, branch_id) DO NOTHING`,
          [auth.context.orgId, params.id, branchId],
        )
      }
      if (removed.rows.length > 0) {
        // A teacher stops teaching in branches they no longer work in.
        await tx.query(
          `DELETE FROM class_teachers ct USING classes c
            WHERE ct.class_id = c.id AND ct.user_id = $1 AND c.branch_id = ANY ($2::uuid[])`,
          [params.id, removed.rows.map((r) => r.branch_id)],
        )
      }
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'user.branches',
          entity: 'user',
          entityId: params.id,
          branchId: wanted[0] ?? null,
          before: { branchIds: before.branchIds },
          after: { branchIds: wanted },
        },
        requestMeta(req),
      )
      return target(tx, params.id)
    })
    res.json(result)
  })

  router.put('/:id/scope', write, validate(scope), async (req, res) => {
    const { params, body } = inputOf(res, scope)
    const auth = getAuth(res)
    if (params.id === auth.user.id) throw forbiddenError('You cannot change your own scope')
    const wantedBranches = [...new Set(body.branchIds)]
    const result = await withTenant(db, auth.context, async (tx) => {
      const initial = await target(tx, params.id)
      const lockedBranches = [...new Set([...initial.branchIds, ...wantedBranches])]
      const lockedClasses = [...new Set([...initial.classIds, ...body.classIds])]
      await lockScopeCatalog(tx, lockedBranches, lockedClasses)
      await assertLegacyStaffScope(tx, params.id)
      const before = await target(tx, params.id)
      assertLockedScope(before, lockedBranches, lockedClasses)
      if (before.role !== 'custom_staff')
        throw invalidError('Custom scopes are only available for custom staff')
      const definition = await validateRoleAssignment(tx, auth, before.role, before.customRoleId)
      if (!definition) throw invalidError('Choose a custom role')
      for (const branchId of wantedBranches) {
        if (auth.user.role !== 'super_admin' && !auth.context.branchIds.includes(branchId)) {
          throw forbiddenError('You cannot assign a branch outside your scope')
        }
        await tx.query(
          `INSERT INTO user_branches (organization_id, user_id, branch_id) VALUES ($1, $2, $3)
           ON CONFLICT (user_id, branch_id) DO NOTHING`,
          [auth.context.orgId, params.id, branchId],
        )
      }
      await replaceClassScopes(
        tx,
        auth.context.orgId,
        params.id,
        wantedBranches,
        body.classIds,
        definition.scopeMode,
      )
      await tx.query(
        'DELETE FROM user_branches WHERE user_id = $1 AND NOT (branch_id = ANY($2::uuid[]))',
        [params.id, wantedBranches],
      )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'user.scope',
          entity: 'user',
          entityId: params.id,
          branchId: wantedBranches[0] ?? null,
          before: { branchIds: before.branchIds, classIds: before.classIds },
          after: {
            branchIds: wantedBranches,
            classIds: definition.scopeMode === 'classes' ? body.classIds : [],
          },
        },
        requestMeta(req),
      )
      return target(tx, params.id)
    })
    res.json(result)
  })

  router.put(
    '/:id/permissions',
    requireAccess('users', 'write'),
    validate(permissions),
    async (req, res) => {
      const { params, body } = inputOf(res, permissions)
      const auth = getAuth(res)
      if (!auth.permissions.includes('permissions'))
        throw forbiddenError('You cannot change permissions')
      if (params.id === auth.user.id && auth.user.role !== 'super_admin') {
        throw forbiddenError('You cannot change your own permissions')
      }
      const result = await withTenant(db, auth.context, async (tx) => {
        const before = await target(tx, params.id)
        if (before.role === 'super_admin')
          throw invalidError('A super admin always has every permission')
        if (before.role === 'parent') throw invalidError('Parents have no staff permissions')
        const learnerGrants = Object.entries(body.permissions).filter(
          ([key]) => key === 'learners' || key.startsWith('learners.'),
        )
        if (learnerGrants.length) {
          if (auth.user.role !== 'super_admin')
            throw forbiddenError('Only a super admin can change learner registry permissions')
          for (const [key, granted] of learnerGrants) {
            if (!granted) continue
            if (
              before.role === 'accountant' ||
              (before.role === 'teacher' && key !== 'learners' && key !== 'learners.read') ||
              (before.role === 'custom_staff' &&
                before.scopeMode === 'classes' &&
                (key === 'learners.create' || key === 'learners.write'))
            )
              throw invalidError('This learner permission is unavailable for the employee role')
          }
        }
        const defaults = new Set<string>(
          before.role === 'custom_staff'
            ? (before.rolePermissions ?? [])
            : ROLE_DEFAULT_PERMISSIONS[before.role],
        )
        if (before.role === 'custom_staff') {
          if (auth.user.role !== 'super_admin')
            throw forbiddenError(
              'Only a super admin can change a custom staff member’s permissions',
            )
          await validateRoleAssignment(tx, auth, before.role, before.customRoleId)
          for (const [key, granted] of Object.entries(body.permissions)) {
            if (granted === true && !defaults.has(key))
              throw forbiddenError('A user override cannot add permissions outside the custom role')
          }
        }
        const unavailableFinance =
          auth.user.role === 'super_admin'
            ? []
            : FINANCE_OPERATION_PERMISSIONS.filter(
                (key) =>
                  !canFinanceOperation(
                    { role: auth.user.role, permissions: auth.permissions },
                    key,
                  ),
              )
        for (const key of unavailableFinance) {
          if (body.permissions[key] === true)
            throw forbiddenError('You cannot grant a financial operation you do not have')
        }
        const locked = new Set<string>([
          ...(auth.user.role === 'super_admin' ? ['branches'] : MANAGER_LOCKED_PERMISSIONS),
          ...unavailableFinance,
        ])
        // Only differences from the role's defaults are stored; locked keys are never touched.
        const overrides: [string, boolean][] = []
        for (const key of PERMISSIONS) {
          if (key === 'dashboard' || locked.has(key)) continue
          const wanted = body.permissions[key]
          if (wanted !== undefined && wanted !== defaults.has(key)) overrides.push([key, wanted])
        }
        await tx.query(
          `DELETE FROM user_permission_overrides WHERE user_id = $1 AND permission <> ALL ($2::text[])`,
          [params.id, [...locked]],
        )
        for (const [key, granted] of overrides) {
          await tx.query(
            `INSERT INTO user_permission_overrides (organization_id, user_id, permission, granted)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (user_id, permission) DO UPDATE SET granted = EXCLUDED.granted`,
            [auth.context.orgId, params.id, key, granted],
          )
        }
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'user.permissions',
            entity: 'user',
            entityId: params.id,
            branchId: before.branchIds[0] ?? null,
            after: Object.fromEntries(overrides),
          },
          requestMeta(req),
        )
        const stored = await tx.query<{ permission: string; granted: boolean }>(
          'SELECT permission, granted FROM user_permission_overrides WHERE user_id = $1',
          [params.id],
        )
        const map = Object.fromEntries(stored.rows.map((row) => [row.permission, row.granted]))
        return {
          id: params.id,
          permissions: resolvePermissions(before.role, map, before.rolePermissions ?? undefined),
        }
      })
      res.json(result)
    },
  )

  router.use('/:id/profile', (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store')
    next()
  })

  router.get('/:id/profile', read, validate(one), async (_req, res) => {
    const { params } = inputOf(res, one)
    const { context } = getAuth(res)
    const result = await withTenant(db, context, async (tx) => {
      await target(tx, params.id)
      const row = (
        await tx.query<{ revision: string; hireDate: string | null; baseSalaryMinor: number }>(
          `SELECT revision::text, hire_date AS "hireDate", base_salary_minor AS "baseSalaryMinor"
           FROM staff_profiles WHERE user_id = $1`,
          [params.id],
        )
      ).rows[0]
      return row ?? { revision: 'missing', hireDate: null, baseSalaryMinor: 0 }
    })
    res.json(result)
  })

  router.put('/:id/profile', write, validate(profile), async (req, res) => {
    const { params, body } = inputOf(res, profile)
    const auth = getAuth(res)
    const result = await withTenant(db, auth.context, async (tx) => {
      const before = await target(tx, params.id)
      if (before.role === 'super_admin') throw invalidError('A super admin has no staff profile')
      const { expectedRevision, ...value } = body
      const changed = await tx.query<{ revision: string }>(
        expectedRevision !== 'missing'
          ? `UPDATE staff_profiles sp SET
           hire_date = CASE WHEN $2::jsonb ? 'hireDate' THEN ($2::jsonb->>'hireDate')::date ELSE sp.hire_date END,
           base_salary_minor = CASE WHEN $2::jsonb ? 'baseSalaryMinor' THEN ($2::jsonb->>'baseSalaryMinor')::bigint ELSE sp.base_salary_minor END
           WHERE sp.user_id = $1 AND sp.revision::text = $3 RETURNING revision::text`
          : `INSERT INTO staff_profiles (organization_id, user_id, hire_date, base_salary_minor)
             VALUES ($3, $1, ($2::jsonb->>'hireDate')::date, coalesce(($2::jsonb->>'baseSalaryMinor')::bigint, 0))
             ON CONFLICT (user_id) DO NOTHING RETURNING revision::text`,
        expectedRevision !== 'missing'
          ? [params.id, JSON.stringify(value), expectedRevision]
          : [params.id, JSON.stringify(value), auth.context.orgId],
      )
      if (changed.rowCount === 0)
        throw conflictError('This staff profile changed; reload before saving')
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'user.profile',
          entity: 'user',
          entityId: params.id,
          branchId: before.branchIds[0] ?? null,
          after: value,
        },
        requestMeta(req),
      )
      return { ...(await target(tx, params.id)), profileRevision: changed.rows[0]!.revision }
    })
    res.json(result)
  })

  router.post('/:id/links', write, validate(link), async (req, res) => {
    const { params, body } = inputOf(res, link)
    const auth = getAuth(res)
    await withTenant(db, auth.context, (tx) => target(tx, params.id))
    const issued = await authService.issueLink(auth, params.id, body.kind, requestMeta(req))
    res.status(201).json({
      expiresAt: issued.expiresAt,
      delivery: issued.delivery,
      ...(issued.delivery === 'manual'
        ? {
            handover: {
              method: 'operator',
              instruction: `Ask an authorized operator to run pnpm --filter @fk/api admin:${body.kind === 'activation' ? 'activation' : 'password-reset'}-link -- --user-id ${params.id} and hand the newly issued link directly to the account holder.`,
            },
          }
        : {}),
    })
  })

  router.put('/:id/temporary-password', write, validate(temporaryPassword), async (req, res) => {
    const { params, body } = inputOf(res, temporaryPassword)
    const auth = getAuth(res)
    await authService.setTemporaryPassword(
      auth,
      params.id,
      body.temporaryPassword,
      requestMeta(req),
    )
    res.set('Cache-Control', 'private, no-store')
    res.json({ id: params.id, activated: true, mustChangePassword: true })
  })

  router.post('/:id/revoke-sessions', write, validate(one), async (_req, res) => {
    const { params } = inputOf(res, one)
    const auth = getAuth(res)
    await withTenant(db, auth.context, (tx) => target(tx, params.id))
    const count = await authService.revokeUserSessions(auth, params.id, 'revoked_by_admin')
    res.json({ revokedSessions: count })
  })

  // Lets a locked-out super admin or manager enrol a new authenticator. Super admin only.
  router.post('/:id/reset-2fa', requireRole('super_admin'), validate(one), async (req, res) => {
    const { params } = inputOf(res, one)
    const auth = getAuth(res)
    if (params.id === auth.user.id)
      throw forbiddenError('Ask another super admin to reset your own two-factor')
    await withTenant(db, auth.context, async (tx) => {
      const before = await target(tx, params.id)
      await tx.query('DELETE FROM user_recovery_codes WHERE user_id = $1', [params.id])
      await tx.query('DELETE FROM user_totp WHERE user_id = $1', [params.id])
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'user.2fa_reset',
          entity: 'user',
          entityId: params.id,
          branchId: before.branchIds[0] ?? null,
        },
        requestMeta(req),
      )
    })
    await authService.revokeUserSessions(auth, params.id, '2fa_reset')
    res.status(204).end()
  })

  return router
}
