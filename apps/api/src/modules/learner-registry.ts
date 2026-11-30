import { createHash } from 'node:crypto'
import { withTenant, type TenantTx } from '@fk/db'
import {
  canScopedLearnerOperation,
  createLearnerIdentitySchema,
  idParamsSchema,
  learnerIdentityListQuerySchema,
  learnerRegistryBranchSchema,
  learnerRegistryRecordSchema,
  normalizeArabic,
  updateLearnerIdentitySchema,
  uuidSchema,
  type LearnerRegistryRecord,
} from '@fk/shared'
import { Router, type RequestHandler } from 'express'
import { z } from 'zod'
import { auditInTx, requestMeta } from '../auth/audit'
import { getAuth, type Auth } from '../auth/middleware'
import {
  conflictError,
  decodeCursor,
  encodeCursor,
  forbiddenError,
  inputOf,
  invalidError,
  notFoundError,
  orNull,
  pageOf,
  SQL_TODAY,
} from '../http/kit'
import { canonicalPayload } from '../http/idempotency'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'

const list = { query: learnerIdentityListQuerySchema }
const create = { body: createLearnerIdentitySchema }
const one = { params: idParamsSchema }
const update = { params: idParamsSchema, body: updateLearnerIdentitySchema }
const VALIDATE_BIRTH_DATE = `SELECT $1::date <= ${SQL_TODAY} AS valid`
const cursorSchema = z
  .object({ n: z.string().max(200), id: uuidSchema, filter: z.string().regex(/^[0-9a-f]{64}$/) })
  .strict()

function requireRegistry(action: 'read' | 'create' | 'write'): RequestHandler {
  return (_req, res, next) => {
    const auth = getAuth(res)
    next(
      canScopedLearnerOperation(auth.user.role, auth.permissions, action, auth.context.scopeMode)
        ? undefined
        : forbiddenError(),
    )
  }
}

/** These narrow RPCs never grant staff SELECT on the canonical identity tables. */
async function registryTransaction<T>(
  db: ModuleDeps['db'],
  auth: Auth,
  fn: (tx: TenantTx) => Promise<T>,
  readOnly = false,
): Promise<T> {
  try {
    return await withTenant(db, auth.context, fn, { readOnly })
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code
    if (code === 'P0002') throw notFoundError('Learner')
    if (code === '40001') throw conflictError('This learner changed; reload before saving')
    throw error
  }
}

function projection(value: unknown): LearnerRegistryRecord {
  const parsed = learnerRegistryRecordSchema.safeParse(value)
  if (!parsed.success) throw new Error('Invalid scoped learner projection')
  return parsed.data
}

async function detail(tx: TenantTx, id: string): Promise<LearnerRegistryRecord> {
  const row = (
    await tx.query<{ record: unknown }>('SELECT app.learner_registry_detail($1) AS record', [id])
  ).rows[0]
  if (!row?.record) throw notFoundError('Learner')
  return projection(row.record)
}

async function validateBirthDate(tx: TenantTx, dob: string | undefined): Promise<void> {
  if (dob === undefined) return
  const row = (await tx.query<{ valid: boolean }>(VALIDATE_BIRTH_DATE, [dob])).rows[0]
  if (!row?.valid) throw invalidError('Date of birth cannot be in the future', 'dob')
}

/** Scoped registry access is separate from existing administrator-only family/service workflows. */
export function learnerRegistryRouter({ db }: ModuleDeps): Router {
  const router = Router()
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store')
    next()
  })

  router.get('/branches', requireRegistry('read'), async (_req, res) => {
    const auth = getAuth(res)
    const rows = await registryTransaction(
      db,
      auth,
      async (tx) =>
        (
          await tx.query<{ id: string; name: string; can_create: boolean }>(
            'SELECT * FROM app.learner_registry_branches()',
          )
        ).rows,
      true,
    )
    res.json({
      items: rows.map((row) =>
        learnerRegistryBranchSchema.parse({
          id: row.id,
          name: row.name,
          canCreate: row.can_create,
        }),
      ),
    })
  })

  router.get('/', requireRegistry('read'), validate(list), async (_req, res) => {
    const { query } = inputOf(res, list)
    const auth = getAuth(res)
    const basic =
      auth.user.role === 'teacher' ||
      (auth.user.role === 'custom_staff' && auth.context.scopeMode === 'classes')
    if (basic && query.origin) throw invalidError('Origin filter is unavailable for basic views')
    const normalizedQuery = query.q ? normalizeArabic(query.q) : null
    const filter = createHash('sha256')
      .update(
        canonicalPayload({
          orgId: auth.context.orgId,
          userId: auth.user.id,
          role: auth.user.role,
          customRoleId: auth.user.customRoleId,
          scopeMode: auth.context.scopeMode ?? null,
          permissions: [...auth.permissions].sort(),
          branchIds: [...(auth.context.branchIds ?? [])].sort(),
          classIds: [...(auth.context.classIds ?? [])].sort(),
          q: normalizedQuery,
          branchId: query.branchId?.toLowerCase() ?? null,
          origin: query.origin ?? null,
        }),
      )
      .digest('hex')
    const cursor = decodeCursor(query.cursor, cursorSchema)
    if (cursor && cursor.filter !== filter)
      throw invalidError('This cursor belongs to different filters', 'cursor')
    const rows = await registryTransaction(
      db,
      auth,
      async (tx) =>
        (
          await tx.query<{ record: unknown; sort_key: string }>(
            'SELECT * FROM app.learner_registry_list($1,$2,$3,$4,$5,$6)',
            [
              normalizedQuery,
              orNull(query.branchId),
              orNull(query.origin),
              cursor?.n ?? null,
              cursor?.id ?? null,
              query.limit + 1,
            ],
          )
        ).rows,
      true,
    )
    const { items, more } = pageOf(rows, query.limit)
    const records = items.map((row) => projection(row.record))
    const last = items.at(-1)
    res.json({
      items: records,
      nextCursor:
        more && last ? encodeCursor({ n: last.sort_key, id: records.at(-1)!.id, filter }) : null,
    })
  })

  router.get('/:id', requireRegistry('read'), validate(one), async (_req, res) => {
    const { params } = inputOf(res, one)
    res.json(await registryTransaction(db, getAuth(res), (tx) => detail(tx, params.id), true))
  })

  router.post('/', requireRegistry('create'), validate(create), async (req, res) => {
    const key = uuidSchema.parse(req.get('Idempotency-Key')).toLowerCase()
    const { body } = inputOf(res, create)
    const auth = getAuth(res)
    const record = await registryTransaction(db, auth, async (tx) => {
      await validateBirthDate(tx, body.dob)
      const receipt = (
        await tx.query<{ result: { id: string; created: boolean } }>(
          'SELECT app.learner_registry_create($1,$2,$3,$4,$5,$6) AS result',
          [key, body.registrationBranchId, body.name, body.dob, body.gender ?? null, body.address],
        )
      ).rows[0]?.result
      if (!receipt || !uuidSchema.safeParse(receipt.id).success)
        throw new Error('Invalid scoped learner creation receipt')
      const after = await detail(tx, receipt.id)
      if (receipt.created) {
        if (after.accessLevel !== 'identity') throw new Error('Invalid scoped learner creator')
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'learner.identity.create',
            entity: 'learner',
            entityId: after.id,
            branchId: body.registrationBranchId,
            after: {
              revision: after.revision,
              changedFields: ['name', 'dob', 'gender', 'address'],
            },
          },
          requestMeta(req),
        )
      }
      return after
    })
    res.status(201).json(record)
  })

  router.patch('/:id', requireRegistry('write'), validate(update), async (req, res) => {
    const { params, body } = inputOf(res, update)
    const auth = getAuth(res)
    const record = await registryTransaction(db, auth, async (tx) => {
      const before = await detail(tx, params.id)
      if (before.accessLevel !== 'identity' || !before.canEdit)
        throw forbiddenError(
          before.editRestriction === 'shared_branches'
            ? 'Shared learner identity can be edited only by a system administrator'
            : 'Learner identity is outside your editing scope',
        )
      await validateBirthDate(tx, body.dob)
      const { expectedRevision, ...patch } = body
      const result = await tx.query<{ id: string }>(
        'SELECT app.learner_registry_update($1,$2::bigint,$3::jsonb) AS id',
        [params.id, expectedRevision, JSON.stringify(patch)],
      )
      if (!result.rows[0]?.id) throw notFoundError('Learner')
      const after = await detail(tx, result.rows[0].id)
      if (after.accessLevel !== 'identity') throw forbiddenError()
      if (after.revision !== before.revision) {
        const changedFields = (['name', 'dob', 'gender', 'address'] as const).filter(
          (field) => patch[field] !== undefined && patch[field] !== before[field],
        )
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'learner.identity.update',
            entity: 'learner',
            entityId: after.id,
            branchId: after.registrationBranchId ?? after.nurseryEnrollment?.branchId,
            before: { revision: before.revision },
            after: { revision: after.revision, changedFields },
          },
          requestMeta(req),
        )
      }
      return after
    })
    res.json(record)
  })
  return router
}
