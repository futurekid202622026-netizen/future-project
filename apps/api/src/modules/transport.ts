import { withTenant, type TenantTx } from '@fk/db'
import {
  createRouteSchema,
  idParamsSchema,
  routeListQuerySchema,
  routeStudentsSchema,
  updateRouteSchema,
  uuidSchema,
} from '@fk/shared'
import { Router } from 'express'
import { auditInTx, requestMeta } from '../auth/audit'
import {
  assertBranchAccess,
  getAuth,
  requireAccess,
  requireOperation,
  requireRole,
  type Auth,
} from '../auth/middleware'
import {
  forbiddenError,
  inputOf,
  invalidError,
  notFoundError,
  oneOrNotFound,
  orNull,
} from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'

const COLUMNS = `r.id, r.branch_id AS "branchId", r.name, r.bus_name AS "busName", r.driver_user_id AS "driverUserId",
  r.pickup_staff_user_id AS "pickupStaffUserId",
  r.driver_name AS "driverName", r.kind, r.fee_minor AS "feeMinor", r.currency, r.duration_months AS "durationMonths",
  r.notes, r.status,
  (SELECT count(*) FROM transport_route_students x WHERE x.route_id = r.id)::int AS "riderCount"`

const SELECT_ONE = `SELECT ${COLUMNS} FROM transport_routes r WHERE r.id = $1 AND r.deleted_at IS NULL`
const SELECT_LIST = `SELECT ${COLUMNS} FROM transport_routes r
 WHERE r.deleted_at IS NULL
   AND ($1::uuid IS NULL OR r.branch_id = $1)
   AND ($2::text IS NULL OR r.status = $2)
 ORDER BY r.name, r.id`

const RIDERS = `SELECT s.id, s.name, s.class_id AS "classId"
  FROM transport_route_students x JOIN students s ON s.id = x.student_id
 WHERE x.route_id = $1 ORDER BY s.name_normalized, s.id`

const PATCH = `UPDATE transport_routes r SET
  name = CASE WHEN $2::jsonb ? 'name' THEN $2::jsonb->>'name' ELSE r.name END,
  bus_name = CASE WHEN $2::jsonb ? 'busName' THEN $2::jsonb->>'busName' ELSE r.bus_name END,
  driver_user_id = CASE WHEN $2::jsonb ? 'driverUserId' THEN ($2::jsonb->>'driverUserId')::uuid ELSE r.driver_user_id END,
  pickup_staff_user_id = CASE WHEN $2::jsonb ? 'pickupStaffUserId' THEN ($2::jsonb->>'pickupStaffUserId')::uuid ELSE r.pickup_staff_user_id END,
  driver_name = CASE WHEN $2::jsonb ? 'driverName' THEN $2::jsonb->>'driverName' ELSE r.driver_name END,
  kind = CASE WHEN $2::jsonb ? 'kind' THEN $2::jsonb->>'kind' ELSE r.kind END,
  fee_minor = CASE WHEN $2::jsonb ? 'feeMinor' THEN ($2::jsonb->>'feeMinor')::bigint ELSE r.fee_minor END,
  duration_months = CASE WHEN $2::jsonb ? 'durationMonths' THEN ($2::jsonb->>'durationMonths')::int ELSE r.duration_months END,
  notes = CASE WHEN $2::jsonb ? 'notes' THEN $2::jsonb->>'notes' ELSE r.notes END,
  status = CASE WHEN $2::jsonb ? 'status' THEN $2::jsonb->>'status' ELSE r.status END
 WHERE r.id = $1`

const list = { query: routeListQuerySchema }
const create = { body: createRouteSchema }
const one = { params: idParamsSchema }
const pickupChild = { params: idParamsSchema.extend({ childId: uuidSchema }) }
const update = { params: idParamsSchema, body: updateRouteSchema }
const riders = { params: idParamsSchema, body: routeStudentsSchema }

export function transportRouter({ db }: ModuleDeps): Router {
  const router = Router()
  const read = requireAccess('transport', 'read')
  const write = requireAccess('transport', 'write')

  const pickup = Router()
  pickup.use(
    requireRole('custom_staff'),
    requireOperation('transport.pickup'),
    (_req, res, next) => {
      res.set('Cache-Control', 'private, no-store')
      next()
    },
  )
  const pickupView = async (auth: Auth, routeId: string | null, childId: string | null = null) => {
    const { result } = await withTenant(
      db,
      auth.context,
      async (tx) =>
        (
          await tx.query<{ result: unknown }>(
            'SELECT app.transport_pickup_view($1, $2) AS result',
            [routeId, childId],
          )
        ).rows[0]!,
    )
    if (result === null) throw notFoundError('Transport pickup record')
    return { items: result }
  }
  pickup.get('/', async (_req, res) => {
    res.json(await pickupView(getAuth(res), null))
  })
  pickup.get('/:id/children', validate(one), async (_req, res) => {
    res.json(await pickupView(getAuth(res), inputOf(res, one).params.id))
  })
  pickup.get('/:id/children/:childId/recipients', validate(pickupChild), async (_req, res) => {
    const { id, childId } = inputOf(res, pickupChild).params
    res.json(await pickupView(getAuth(res), id, childId))
  })
  router.use('/pickup-routes', pickup)

  async function assertPickupAssignment(
    tx: TenantTx,
    auth: Auth,
    staffId: string | null | undefined,
    branchId: string,
  ) {
    if (staffId === undefined) return
    if (auth.user.role !== 'super_admin' && auth.user.role !== 'branch_manager')
      throw forbiddenError()
    if (staffId === null) return
    const result = await tx.query(
      `SELECT 1 FROM users u JOIN user_branches ub ON ub.organization_id = u.organization_id AND ub.user_id = u.id
       WHERE u.id = $1 AND ub.branch_id = $2 AND u.role = 'custom_staff' AND u.status = 'active' AND u.deleted_at IS NULL`,
      [staffId, branchId],
    )
    if (!result.rowCount)
      throw invalidError('Choose an active employee assigned to this branch', 'pickupStaffUserId')
  }

  async function assertDriver(tx: TenantTx, driverId: string | null | undefined, branchId: string) {
    if (!driverId) return
    const ok = await tx.query(
      `SELECT 1 FROM users u JOIN user_branches ub ON ub.user_id = u.id
        WHERE u.id = $1 AND ub.branch_id = $2 AND u.deleted_at IS NULL AND u.status = 'active' AND u.role <> 'parent'`,
      [driverId, branchId],
    )
    if (ok.rowCount === 0)
      throw invalidError('The driver must be staff working in this branch', 'driverUserId')
  }

  const detail = async (tx: TenantTx, id: string) => ({
    ...oneOrNotFound((await tx.query(SELECT_ONE, [id])).rows, 'Route'),
    riders: (await tx.query(RIDERS, [id])).rows,
  })

  router.get('/routes', read, validate(list), async (_req, res) => {
    const { query } = inputOf(res, list)
    const { context } = getAuth(res)
    const rows = await withTenant(
      db,
      context,
      async (tx) =>
        (await tx.query(SELECT_LIST, [orNull(query.branchId), orNull(query.status)])).rows,
    )
    res.json({ items: rows })
  })

  router.get('/routes/:id', read, validate(one), async (_req, res) => {
    const { params } = inputOf(res, one)
    const { context } = getAuth(res)
    res.json(await withTenant(db, context, (tx) => detail(tx, params.id)))
  })

  router.post('/routes', write, validate(create), async (req, res) => {
    const { body } = inputOf(res, create)
    const auth = getAuth(res)
    assertBranchAccess(auth, body.branchId)
    const route = await withTenant(db, auth.context, async (tx) => {
      await assertDriver(tx, body.driverUserId, body.branchId)
      await assertPickupAssignment(tx, auth, body.pickupStaffUserId, body.branchId)
      const created = oneOrNotFound(
        (
          await tx.query<{ id: string }>(
            `INSERT INTO transport_routes
               (organization_id, branch_id, name, bus_name, driver_user_id, driver_name, kind, fee_minor, duration_months, notes, pickup_staff_user_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
            [
              auth.context.orgId,
              body.branchId,
              body.name,
              body.busName,
              orNull(body.driverUserId),
              body.driverName,
              body.kind,
              body.feeMinor,
              body.durationMonths,
              body.notes,
              orNull(body.pickupStaffUserId),
            ],
          )
        ).rows,
      )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'transport.route_create',
          entity: 'route',
          entityId: created.id,
          branchId: body.branchId,
          after: {
            name: body.name,
            feeMinor: body.feeMinor,
            pickupStaffUserId: body.pickupStaffUserId,
          },
        },
        requestMeta(req),
      )
      return detail(tx, created.id)
    })
    res.status(201).json(route)
  })

  router.patch('/routes/:id', write, validate(update), async (req, res) => {
    const { params, body } = inputOf(res, update)
    const auth = getAuth(res)
    const route = await withTenant(db, auth.context, async (tx) => {
      const before = oneOrNotFound(
        (
          await tx.query<{ branchId: string; pickupStaffUserId: string | null }>(
            `${SELECT_ONE} FOR UPDATE OF r`,
            [params.id],
          )
        ).rows,
        'Route',
      )
      await assertDriver(tx, body.driverUserId, before.branchId)
      await assertPickupAssignment(tx, auth, body.pickupStaffUserId, before.branchId)
      await tx.query(PATCH, [params.id, JSON.stringify(body)])
      const pickupChanged =
        body.pickupStaffUserId !== undefined && body.pickupStaffUserId !== before.pickupStaffUserId
      const pickupStaff = pickupChanged
        ? (
            await tx.query<{ id: string; name: string }>(
              'SELECT id, name FROM users WHERE id = ANY($1::uuid[])',
              [[before.pickupStaffUserId, body.pickupStaffUserId]],
            )
          ).rows
        : []
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'transport.route_update',
          entity: 'route',
          entityId: params.id,
          branchId: before.branchId,
          before: pickupChanged
            ? {
                pickupStaffUserId: before.pickupStaffUserId,
                pickupStaffName:
                  pickupStaff.find((staff) => staff.id === before.pickupStaffUserId)?.name ?? null,
              }
            : undefined,
          after: pickupChanged
            ? {
                ...body,
                pickupStaffName:
                  pickupStaff.find((staff) => staff.id === body.pickupStaffUserId)?.name ?? null,
              }
            : body,
        },
        requestMeta(req),
      )
      return detail(tx, params.id)
    })
    res.json(route)
  })

  router.delete('/routes/:id', write, validate(one), async (req, res) => {
    const { params } = inputOf(res, one)
    const auth = getAuth(res)
    await withTenant(db, auth.context, async (tx) => {
      const before = oneOrNotFound(
        (await tx.query<{ branchId: string }>(SELECT_ONE, [params.id])).rows,
        'Route',
      )
      await tx.query('DELETE FROM transport_route_students WHERE route_id = $1', [params.id])
      await tx.query(
        "UPDATE transport_routes SET deleted_at = now(), status = 'inactive' WHERE id = $1",
        [params.id],
      )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'transport.route_delete',
          entity: 'route',
          entityId: params.id,
          branchId: before.branchId,
        },
        requestMeta(req),
      )
    })
    res.status(204).end()
  })

  // Replaces the children riding a route. Only children of the route's own branch are accepted (finding N2).
  router.put('/routes/:id/students', write, validate(riders), async (req, res) => {
    const { params, body } = inputOf(res, riders)
    const auth = getAuth(res)
    const wanted = [...new Set(body.studentIds)]
    const route = await withTenant(db, auth.context, async (tx) => {
      const before = oneOrNotFound(
        (await tx.query<{ branchId: string }>(SELECT_ONE, [params.id])).rows,
        'Route',
      )
      const valid = await tx.query(
        `SELECT 1 FROM students WHERE id = ANY ($1::uuid[]) AND branch_id = $2 AND status = 'active' AND deleted_at IS NULL`,
        [wanted, before.branchId],
      )
      if (valid.rowCount !== wanted.length) {
        throw invalidError(
          'Some children are not active students of this route’s branch',
          'studentIds',
        )
      }
      await tx.query(
        'DELETE FROM transport_route_students WHERE route_id = $1 AND NOT (student_id = ANY ($2::uuid[]))',
        [params.id, wanted],
      )
      for (const studentId of wanted) {
        await tx.query(
          `INSERT INTO transport_route_students (organization_id, route_id, student_id) VALUES ($1, $2, $3)
           ON CONFLICT (route_id, student_id) DO NOTHING`,
          [auth.context.orgId, params.id, studentId],
        )
      }
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'transport.riders',
          entity: 'route',
          entityId: params.id,
          branchId: before.branchId,
          after: { count: wanted.length },
        },
        requestMeta(req),
      )
      return detail(tx, params.id)
    })
    res.json(route)
  })

  return router
}
