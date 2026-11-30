import { createHash } from 'node:crypto'
import { withTenant } from '@fk/db'
import {
  createEducationServiceSchema,
  updateEducationServiceSchema,
  createServiceGroupSchema,
  updateServiceGroupSchema,
  serviceListQuerySchema,
  serviceGroupListQuerySchema,
  idParamsSchema,
  uuidSchema,
  type EducationService,
  type ServiceGroup,
} from '@fk/shared'
import { Router } from 'express'
import { z } from 'zod'
import { auditInTx, requestMeta } from '../auth/audit'
import { getAuth, requireOperation, requireRole } from '../auth/middleware'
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

const S = 's.id,s.name,s.status,s.revision::text AS revision'
const G = `g.id,g.name,g.status,g.revision::text AS revision,g.service_id AS "serviceId",
  g.branch_id AS "branchId",(SELECT b.name FROM branches b WHERE b.id=g.branch_id) AS "branchName",g.delivery_mode AS "deliveryMode"`
const SELECT_SERVICE_LIST = `SELECT ${S} FROM education_services s WHERE ($1::text IS NULL OR strpos(app.normalize_arabic(s.name),app.normalize_arabic($1))>0)
       AND ($2::text IS NULL OR s.status=$2) AND ($3::uuid IS NULL OR s.id>$3) ORDER BY s.id LIMIT $4`
const SELECT_GROUP = `SELECT ${G} FROM service_groups g WHERE g.id=$1 AND g.service_id=$2`
const SELECT_SERVICE = `SELECT ${S} FROM education_services s WHERE s.id=$1`
const INSERT_SERVICE = `INSERT INTO education_services AS s(organization_id,name,status) VALUES($1,$2,$3) RETURNING ${S}`
const LOCK_SERVICE = `SELECT ${S} FROM education_services s WHERE s.id=$1 FOR UPDATE`
const UPDATE_SERVICE = `UPDATE education_services AS s SET name=coalesce($2,name),status=coalesce($3,status) WHERE id=$1 AND revision=$4::bigint RETURNING ${S}`
const SELECT_GROUP_LIST = `SELECT ${G} FROM service_groups g WHERE g.service_id=$1 AND ($2::text IS NULL OR strpos(app.normalize_arabic(g.name),app.normalize_arabic($2))>0)
        AND ($3::text IS NULL OR g.status=$3) AND ($4::uuid IS NULL OR g.branch_id=$4) AND ($5::uuid IS NULL OR g.id>$5) ORDER BY g.id LIMIT $6`
const SELECT_GROUP_BY_ID = `SELECT ${G} FROM service_groups g WHERE g.id=$1`
const LOCK_GROUP = `SELECT ${G} FROM service_groups g WHERE g.id=$1 AND g.service_id=$2 FOR UPDATE OF g`
const SELECT_UPDATED_GROUP = `SELECT ${G} FROM service_groups g WHERE g.id=$1`
const service = { params: idParamsSchema }
const groupParams = z.object({ id: uuidSchema, groupId: uuidSchema })
const list = { query: serviceListQuerySchema }
const groups = { params: idParamsSchema, query: serviceGroupListQuerySchema }
const create = { body: createEducationServiceSchema }
const patch = { params: idParamsSchema, body: updateEducationServiceSchema }
const createGroup = { params: idParamsSchema, body: createServiceGroupSchema }
const patchGroup = { params: groupParams, body: updateServiceGroupSchema }
const oneGroup = { params: groupParams }
const cursorSchema = z
  .object({ id: uuidSchema, filter: z.string().regex(/^[0-9a-f]{64}$/) })
  .strict()

/** Catalog setup only: an active definition is not a priced, enrollable service. */
export function serviceScopesRouter({ db }: ModuleDeps): Router {
  const router = Router()
  router.use(requireOperation('services.read'), (_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store')
    next()
  })
  const admin = requireRole('super_admin')
  router.get('/', validate(list), async (_req, res) => {
    const { query } = inputOf(res, list)
    const auth = getAuth(res)
    const filter = createHash('sha256')
      .update(JSON.stringify([auth.context.orgId, auth.user.id, query.q, query.status]))
      .digest('hex')
    const cursor = decodeCursor(query.cursor, cursorSchema)
    if (cursor && cursor.filter !== filter)
      throw conflictError('List filters changed; start from the first page')
    const rows = await withTenant(
      db,
      auth.context,
      async (tx) =>
        (
          await tx.query<EducationService>(SELECT_SERVICE_LIST, [
            orNull(query.q),
            orNull(query.status),
            cursor?.id ?? null,
            query.limit + 1,
          ])
        ).rows,
      { readOnly: true },
    )
    const { items, more } = pageOf(rows, query.limit)
    res.json({ items, nextCursor: more ? encodeCursor({ id: items.at(-1)!.id, filter }) : null })
  })
  router.get('/:id', validate(service), async (_req, res) => {
    const { params } = inputOf(res, service)
    res.json(
      await withTenant(
        db,
        getAuth(res).context,
        async (tx) =>
          oneOrNotFound(
            (await tx.query<EducationService>(SELECT_SERVICE, [params.id])).rows,
            'Service',
          ),
        { readOnly: true },
      ),
    )
  })
  router.post('/', admin, validate(create), async (req, res) => {
    const { body } = inputOf(res, create)
    const auth = getAuth(res)
    const row = await withTenant(db, auth.context, async (tx) => {
      const after = oneOrNotFound(
        (
          await tx.query<EducationService>(INSERT_SERVICE, [
            auth.context.orgId,
            body.name,
            body.status,
          ])
        ).rows,
      )
      await auditInTx(
        tx,
        auth.context,
        { action: 'service.create', entity: 'education_service', entityId: after.id, after },
        requestMeta(req),
      )
      return after
    })
    res.status(201).json(row)
  })
  router.patch('/:id', admin, validate(patch), async (req, res) => {
    const { params, body } = inputOf(res, patch)
    const auth = getAuth(res)
    const row = await withTenant(db, auth.context, async (tx) => {
      const before = oneOrNotFound(
        (await tx.query<EducationService>(LOCK_SERVICE, [params.id])).rows,
        'Service',
      )
      if (before.revision !== body.expectedRevision)
        throw conflictError('Service changed; reload before saving')
      const after = oneOrNotFound(
        (
          await tx.query<EducationService>(UPDATE_SERVICE, [
            params.id,
            orNull(body.name),
            orNull(body.status),
            body.expectedRevision,
          ])
        ).rows,
      )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'service.update',
          entity: 'education_service',
          entityId: after.id,
          before,
          after,
        },
        requestMeta(req),
      )
      return after
    })
    res.json(row)
  })
  router.get('/:id/groups', validate(groups), async (_req, res) => {
    const { params, query } = inputOf(res, groups)
    const auth = getAuth(res)
    const filter = createHash('sha256')
      .update(
        JSON.stringify([
          auth.context.orgId,
          auth.user.id,
          params.id,
          query.q,
          query.status,
          query.branchId,
        ]),
      )
      .digest('hex')
    const cursor = decodeCursor(query.cursor, cursorSchema)
    if (cursor && cursor.filter !== filter)
      throw conflictError('List filters changed; start from the first page')
    const rows = await withTenant(
      db,
      auth.context,
      async (tx) => {
        oneOrNotFound(
          (await tx.query('SELECT id FROM education_services WHERE id=$1', [params.id])).rows,
          'Service',
        )
        return (
          await tx.query<ServiceGroup>(SELECT_GROUP_LIST, [
            params.id,
            orNull(query.q),
            orNull(query.status),
            orNull(query.branchId),
            cursor?.id ?? null,
            query.limit + 1,
          ])
        ).rows
      },
      { readOnly: true },
    )
    const { items, more } = pageOf(rows, query.limit)
    res.json({ items, nextCursor: more ? encodeCursor({ id: items.at(-1)!.id, filter }) : null })
  })
  router.post('/:id/groups', admin, validate(createGroup), async (req, res) => {
    const { params, body } = inputOf(res, createGroup)
    const auth = getAuth(res)
    const row = await withTenant(db, auth.context, async (tx) => {
      // Same catalog order as dated assignment saves: branch, service, group.
      oneOrNotFound(
        (
          await tx.query(
            "SELECT id FROM branches WHERE id=$1 AND status='active' AND deleted_at IS NULL FOR SHARE",
            [body.branchId],
          )
        ).rows,
        'Active branch',
      )
      oneOrNotFound(
        (
          await tx.query(
            "SELECT id FROM education_services WHERE id=$1 AND status='active' FOR SHARE",
            [params.id],
          )
        ).rows,
        'Active service',
      )
      const created = oneOrNotFound(
        (
          await tx.query<{ id: string }>(
            'INSERT INTO service_groups(organization_id,service_id,branch_id,name,delivery_mode,status) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
            [
              auth.context.orgId,
              params.id,
              body.branchId,
              body.name,
              body.deliveryMode,
              body.status,
            ],
          )
        ).rows,
      )
      const after = oneOrNotFound(
        (await tx.query<ServiceGroup>(SELECT_GROUP_BY_ID, [created.id])).rows,
      )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'service_group.create',
          entity: 'service_group',
          entityId: after.id,
          branchId: after.branchId,
          after,
        },
        requestMeta(req),
      )
      return after
    })
    res.status(201).json(row)
  })
  router.get('/:id/groups/:groupId', validate(oneGroup), async (_req, res) => {
    const { params } = inputOf(res, oneGroup)
    res.json(
      await withTenant(
        db,
        getAuth(res).context,
        async (tx) =>
          oneOrNotFound(
            (await tx.query<ServiceGroup>(SELECT_GROUP, [params.groupId, params.id])).rows,
            'Group',
          ),
        { readOnly: true },
      ),
    )
  })
  router.patch('/:id/groups/:groupId', admin, validate(patchGroup), async (req, res) => {
    const { params, body } = inputOf(res, patchGroup)
    const auth = getAuth(res)
    const row = await withTenant(db, auth.context, async (tx) => {
      const before = oneOrNotFound(
        (await tx.query<ServiceGroup>(LOCK_GROUP, [params.groupId, params.id])).rows,
        'Group',
      )
      if (before.revision !== body.expectedRevision)
        throw conflictError('Group changed; reload before saving')
      await tx.query(
        'UPDATE service_groups SET name=coalesce($2,name),status=coalesce($3,status) WHERE id=$1 AND revision=$4::bigint',
        [params.groupId, orNull(body.name), orNull(body.status), body.expectedRevision],
      )
      const after = oneOrNotFound(
        (await tx.query<ServiceGroup>(SELECT_UPDATED_GROUP, [params.groupId])).rows,
      )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'service_group.update',
          entity: 'service_group',
          entityId: after.id,
          branchId: after.branchId,
          before,
          after,
        },
        requestMeta(req),
      )
      return after
    })
    res.json(row)
  })
  return router
}
