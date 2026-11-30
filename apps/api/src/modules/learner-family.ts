import { createHash } from 'node:crypto'
import { withTenant, type TenantTx } from '@fk/db'
import {
  cursorPageQuerySchema,
  familyGuardianSchema,
  updateLearnerFamilySchema,
  uuidSchema,
  normalizeArabic,
  guardianNurseryRightsRevisionSchema,
  type FamilyGuardian,
  type FamilyServiceScope,
  type LearnerFamilyDetail,
  type LearnerFamilyVersion,
} from '@fk/shared'
import { Router, type RequestHandler } from 'express'
import { z } from 'zod'
import { auditInTx, requestMeta } from '../auth/audit'
import { getAuth, requireOperation, requireRole } from '../auth/middleware'
import {
  conflictError,
  decodeCursor,
  encodeCursor,
  inputOf,
  oneOrNotFound,
  pageOf,
} from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'

const identity = z.object({ id: uuidSchema })
const pair = identity.extend({ guardianId: uuidSchema })
const revisionCursor = z.object({
  revision: guardianNurseryRightsRevisionSchema.refine((value) => value !== '0'),
  filter: z.string(),
})
const directoryColumns = `g.id,g.name,g.phone_e164 AS phone,g.email,(g.user_id IS NOT NULL) AS "hasAccount"`
const DIRECTORY = `SELECT ${directoryColumns} FROM guardians g WHERE g.deleted_at IS NULL AND ($1::text IS NULL OR strpos(g.name_normalized,$1)>0 OR strpos(g.phone_e164,$2)>0) AND ($3::uuid IS NULL OR g.id>$3) ORDER BY g.id LIMIT $4`
const GUARDIAN = `SELECT ${directoryColumns} FROM guardians g WHERE g.id=$1 AND g.deleted_at IS NULL`
const versionColumns = `revision::text,relation,active,valid_from::text AS "validFrom",valid_until::text AS "validUntil",reason,created_at AS "createdAt",created_by AS "createdBy"`
const LATEST = `SELECT ${versionColumns} FROM learner_family_versions WHERE learner_id=$1 AND guardian_id=$2 ORDER BY revision DESC LIMIT 1`
const HISTORY = `SELECT ${versionColumns} FROM learner_family_versions WHERE learner_id=$1 AND guardian_id=$2 AND ($3::bigint IS NULL OR revision<$3) ORDER BY revision DESC LIMIT $4`
const ENTRIES = `SELECT e.service_id AS "serviceId", e.branch_id AS "branchId",e.education,e.attendance,e.meetings,e.finance,e.health,e.submit_work AS "submitWork",e.pickup FROM learner_family_service_entries e WHERE learner_id=$1 AND guardian_id=$2 AND revision=$3 ORDER BY entry_index`
type Row = Omit<LearnerFamilyVersion, 'scopes' | 'createdAt'> & { createdAt: Date }
const fingerprint = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex')
async function guardian(tx: TenantTx, learnerId: string, guardianId: string) {
  oneOrNotFound(
    (await tx.query('SELECT id FROM learners WHERE id=$1', [learnerId])).rows,
    'Learner',
  )
  return oneOrNotFound((await tx.query<FamilyGuardian>(GUARDIAN, [guardianId])).rows, 'Guardian')
}
async function mapVersion(
  tx: TenantTx,
  learnerId: string,
  guardianId: string,
  row: Row,
): Promise<LearnerFamilyVersion> {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    scopes: (await tx.query<FamilyServiceScope>(ENTRIES, [learnerId, guardianId, row.revision]))
      .rows,
  }
}
async function detail(
  tx: TenantTx,
  learnerId: string,
  guardianId: string,
  cursor: string | null,
  limit: number,
  filter: string,
): Promise<LearnerFamilyDetail> {
  const g = await guardian(tx, learnerId, guardianId)
  const today = (
    await tx.query<{ today: string }>('SELECT app.organization_today()::text AS today')
  ).rows[0]!.today
  const latest = (await tx.query<Row>(LATEST, [learnerId, guardianId])).rows[0]
  const current = latest ? await mapVersion(tx, learnerId, guardianId, latest) : null
  const rows = (await tx.query<Row>(HISTORY, [learnerId, guardianId, cursor, limit + 1])).rows
  const { items, more } = pageOf(rows, limit)
  const history = []
  for (const row of items) history.push(await mapVersion(tx, learnerId, guardianId, row))
  const configuredScopes = []
  for (const scope of current?.scopes ?? []) {
    const names = (
      await tx.query<{ serviceName: string; branchName: string; available: boolean }>(
        `SELECT s.name AS "serviceName",b.name AS "branchName",(s.status='active' AND b.status='active' AND b.deleted_at IS NULL) AS available FROM education_services s CROSS JOIN branches b WHERE s.id=$1 AND b.id=$2`,
        [scope.serviceId, scope.branchId],
      )
    ).rows[0]
    configuredScopes.push({
      ...scope,
      serviceName: names?.serviceName ?? 'خدمة غير متاحة',
      branchName: names?.branchName ?? 'فرع غير متاح',
      available: names?.available ?? false,
    })
  }
  return {
    learnerId,
    guardian: g,
    today,
    revision: current?.revision ?? '0',
    current,
    history,
    configuredScopes,
    linkInEffect:
      !!current?.active &&
      current.validFrom <= today &&
      (current.validUntil === null || current.validUntil >= today),
    nextCursor: more ? encodeCursor({ revision: items.at(-1)!.revision, filter }) : null,
  }
}
export function learnerFamilyRouters({ db }: ModuleDeps) {
  const router = Router(),
    directoryRouter = Router()
  const protect: RequestHandler[] = [
    requireRole('super_admin'),
    requireOperation('learners.read'),
    (_req, res, next) => {
      res.set('Cache-Control', 'private, no-store')
      next()
    },
  ]
  directoryRouter.use(...protect)
  router.use('/:id/family', ...protect)
  const directory = {
    query: cursorPageQuerySchema
      .extend({ q: z.string().trim().min(2).max(200).optional() })
      .strict(),
  }
  directoryRouter.get('/guardians', validate(directory), async (_req, res) => {
    const { query } = inputOf(res, directory),
      auth = getAuth(res)
    const filter = fingerprint([auth.context.orgId, auth.user.id, query.q ?? null])
    const cursor = decodeCursor(query.cursor, z.object({ id: uuidSchema, filter: z.string() }))
    if (cursor && cursor.filter !== filter)
      throw conflictError('List filters changed; start from the first page')
    const rows = await withTenant(
      db,
      auth.context,
      async (tx) =>
        (
          await tx.query<FamilyGuardian>(DIRECTORY, [
            query.q ? normalizeArabic(query.q) : null,
            query.q ?? null,
            cursor?.id ?? null,
            query.limit + 1,
          ])
        ).rows,
      { readOnly: true },
    )
    const { items, more } = pageOf(rows, query.limit)
    res.json({ items, nextCursor: more ? encodeCursor({ id: items.at(-1)!.id, filter }) : null })
  })
  const create = {
    body: familyGuardianSchema.extend({ reason: z.string().trim().min(1).max(1000) }).strict(),
  }
  directoryRouter.post(
    '/guardians',
    requireOperation('learners.write'),
    validate(create),
    async (req, res) => {
      const { body } = inputOf(res, create),
        auth = getAuth(res)
      const result = await withTenant(db, auth.context, async (tx) => {
        const row = oneOrNotFound(
          (
            await tx.query<{ id: string }>(
              'INSERT INTO guardians(organization_id,name,phone_e164,email) VALUES($1,$2,$3,$4) RETURNING id',
              [auth.context.orgId, body.name, body.phone, body.email],
            )
          ).rows,
        )
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'family.guardian.create',
            entity: 'guardian',
            entityId: row.id,
            after: { reason: body.reason },
          },
          requestMeta(req),
        )
        return oneOrNotFound((await tx.query<FamilyGuardian>(GUARDIAN, [row.id])).rows)
      })
      res.status(201).json(result)
    },
  )
  const list = { params: identity, query: cursorPageQuerySchema }
  router.get('/:id/family', validate(list), async (_req, res) => {
    const { params, query } = inputOf(res, list),
      auth = getAuth(res)
    const filter = fingerprint([auth.context.orgId, auth.user.id, params.id])
    const cursor = decodeCursor(query.cursor, z.object({ id: uuidSchema, filter: z.string() }))
    if (cursor && cursor.filter !== filter)
      throw conflictError('List filters changed; start from the first page')
    const result = await withTenant(
      db,
      auth.context,
      async (tx) => {
        oneOrNotFound(
          (await tx.query('SELECT id FROM learners WHERE id=$1', [params.id])).rows,
          'Learner',
        )
        const rows = (
          await tx.query<{
            id: string
            name: string
            revision: string
            active: boolean
            relation: string
            validFrom: string
            validUntil: string | null
          }>(
            `SELECT DISTINCT ON(v.guardian_id) v.guardian_id AS id,g.name,v.revision::text,v.active,v.relation,v.valid_from::text AS "validFrom",v.valid_until::text AS "validUntil" FROM learner_family_versions v JOIN guardians g ON g.id=v.guardian_id WHERE v.learner_id=$1 AND ($2::uuid IS NULL OR v.guardian_id>$2) AND g.deleted_at IS NULL ORDER BY v.guardian_id,v.revision DESC LIMIT $3`,
            [params.id, cursor?.id ?? null, query.limit + 1],
          )
        ).rows
        const { items, more } = pageOf(rows, query.limit)
        return { items, nextCursor: more ? encodeCursor({ id: items.at(-1)!.id, filter }) : null }
      },
      { readOnly: true },
    )
    res.json(result)
  })
  const read = { params: pair, query: cursorPageQuerySchema }
  router.get('/:id/family/:guardianId', validate(read), async (_req, res) => {
    const { params, query } = inputOf(res, read),
      auth = getAuth(res)
    const filter = fingerprint([auth.context.orgId, auth.user.id, params.id, params.guardianId])
    const cursor = decodeCursor(query.cursor, revisionCursor)
    if (cursor && cursor.filter !== filter)
      throw conflictError('List filters changed; start from the first page')
    res.json(
      await withTenant(
        db,
        auth.context,
        (tx) =>
          detail(tx, params.id, params.guardianId, cursor?.revision ?? null, query.limit, filter),
        { readOnly: true },
      ),
    )
  })
  const write = { params: pair, body: updateLearnerFamilySchema }
  router.put(
    '/:id/family/:guardianId',
    requireOperation('learners.write'),
    validate(write),
    async (req, res) => {
      const { params, body } = inputOf(res, write),
        auth = getAuth(res)
      const filter = fingerprint([auth.context.orgId, auth.user.id, params.id, params.guardianId])
      const result = await withTenant(db, auth.context, async (tx) => {
        await guardian(tx, params.id, params.guardianId)
        await tx.query(
          "SELECT pg_advisory_xact_lock(hashtextextended('learner-family:'||$1::uuid::text||':'||$2::uuid::text,0))",
          [params.id, params.guardianId],
        )
        const before = (await tx.query<Row>(LATEST, [params.id, params.guardianId])).rows[0]
        if ((before?.revision ?? '0') !== body.expectedRevision)
          throw conflictError('Family service rights changed; reload before saving')
        if (body.expectedRevision === '9223372036854775807')
          throw conflictError('Family rights revision limit reached')
        const revision = (BigInt(body.expectedRevision) + 1n).toString()
        await tx.query(
          `INSERT INTO learner_family_versions(organization_id,learner_id,guardian_id,revision,relation,active,valid_from,valid_until,entry_count,reason,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [
            auth.context.orgId,
            params.id,
            params.guardianId,
            revision,
            body.relation,
            body.active,
            body.validFrom,
            body.validUntil,
            body.scopes.length,
            body.reason,
            auth.user.id,
          ],
        )
        for (const [index, scope] of body.scopes.entries())
          await tx.query(
            `INSERT INTO learner_family_service_entries(organization_id,learner_id,guardian_id,revision,entry_index,service_id,branch_id,education,attendance,meetings,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
            [
              auth.context.orgId,
              params.id,
              params.guardianId,
              revision,
              index + 1,
              scope.serviceId,
              scope.branchId,
              scope.education,
              scope.attendance,
              scope.meetings,
              auth.user.id,
            ],
          )
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'learner.family.configure',
            entity: 'learner',
            entityId: params.id,
            after: {
              guardianId: params.guardianId,
              revision,
              active: body.active,
              validFrom: body.validFrom,
              validUntil: body.validUntil,
              scopeCount: body.scopes.length,
              scopeDigest: fingerprint(body.scopes),
              reason: body.reason,
            },
          },
          requestMeta(req),
        )
        return detail(tx, params.id, params.guardianId, null, 20, filter)
      })
      res.json(result)
    },
  )
  return { directory: directoryRouter, learners: router }
}
