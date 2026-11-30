import { createHash } from 'node:crypto'
import { withTenant, type TenantTx } from '@fk/db'
import {
  canAdmitLearner,
  canLearnerOperation,
  createLearnerNurseryAdmissionSchema,
  createLearnerIdentitySchema,
  idParamsSchema,
  learnerIdentityListQuerySchema,
  normalizeArabic,
  updateLearnerIdentitySchema,
  uuidSchema,
  type LearnerIdentity,
  type LearnerIdentityDetail,
} from '@fk/shared'
import { Router, type RequestHandler } from 'express'
import { z } from 'zod'
import { auditInTx, requestMeta } from '../auth/audit'
import { getAuth } from '../auth/middleware'
import { canonicalPayload } from '../http/idempotency'
import {
  SQL_TODAY,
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
import { assertInitialEnrollmentFees, studentRegistrationWriter } from './student-registration'

const COLUMNS = `l.id, l.name, l.dob, l.gender, l.address,
  l.photo_file_id AS "photoFileId", l.revision::text AS revision, l.origin,
  l.registration_branch_id AS "registrationBranchId", rb.name AS "registrationBranchName",
  l.created_at AS "createdAt", l.updated_at AS "updatedAt"`
const JOIN_REGISTRATION = `LEFT JOIN branches rb ON rb.id = l.registration_branch_id
  AND rb.organization_id = l.organization_id`
const SELECT_ONE = `SELECT ${COLUMNS} FROM learners l ${JOIN_REGISTRATION} WHERE l.id = $1`
const SELECT_ONE_LOCK = `${SELECT_ONE} FOR UPDATE OF l`
const VALIDATE_BIRTH_DATE = `SELECT $1::date <= ${SQL_TODAY} AS valid`
const SELECT_TODAY = `SELECT ${SQL_TODAY}::text AS today`
const SELECT_NURSERY = `SELECT n.id, n.branch_id AS "branchId", b.name AS "branchName",
  n.class_id AS "classId", c.name AS "className", n.status,
  n.enrollment_date AS "enrollmentDate", n.withdrawn_on AS "withdrawnOn", n.deleted_at AS "deletedAt"
  FROM nursery_enrollments n
  JOIN branches b ON b.id = n.branch_id AND b.organization_id = n.organization_id
  LEFT JOIN classes c ON c.id = n.class_id AND c.organization_id = n.organization_id
  WHERE n.learner_id = $1`
const SELECT_LIST = `SELECT ${COLUMNS}, l.name_normalized AS "sortKey"
  FROM learners l ${JOIN_REGISTRATION}
  WHERE ($1::text IS NULL OR strpos(l.name_normalized, $1) > 0)
    AND ($2::uuid IS NULL OR l.registration_branch_id = $2
      OR EXISTS (SELECT 1 FROM nursery_enrollments n WHERE n.learner_id = l.id AND n.branch_id = $2))
    AND ($3::text IS NULL OR l.origin = $3)
    AND ($4::text IS NULL OR (l.name_normalized, l.id) > ($4, $5::uuid))
  ORDER BY l.name_normalized, l.id LIMIT $6`
const PATCH_IDENTITY = `UPDATE learners SET
  name = CASE WHEN $2::jsonb ? 'name' THEN $2::jsonb->>'name' ELSE name END,
  dob = CASE WHEN $2::jsonb ? 'dob' THEN ($2::jsonb->>'dob')::date ELSE dob END,
  gender = CASE WHEN $2::jsonb ? 'gender' THEN $2::jsonb->>'gender' ELSE gender END,
  address = CASE WHEN $2::jsonb ? 'address' THEN $2::jsonb->>'address' ELSE address END
  WHERE id = $1 AND revision::text = $3 RETURNING id`
const list = { query: learnerIdentityListQuerySchema }
const create = { body: createLearnerIdentitySchema }
const one = { params: idParamsSchema }
const update = { params: idParamsSchema, body: updateLearnerIdentitySchema }
const admission = { params: idParamsSchema, body: createLearnerNurseryAdmissionSchema }
const cursorSchema = z
  .object({ n: z.string().max(200), id: uuidSchema, filter: z.string().regex(/^[0-9a-f]{64}$/) })
  .strict()

function requireIdentity(action: 'read' | 'write'): RequestHandler {
  return (_req, res, next) => {
    const auth = getAuth(res)
    next(
      canLearnerOperation(auth.user.role, auth.permissions, action) ? undefined : forbiddenError(),
    )
  }
}

async function identity(tx: TenantTx, id: string, lock = false): Promise<LearnerIdentity> {
  return oneOrNotFound(
    (await tx.query<LearnerIdentity>(lock ? SELECT_ONE_LOCK : SELECT_ONE, [id])).rows,
    'Learner',
  )
}

async function detail(tx: TenantTx, id: string): Promise<LearnerIdentityDetail> {
  const row = await identity(tx, id)
  const nursery = await tx.query<NonNullable<LearnerIdentityDetail['nurseryEnrollment']>>(
    SELECT_NURSERY,
    [id],
  )
  return { ...row, nurseryEnrollment: nursery.rows[0] ?? null }
}

async function validateBirthDate(tx: TenantTx, dob: string | undefined): Promise<void> {
  if (dob === undefined) return
  const result = await tx.query<{ valid: boolean }>(VALIDATE_BIRTH_DATE, [dob])
  if (!result.rows[0]?.valid) throw invalidError('Date of birth cannot be in the future', 'dob')
}

/** Registry access is deliberately independent of every legacy student/service permission. */
export function learnersRouter({ db, services }: ModuleDeps): Router {
  const router = Router()
  const { writeRegistrationDetails } = studentRegistrationWriter(services.cipher)
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store')
    next()
  })

  router.get('/', requireIdentity('read'), validate(list), async (_req, res) => {
    const { query } = inputOf(res, list)
    const auth = getAuth(res)
    const cursor = decodeCursor(query.cursor, cursorSchema)
    const normalizedQuery = query.q ? normalizeArabic(query.q) : null
    const filter = createHash('sha256')
      .update(
        canonicalPayload({
          orgId: auth.context.orgId,
          q: normalizedQuery,
          branchId: query.branchId?.toLowerCase() ?? null,
          origin: query.origin ?? null,
        }),
      )
      .digest('hex')
    if (cursor && cursor.filter !== filter)
      throw invalidError('This cursor belongs to different filters', 'cursor')
    const rows = await withTenant(
      db,
      auth.context,
      async (tx) =>
        (
          await tx.query<LearnerIdentity & { sortKey: string }>(SELECT_LIST, [
            normalizedQuery,
            orNull(query.branchId),
            orNull(query.origin),
            cursor?.n ?? null,
            cursor?.id ?? null,
            query.limit + 1,
          ])
        ).rows,
      { readOnly: true },
    )
    const { items, more } = pageOf(rows, query.limit)
    const last = items[items.length - 1]
    res.json({
      items: items.map(({ sortKey: _sortKey, ...row }) => row),
      nextCursor: more && last ? encodeCursor({ n: last.sortKey, id: last.id, filter }) : null,
    })
  })

  router.get('/:id', requireIdentity('read'), validate(one), async (_req, res) => {
    const { params } = inputOf(res, one)
    const auth = getAuth(res)
    res.json(await withTenant(db, auth.context, (tx) => detail(tx, params.id), { readOnly: true }))
  })

  router.post('/', requireIdentity('write'), validate(create), async (req, res) => {
    const key = uuidSchema.parse(req.get('Idempotency-Key')).toLowerCase()
    const { body } = inputOf(res, create)
    const auth = getAuth(res)
    // Omitted and explicit-null gender represent the same normalized creation intent.
    const payload = { ...body, gender: body.gender ?? null }
    const digest = createHash('sha256').update(canonicalPayload(payload)).digest('hex')
    const row = await withTenant(db, auth.context, async (tx) => {
      const scope = `${auth.context.orgId}:${auth.user.id}:learner.identity.create:${key}`
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 147))', [scope])
      const prior = (
        await tx.query<{ payloadHash: string; learnerId: string }>(
          `SELECT payload_hash AS "payloadHash", learner_id AS "learnerId"
            FROM learner_identity_commands
            WHERE organization_id = $1 AND actor_id = $2 AND operation_key = $3`,
          [auth.context.orgId, auth.user.id, key],
        )
      ).rows[0]
      if (prior) {
        if (prior.payloadHash !== digest)
          throw conflictError('This operation key was already used with different details')
        // Authorization is resolved again for every request; replay returns today's permitted row.
        return detail(tx, prior.learnerId)
      }
      await validateBirthDate(tx, body.dob)
      oneOrNotFound(
        (
          await tx.query(
            `SELECT id FROM branches WHERE id = $1 AND deleted_at IS NULL AND status = 'active'`,
            [body.registrationBranchId],
          )
        ).rows,
        'Registration branch',
      )
      const inserted = oneOrNotFound(
        (
          await tx.query<{ id: string }>(
            `INSERT INTO learners
              (organization_id, origin, registration_branch_id, name, dob, gender, address)
              VALUES ($1, 'independent', $2, $3, $4, $5, $6) RETURNING id`,
            [
              auth.context.orgId,
              body.registrationBranchId,
              body.name,
              body.dob,
              body.gender ?? null,
              body.address,
            ],
          )
        ).rows,
      )
      const after = await detail(tx, inserted.id)
      await tx.query(
        `INSERT INTO learner_identity_commands
          (organization_id, actor_id, operation_key, payload_hash, learner_id)
          VALUES ($1, $2, $3, $4, $5)`,
        [auth.context.orgId, auth.user.id, key, digest, inserted.id],
      )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'learner.identity.create',
          entity: 'learner',
          entityId: after.id,
          branchId: body.registrationBranchId,
          after: { revision: after.revision, changedFields: ['name', 'dob', 'gender', 'address'] },
        },
        requestMeta(req),
      )
      return after
    })
    res.status(201).json(row)
  })

  router.post(
    '/:id/nursery-enrollment',
    (_req, res, next) => {
      const auth = getAuth(res)
      next(canAdmitLearner(auth.user.role, auth.permissions) ? undefined : forbiddenError())
    },
    validate(admission),
    async (req, res) => {
      const key = uuidSchema.parse(req.get('Idempotency-Key')).toLowerCase()
      const { params, body } = inputOf(res, admission)
      const auth = getAuth(res)
      assertInitialEnrollmentFees(auth, body.enrollment)
      const learnerId = params.id.toLowerCase()
      const payload = {
        learnerId,
        ...body,
        branchId: body.branchId.toLowerCase(),
        classId: body.classId?.toLowerCase() ?? null,
      }
      const digest = createHash('sha256').update(canonicalPayload(payload)).digest('hex')
      const row = await withTenant(db, auth.context, async (tx) => {
        const scope = `${auth.context.orgId}:${auth.user.id}:learner.nursery.admit:${key}`
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 148))', [scope])
        const prior = (
          await tx.query<{ payloadHash: string; learnerId: string }>(
            `SELECT payload_hash AS "payloadHash", learner_id AS "learnerId"
           FROM learner_nursery_admission_commands
           WHERE organization_id = $1 AND actor_id = $2 AND operation_key = $3`,
            [auth.context.orgId, auth.user.id, key],
          )
        ).rows[0]
        if (prior) {
          if (prior.payloadHash !== digest)
            throw conflictError('This operation key was already used with different details')
          return detail(tx, prior.learnerId)
        }
        // Match identity updates' lock order and serialize different keys for this learner.
        const student = await tx.query('SELECT id FROM students WHERE id = $1 FOR UPDATE', [
          learnerId,
        ])
        const before = await identity(tx, learnerId, true)
        if (
          before.origin !== 'independent' ||
          student.rowCount ||
          (await tx.query(SELECT_NURSERY, [learnerId])).rowCount
        )
          throw conflictError('This learner already has nursery registration')
        if (before.revision !== body.expectedRevision)
          throw conflictError('This learner changed; reload before registering')
        await validateBirthDate(tx, before.dob)
        if (before.dob < '2000-01-01')
          throw invalidError(
            'Nursery identities must retain a date of birth from 2000 onward',
            'dob',
          )
        const calendar = (await tx.query<{ today: string }>(SELECT_TODAY)).rows[0]!
        const enrollmentDate = body.enrollmentDate ?? calendar.today
        if (enrollmentDate < before.dob)
          throw invalidError('Enrollment cannot precede the date of birth', 'enrollmentDate')
        const branch = await tx.query(
          `SELECT id FROM branches WHERE id = $1 AND status = 'active' AND deleted_at IS NULL FOR SHARE`,
          [body.branchId],
        )
        if (!branch.rowCount) throw invalidError('Branch not found or inactive', 'branchId')
        if (body.classId) {
          const classroom = await tx.query(
            `SELECT id FROM classes WHERE id = $1 AND branch_id = $2 AND status = 'active' AND deleted_at IS NULL FOR SHARE`,
            [body.classId, body.branchId],
          )
          if (!classroom.rowCount)
            throw invalidError('Class not found, inactive, or in another branch', 'classId')
        }
        for (const [fileId, purpose, path] of [
          [
            body.enrollment.birthCertificateFileId,
            'birth_certificate',
            'enrollment.birthCertificateFileId',
          ],
          [
            body.enrollment.paymentReceiptFileId,
            'payment_receipt',
            'enrollment.paymentReceiptFileId',
          ],
        ] as const) {
          if (!fileId) continue
          const file = await tx.query(
            `SELECT id FROM files WHERE id = $1 AND branch_id = $2 AND purpose = $3
             AND deleted_at IS NULL AND scan_status = 'clean' FOR SHARE`,
            [fileId, body.branchId, purpose],
          )
          if (!file.rowCount)
            throw invalidError(
              'Document is unavailable, unverified, or belongs to another branch',
              path,
            )
        }
        // This receipt is checked by the same-ID bridge; its student backlink is deferred to commit.
        await tx.query(
          `INSERT INTO learner_nursery_admission_commands
           (organization_id, actor_id, operation_key, payload_hash, learner_id, expected_revision, branch_id, class_id, enrollment_date)
           VALUES ($1, $2, $3, $4, $5, $6::bigint, $7, $8, $9::date)`,
          [
            auth.context.orgId,
            auth.user.id,
            key,
            digest,
            learnerId,
            before.revision,
            body.branchId,
            body.classId ?? null,
            enrollmentDate,
          ],
        )
        await tx.query(
          `INSERT INTO students (id, organization_id, branch_id, class_id, name, dob, gender, address, enrollment_date, photo_file_id)
           VALUES ($1, $2, $3, $4, $5, $6::date, $7, $8, $9::date, $10)`,
          [
            learnerId,
            auth.context.orgId,
            body.branchId,
            body.classId ?? null,
            before.name,
            before.dob,
            before.gender,
            before.address,
            enrollmentDate,
            before.photoFileId,
          ],
        )
        await writeRegistrationDetails(tx, auth.context.orgId, learnerId, body)
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'learner.nursery.admit',
            entity: 'learner',
            entityId: learnerId,
            branchId: body.branchId,
            after: {
              revision: before.revision,
              studentId: learnerId,
              branchId: body.branchId,
              classId: body.classId ?? null,
              enrollmentDate,
            },
          },
          requestMeta(req),
        )
        return detail(tx, learnerId)
      })
      res.status(201).json(row)
    },
  )

  router.patch('/:id', requireIdentity('write'), validate(update), async (req, res) => {
    const { params, body } = inputOf(res, update)
    const auth = getAuth(res)
    const row = await withTenant(db, auth.context, async (tx) => {
      // All compatibility writes acquire the existing nursery row before the canonical identity.
      const nurseryStudent = await tx.query('SELECT id FROM students WHERE id = $1 FOR UPDATE', [
        params.id,
      ])
      const before = await identity(tx, params.id, true)
      // Admission can commit while this request waits for an initially independent identity.
      const hasNurseryStudent =
        nurseryStudent.rowCount ||
        (await tx.query('SELECT id FROM students WHERE id = $1', [params.id])).rowCount
      if (before.revision !== body.expectedRevision)
        throw conflictError('This learner changed; reload before saving')
      await validateBirthDate(tx, body.dob)
      // The legacy nursery row retains its existing date constraint during the compatibility phase.
      // Validate before the mirror trigger so a rejected update is a clean, atomic 400 response.
      if (hasNurseryStudent && body.dob !== undefined && body.dob < '2000-01-01')
        throw invalidError('Nursery identities must retain a date of birth from 2000 onward', 'dob')
      const changedFields = (['name', 'dob', 'gender', 'address'] as const).filter(
        (field) => body[field] !== undefined && body[field] !== before[field],
      )
      if (!changedFields.length) return detail(tx, params.id)
      const { expectedRevision, ...patch } = body
      const changed = await tx.query(PATCH_IDENTITY, [
        params.id,
        JSON.stringify(patch),
        expectedRevision,
      ])
      if (!changed.rowCount) throw conflictError('This learner changed; reload before saving')
      const after = await detail(tx, params.id)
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
      return after
    })
    res.json(row)
  })
  return router
}
