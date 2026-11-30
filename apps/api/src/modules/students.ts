import { withTenant, type TenantTx } from '@fk/db'
import {
  createStudentSchema,
  endGuardianLinkSchema,
  idParamsSchema,
  linkGuardianSchema,
  normalizeArabic,
  parentAccountSchema,
  studentGuardianParamsSchema,
  studentListQuerySchema,
  studentPickupParamsSchema,
  studentStatusSchema,
  updateGuardianLinkSchema,
  updateGuardianSchema,
  updateStudentSchema,
  updateHealthSchema,
  pickupInputSchema,
  uuidSchema,
  canOperation,
  type Permission,
} from '@fk/shared'
import { Router, type RequestHandler } from 'express'
import { z } from 'zod'
import { auditInTx, requestMeta, type RequestMeta } from '../auth/audit'
import { getAuth, requireAccess, requireRole, type Auth } from '../auth/middleware'
import { assertOperation, requireRoleOrOperation } from '../auth/custom-access'
import {
  decodeCursor,
  encodeCursor,
  inputOf,
  invalidError,
  notFoundError,
  oneOrNotFound,
  orNull,
  pageOf,
} from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'
import { BASE_COLUMNS, SELECT_BASE, aad, loadStudentProfile } from './student-profile'
import {
  assertInitialEnrollmentFees,
  enrollmentUpdateSchema,
  studentRegistrationWriter,
} from './student-registration'

const SELECT_LIST = `SELECT ${BASE_COLUMNS}, s.name_normalized AS "sortKey",
       pg.name AS "guardianName", pg.phone AS "guardianPhone"
  FROM students s
  LEFT JOIN LATERAL (
    SELECT g.name, g.phone_e164 AS phone
      FROM student_guardians sg JOIN guardians g ON g.id = sg.guardian_id
     WHERE sg.student_id = s.id AND sg.active AND sg.is_primary LIMIT 1) pg ON true
 WHERE s.deleted_at IS NULL
   AND ($1::uuid IS NULL OR s.branch_id = $1)
   AND ($2::uuid IS NULL OR s.class_id = $2)
   AND ($3::text IS NULL OR s.status = $3)
   AND ($4::text IS NULL
        OR strpos(s.name_normalized, $4) > 0
        OR EXISTS (SELECT 1 FROM student_guardians sg JOIN guardians g ON g.id = sg.guardian_id
                    WHERE sg.student_id = s.id AND sg.active
                      AND (strpos(g.name_normalized, $4) > 0
                           OR ($5::text IS NOT NULL AND strpos(g.phone_e164, $5) > 0))))
   AND ($6::text IS NULL OR (s.name_normalized, s.id) > ($6, $7::uuid))
 ORDER BY s.name_normalized, s.id
 LIMIT $8`

const PATCH_STUDENT = `UPDATE students s SET
  name = CASE WHEN $2::jsonb ? 'name' THEN $2::jsonb->>'name' ELSE s.name END,
  dob = CASE WHEN $2::jsonb ? 'dob' THEN ($2::jsonb->>'dob')::date ELSE s.dob END,
  gender = CASE WHEN $2::jsonb ? 'gender' THEN $2::jsonb->>'gender' ELSE s.gender END,
  address = CASE WHEN $2::jsonb ? 'address' THEN $2::jsonb->>'address' ELSE s.address END,
  branch_id = CASE WHEN $2::jsonb ? 'branchId' THEN ($2::jsonb->>'branchId')::uuid ELSE s.branch_id END,
  class_id = CASE WHEN $2::jsonb ? 'classId' THEN ($2::jsonb->>'classId')::uuid ELSE s.class_id END,
  enrollment_date = CASE WHEN $2::jsonb ? 'enrollmentDate' THEN ($2::jsonb->>'enrollmentDate')::date ELSE s.enrollment_date END,
  photo_file_id = CASE WHEN $2::jsonb ? 'photoFileId' THEN ($2::jsonb->>'photoFileId')::uuid ELSE s.photo_file_id END
 WHERE s.id = $1`

const cursorSchema = z.object({ n: z.string(), id: uuidSchema })

const list = { query: studentListQuerySchema }
const create = { body: createStudentSchema }
const one = { params: idParamsSchema }
const update = { params: idParamsSchema, body: updateStudentSchema }
const status = { params: idParamsSchema, body: studentStatusSchema }
const health = { params: idParamsSchema, body: updateHealthSchema }
const enrollment = {
  params: idParamsSchema,
  body: enrollmentUpdateSchema,
}
const linkGuardian = { params: idParamsSchema, body: linkGuardianSchema }
const guardianLink = { params: studentGuardianParamsSchema, body: updateGuardianLinkSchema }
const endLink = { params: studentGuardianParamsSchema, body: endGuardianLinkSchema }
const guardianEdit = { params: studentGuardianParamsSchema, body: updateGuardianSchema }
const guardianOne = { params: studentGuardianParamsSchema }
const pickupAdd = { params: idParamsSchema, body: pickupInputSchema }
const pickupOne = { params: studentPickupParamsSchema }
const parentAccount = { params: idParamsSchema, body: parentAccountSchema }

type BaseRow = { id: string; branchId: string; classId: string | null; status: string }

export function studentsRouter({ db, services }: ModuleDeps): Router {
  const router = Router()
  const { cipher, auth: authService } = services
  const {
    writeHealth,
    writeEnrollment,
    upsertGuardian,
    saveGuardianIdentity,
    linkGuardianTo,
    assertClassFits,
    assertPhoto,
    writeRegistrationDetails,
  } = studentRegistrationWriter(cipher)
  const read = requireAccess('students', 'read')
  const write = requireAccess('students', 'write')
  const privateWrite =
    (key: Permission): RequestHandler =>
    (req, res, next) => {
      const auth = getAuth(res)
      if (auth.user.role !== 'custom_staff') return write(req, res, next)
      try {
        assertOperation(auth, 'students.read')
        assertOperation(auth, key.replace(/\.write$/, '.read') as Permission)
        assertOperation(auth, key)
        next()
      } catch (error) {
        next(error)
      }
    }

  async function ensurePrimary(tx: TenantTx, studentId: string) {
    const has = await tx.query(
      'SELECT 1 FROM student_guardians WHERE student_id = $1 AND active AND is_primary',
      [studentId],
    )
    if (has.rowCount === 0) {
      await tx.query(
        `UPDATE student_guardians SET is_primary = true
          WHERE student_id = $1 AND guardian_id = (
            SELECT guardian_id FROM student_guardians WHERE student_id = $1 AND active
             ORDER BY started_at, guardian_id LIMIT 1)`,
        [studentId],
      )
    }
  }

  const profile = (tx: TenantTx, studentId: string, auth: Auth) =>
    loadStudentProfile(tx, cipher, studentId, {
      role: auth.user.role,
      permissions: auth.permissions,
    })

  async function baseOf(tx: TenantTx, studentId: string): Promise<BaseRow> {
    return oneOrNotFound((await tx.query<BaseRow>(SELECT_BASE, [studentId])).rows, 'Student')
  }

  const audit = (
    tx: TenantTx,
    auth: Auth,
    meta: RequestMeta,
    action: string,
    studentId: string,
    branchId: string | null,
    data: { before?: Record<string, unknown>; after?: Record<string, unknown> } = {},
  ) =>
    auditInTx(
      tx,
      auth.context,
      { action, entity: 'student', entityId: studentId, branchId, ...data },
      meta,
    )

  router.get('/', read, validate(list), async (_req, res) => {
    const { query } = inputOf(res, list)
    const { context } = getAuth(res)
    const cursor = decodeCursor(query.cursor, cursorSchema)
    const needle = query.q ? normalizeArabic(query.q) : null
    const digits = query.q ? query.q.replace(/\D/g, '').replace(/^0+/, '') : ''
    const rows = await withTenant(
      db,
      context,
      async (tx) =>
        (
          await tx.query<{ sortKey: string; id: string }>(SELECT_LIST, [
            orNull(query.branchId),
            orNull(query.classId),
            orNull(query.status),
            needle,
            digits.length >= 4 ? digits : null,
            cursor?.n ?? null,
            cursor?.id ?? null,
            query.limit + 1,
          ])
        ).rows,
    )
    const { items, more } = pageOf(rows, query.limit)
    const last = items[items.length - 1]
    res.json({
      items: items.map(({ sortKey: _sortKey, ...student }) => student),
      nextCursor: more && last ? encodeCursor({ n: last.sortKey, id: last.id }) : null,
    })
  })

  router.get('/:id', read, validate(one), async (_req, res) => {
    const { params } = inputOf(res, one)
    const auth = getAuth(res)
    res.json(await withTenant(db, auth.context, (tx) => profile(tx, params.id, auth)))
  })

  router.post('/', write, validate(create), async (req, res) => {
    const { body } = inputOf(res, create)
    const auth = getAuth(res)
    const meta = requestMeta(req)
    assertInitialEnrollmentFees(auth, body.enrollment)
    if (auth.user.role === 'custom_staff') {
      assertOperation(auth, 'students.enrollment.write')
      if (body.health) assertOperation(auth, 'students.health.write')
      if (body.guardians.length) assertOperation(auth, 'students.guardians.write')
      if (body.guardians.some((guardian) => guardian.nationalId))
        assertOperation(auth, 'students.identity.write')
      if (body.pickups.length) assertOperation(auth, 'students.pickup.write')
      if (body.enrollment.birthCertificateReceived || body.enrollment.birthCertificateFileId)
        assertOperation(auth, 'students.documents.write')
      if (body.enrollment.paymentReceiptFileId) {
        assertOperation(auth, 'finance.receipts')
        assertOperation(auth, 'finance.collect')
      }
    }
    const orgId = auth.context.orgId
    const created = await withTenant(db, auth.context, async (tx) => {
      const branch = await tx.query(
        "SELECT 1 FROM branches WHERE id = $1 AND status = 'active' AND deleted_at IS NULL",
        [body.branchId],
      )
      if (branch.rowCount === 0) throw invalidError('Branch not found or inactive', 'branchId')
      await assertClassFits(tx, body.classId, body.branchId)
      await assertPhoto(tx, body.photoFileId, body.branchId)

      const student = oneOrNotFound(
        (
          await tx.query<{ id: string }>(
            `INSERT INTO students (organization_id, branch_id, class_id, name, dob, gender, address, enrollment_date, photo_file_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, coalesce($8::date, current_date), $9) RETURNING id`,
            [
              orgId,
              body.branchId,
              orNull(body.classId),
              body.name,
              body.dob,
              orNull(body.gender),
              body.address,
              orNull(body.enrollmentDate),
              orNull(body.photoFileId),
            ],
          )
        ).rows,
      )
      await writeRegistrationDetails(tx, orgId, student.id, body)
      await audit(tx, auth, meta, 'student.create', student.id, body.branchId, {
        after: { name: body.name, branchId: body.branchId, classId: body.classId ?? null },
      })
      return profile(tx, student.id, auth)
    })
    res.status(201).json(created)
  })

  router.patch('/:id', write, validate(update), async (req, res) => {
    const { params, body } = inputOf(res, update)
    const auth = getAuth(res)
    const result = await withTenant(db, auth.context, async (tx) => {
      const before = await baseOf(tx, params.id)
      if (body.branchId !== undefined && body.branchId !== before.branchId) {
        if (auth.user.role !== 'super_admin')
          throw invalidError('Only a super admin can move a student to another branch', 'branchId')
        // A class belongs to one branch: moving the child clears it unless a new one is given.
        if (body.classId === undefined) body.classId = null
      }
      const branchId = body.branchId ?? before.branchId
      if (body.classId !== undefined) await assertClassFits(tx, body.classId, branchId)
      if (body.photoFileId !== undefined) await assertPhoto(tx, body.photoFileId, branchId)
      await tx.query(PATCH_STUDENT, [params.id, JSON.stringify(body)])
      await audit(tx, auth, requestMeta(req), 'student.update', params.id, branchId, {
        before: { branchId: before.branchId, classId: before.classId },
        after: body,
      })
      return profile(tx, params.id, auth)
    })
    res.json(result)
  })

  router.post('/:id/status', write, validate(status), async (req, res) => {
    const { params, body } = inputOf(res, status)
    const auth = getAuth(res)
    const result = await withTenant(db, auth.context, async (tx) => {
      const before = await baseOf(tx, params.id)
      await tx.query(
        `UPDATE students SET status = $2,
                withdrawn_on = CASE WHEN $2 = 'withdrawn' THEN coalesce(withdrawn_on, current_date) ELSE NULL END
          WHERE id = $1`,
        [params.id, body.status],
      )
      await audit(tx, auth, requestMeta(req), 'student.status', params.id, before.branchId, {
        before: { status: before.status },
        after: { status: body.status, reason: body.reason ?? '' },
      })
      return profile(tx, params.id, auth)
    })
    res.json(result)
  })

  router.use('/:id/health', (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store')
    next()
  })

  router.get(
    '/:id/health',
    read,
    requireRoleOrOperation('students.health.read', 'super_admin', 'branch_manager', 'teacher'),
    validate(one),
    async (_req, res) => {
      const { params } = inputOf(res, one)
      const { context } = getAuth(res)
      const result = await withTenant(db, context, async (tx) => {
        await baseOf(tx, params.id)
        const row = (
          await tx.query<{
            revision: string
            d: string | null
            a: string | null
            n: string | null
          }>(
            `SELECT revision::text, diseases_encrypted AS d, allergies_encrypted AS a, notes_encrypted AS n
           FROM student_health WHERE student_id = $1`,
            [params.id],
          )
        ).rows[0]
        return {
          revision: row?.revision ?? 'missing',
          value: row
            ? {
                diseases: row.d ? cipher.decrypt(row.d, aad.diseases(params.id)) : '',
                allergies: row.a ? cipher.decrypt(row.a, aad.allergies(params.id)) : '',
                notes: row.n ? cipher.decrypt(row.n, aad.notes(params.id)) : '',
              }
            : null,
        }
      })
      res.json(result)
    },
  )

  router.put(
    '/:id/health',
    privateWrite('students.health.write'),
    validate(health),
    async (req, res) => {
      const { params, body } = inputOf(res, health)
      const auth = getAuth(res)
      const result = await withTenant(db, auth.context, async (tx) => {
        const before = await baseOf(tx, params.id)
        const { expectedRevision, ...value } = body
        const revision = await writeHealth(
          tx,
          auth.context.orgId,
          params.id,
          value,
          expectedRevision,
        )
        // Sensitive data is never copied into the log: only the fact that it changed.
        await audit(tx, auth, requestMeta(req), 'student.health_update', params.id, before.branchId)
        return { ...(await profile(tx, params.id, auth)), healthRevision: revision }
      })
      res.json(result)
    },
  )

  router.put(
    '/:id/enrollment',
    privateWrite('students.enrollment.write'),
    validate(enrollment),
    async (req, res) => {
      const { params, body } = inputOf(res, enrollment)
      const auth = getAuth(res)
      const custom = auth.user.role === 'custom_staff'
      const updatesFees =
        body.feeCycle !== undefined ||
        body.monthlyFeeMinor !== undefined ||
        body.annualFeeMinor !== undefined ||
        body.enrollmentPaymentMethod !== undefined
      if (updatesFees) assertOperation(auth, 'students.enrollment.fees')
      if (
        custom &&
        (body.birthCertificateReceived !== undefined || body.birthCertificateFileId !== undefined)
      )
        assertOperation(auth, 'students.documents.write')
      if (custom && body.paymentReceiptFileId !== undefined) {
        assertOperation(auth, 'finance.receipts')
        assertOperation(auth, 'finance.collect')
      }
      const result = await withTenant(db, auth.context, async (tx) => {
        const before = await baseOf(tx, params.id)
        let previousFees: Record<string, unknown> | undefined
        if (updatesFees) {
          // Serialize fee edits even when a legacy student has no enrollment row yet.
          await tx.query(
            "SELECT pg_advisory_xact_lock(hashtextextended('enrollment-fees:' || $1::uuid::text, 0))",
            [params.id],
          )
          previousFees = (
            await tx.query(
              `SELECT fee_cycle AS "feeCycle", monthly_fee_minor::double precision AS "monthlyFeeMinor",
              annual_fee_minor::double precision AS "annualFeeMinor", enrollment_payment_method AS "enrollmentPaymentMethod"
             FROM student_enrollment WHERE student_id = $1`,
              [params.id],
            )
          ).rows[0]
        }
        await writeEnrollment(
          tx,
          auth.context.orgId,
          params.id,
          body,
          !custom || canOperation(auth.user.role, auth.permissions, 'students.documents.write'),
          !custom ||
            (canOperation(auth.user.role, auth.permissions, 'finance.receipts') &&
              canOperation(auth.user.role, auth.permissions, 'finance.collect')),
        )
        await audit(
          tx,
          auth,
          requestMeta(req),
          'student.enrollment_update',
          params.id,
          before.branchId,
          {
            before: previousFees,
            after: {
              feeCycle: body.feeCycle,
              monthlyFeeMinor: body.monthlyFeeMinor,
              annualFeeMinor: body.annualFeeMinor,
              enrollmentPaymentMethod: body.enrollmentPaymentMethod,
              shift: body.shift,
              deliveryMethod: body.deliveryMethod,
              receivedUniform: body.receivedUniform,
              receivedBooks: body.receivedBooks,
            },
          },
        )
        return profile(tx, params.id, auth)
      })
      res.json(result)
    },
  )

  // ---- guardians --------------------------------------------------------------------------

  router.post(
    '/:id/guardians',
    privateWrite('students.guardians.write'),
    validate(linkGuardian),
    async (req, res) => {
      const { params, body } = inputOf(res, linkGuardian)
      const auth = getAuth(res)
      if (auth.user.role === 'custom_staff' && body.guardian.nationalId)
        assertOperation(auth, 'students.identity.write')
      const result = await withTenant(db, auth.context, async (tx) => {
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 3))', [params.id])
        const before = await baseOf(tx, params.id)
        const guardianId = await upsertGuardian(tx, auth.context.orgId, body.guardian)
        await linkGuardianTo(tx, auth.context.orgId, params.id, guardianId, body.guardian)
        await saveGuardianIdentity(tx, auth.context.orgId, guardianId, body.guardian)
        await ensurePrimary(tx, params.id)
        await audit(
          tx,
          auth,
          requestMeta(req),
          'student.guardian_link',
          params.id,
          before.branchId,
          {
            after: { guardianId, relation: body.guardian.relation },
          },
        )
        return profile(tx, params.id, auth)
      })
      res.status(201).json(result)
    },
  )

  router.patch(
    '/:id/guardians/:guardianId',
    privateWrite('students.guardians.write'),
    validate(guardianLink),
    async (req, res) => {
      const { params, body } = inputOf(res, guardianLink)
      const auth = getAuth(res)
      const result = await withTenant(db, auth.context, async (tx) => {
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 3))', [params.id])
        const before = await baseOf(tx, params.id)
        const link = await tx.query(
          'SELECT 1 FROM student_guardians WHERE student_id = $1 AND guardian_id = $2 AND active',
          [params.id, params.guardianId],
        )
        if (link.rowCount === 0) throw notFoundError('Guardian link')
        if (body.isPrimary) {
          await tx.query(
            'UPDATE student_guardians SET is_primary = false WHERE student_id = $1 AND is_primary AND guardian_id <> $2',
            [params.id, params.guardianId],
          )
        }
        await tx.query(
          `UPDATE student_guardians SET
           relation = CASE WHEN $3::jsonb ? 'relation' THEN $3::jsonb->>'relation' ELSE relation END,
           is_primary = CASE WHEN $3::jsonb ? 'isPrimary' THEN ($3::jsonb->>'isPrimary')::boolean ELSE is_primary END,
           can_pickup = CASE WHEN $3::jsonb ? 'canPickup' THEN ($3::jsonb->>'canPickup')::boolean ELSE can_pickup END
         WHERE student_id = $1 AND guardian_id = $2`,
          [params.id, params.guardianId, JSON.stringify(body)],
        )
        await ensurePrimary(tx, params.id)
        await audit(
          tx,
          auth,
          requestMeta(req),
          'student.guardian_update',
          params.id,
          before.branchId,
          {
            after: { guardianId: params.guardianId, ...body },
          },
        )
        return profile(tx, params.id, auth)
      })
      res.json(result)
    },
  )

  // Ending a link keeps the history and takes away the parent's access at once (finding M5).
  router.delete(
    '/:id/guardians/:guardianId',
    privateWrite('students.guardians.write'),
    validate(endLink),
    async (req, res) => {
      const { params, body } = inputOf(res, endLink)
      const auth = getAuth(res)
      const result = await withTenant(db, auth.context, async (tx) => {
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 3))', [params.id])
        const before = await baseOf(tx, params.id)
        const ended = await tx.query(
          `UPDATE student_guardians SET active = false, is_primary = false, ended_at = now(), ended_reason = $3
          WHERE student_id = $1 AND guardian_id = $2 AND active`,
          [params.id, params.guardianId, body.reason],
        )
        if (ended.rowCount === 0) throw notFoundError('Guardian link')
        await ensurePrimary(tx, params.id)
        await audit(
          tx,
          auth,
          requestMeta(req),
          'student.guardian_unlink',
          params.id,
          before.branchId,
          {
            after: { guardianId: params.guardianId, reason: body.reason },
          },
        )
        return profile(tx, params.id, auth)
      })
      res.json(result)
    },
  )

  router.patch(
    '/:id/guardians/:guardianId/details',
    privateWrite('students.guardians.write'),
    validate(guardianEdit),
    async (req, res) => {
      const { params, body } = inputOf(res, guardianEdit)
      const auth = getAuth(res)
      const { nationalId, link: linkFields, ...fields } = body
      if (auth.user.role === 'custom_staff' && nationalId !== undefined)
        assertOperation(auth, 'students.identity.write')
      const result = await withTenant(db, auth.context, async (tx) => {
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 3))', [params.id])
        const before = await baseOf(tx, params.id)
        const link = await tx.query(
          'SELECT 1 FROM student_guardians WHERE student_id = $1 AND guardian_id = $2 AND active',
          [params.id, params.guardianId],
        )
        if (link.rowCount === 0) throw notFoundError('Guardian')
        await tx.query(
          `UPDATE guardians g SET
           name = CASE WHEN $2::jsonb ? 'name' THEN $2::jsonb->>'name' ELSE g.name END,
           email = CASE WHEN $2::jsonb ? 'email' THEN $2::jsonb->>'email' ELSE g.email END,
           job = CASE WHEN $2::jsonb ? 'job' THEN $2::jsonb->>'job' ELSE g.job END,
           qualification = CASE WHEN $2::jsonb ? 'qualification' THEN $2::jsonb->>'qualification' ELSE g.qualification END
         WHERE g.id = $1`,
          [params.guardianId, JSON.stringify(fields)],
        )
        if (nationalId !== undefined) {
          await tx.query(
            `INSERT INTO guardian_identity (organization_id, guardian_id, national_id_encrypted)
           VALUES ($1, $2, $3)
           ON CONFLICT (guardian_id) DO UPDATE SET national_id_encrypted = EXCLUDED.national_id_encrypted`,
            [
              auth.context.orgId,
              params.guardianId,
              nationalId === null
                ? null
                : cipher.encrypt(nationalId, aad.nationalId(params.guardianId)),
            ],
          )
        }
        if (linkFields) {
          if (linkFields.isPrimary === true) {
            await tx.query(
              'UPDATE student_guardians SET is_primary = false WHERE student_id = $1 AND active AND is_primary',
              [params.id],
            )
          }
          const updatedLink = await tx.query(
            `UPDATE student_guardians sg SET
              relation = CASE WHEN $3::jsonb ? 'relation' THEN $3::jsonb->>'relation' ELSE sg.relation END,
              is_primary = CASE WHEN $3::jsonb ? 'isPrimary' THEN ($3::jsonb->>'isPrimary')::boolean ELSE sg.is_primary END,
              can_pickup = CASE WHEN $3::jsonb ? 'canPickup' THEN ($3::jsonb->>'canPickup')::boolean ELSE sg.can_pickup END
             WHERE student_id = $1 AND guardian_id = $2 AND active`,
            [params.id, params.guardianId, JSON.stringify(linkFields)],
          )
          if (updatedLink.rowCount === 0) throw notFoundError('Guardian link')
          await ensurePrimary(tx, params.id)
        }
        await audit(tx, auth, requestMeta(req), 'guardian.update', params.id, before.branchId, {
          after: { guardianId: params.guardianId, fields: Object.keys(body) },
        })
        return profile(tx, params.id, auth)
      })
      res.json(result)
    },
  )

  // Revealing an identity number is an event of its own, always logged.
  router.get(
    '/:id/guardians/:guardianId/national-id',
    requireRoleOrOperation('students.identity.read', 'super_admin', 'branch_manager'),
    validate(guardianOne),
    async (req, res) => {
      const { params } = inputOf(res, guardianOne)
      const auth = getAuth(res)
      const value = await withTenant(db, auth.context, async (tx) => {
        const before = await baseOf(tx, params.id)
        const row = (
          await tx.query<{ v: string | null }>(
            `SELECT gi.national_id_encrypted AS v
               FROM student_guardians sg JOIN guardian_identity gi ON gi.guardian_id = sg.guardian_id
              WHERE sg.student_id = $1 AND sg.guardian_id = $2 AND sg.active`,
            [params.id, params.guardianId],
          )
        ).rows[0]
        if (!row?.v) throw notFoundError('Identity number')
        await audit(
          tx,
          auth,
          requestMeta(req),
          'guardian.national_id_view',
          params.id,
          before.branchId,
          {
            after: { guardianId: params.guardianId },
          },
        )
        return cipher.decrypt(row.v, aad.nationalId(params.guardianId))
      })
      res.setHeader('Cache-Control', 'no-store')
      res.json({ nationalId: value })
    },
  )

  // ---- pickup authorizations ----------------------------------------------------------------

  router.post(
    '/:id/pickups',
    privateWrite('students.pickup.write'),
    validate(pickupAdd),
    async (req, res) => {
      const { params, body } = inputOf(res, pickupAdd)
      const auth = getAuth(res)
      const result = await withTenant(db, auth.context, async (tx) => {
        const before = await baseOf(tx, params.id)
        await tx.query(
          `INSERT INTO pickup_authorizations (organization_id, student_id, name, relation, phone_e164)
         VALUES ($1, $2, $3, $4, $5)`,
          [auth.context.orgId, params.id, body.name, body.relation, orNull(body.phone)],
        )
        await audit(tx, auth, requestMeta(req), 'student.pickup_add', params.id, before.branchId, {
          after: { name: body.name },
        })
        return profile(tx, params.id, auth)
      })
      res.status(201).json(result)
    },
  )

  router.delete(
    '/:id/pickups/:pickupId',
    privateWrite('students.pickup.write'),
    validate(pickupOne),
    async (req, res) => {
      const { params } = inputOf(res, pickupOne)
      const auth = getAuth(res)
      const result = await withTenant(db, auth.context, async (tx) => {
        const before = await baseOf(tx, params.id)
        const removed = await tx.query(
          'UPDATE pickup_authorizations SET deleted_at = now() WHERE id = $1 AND student_id = $2 AND deleted_at IS NULL',
          [params.pickupId, params.id],
        )
        if (removed.rowCount === 0) throw notFoundError('Pickup authorization')
        await audit(
          tx,
          auth,
          requestMeta(req),
          'student.pickup_remove',
          params.id,
          before.branchId,
          {
            after: { pickupId: params.pickupId },
          },
        )
        return profile(tx, params.id, auth)
      })
      res.json(result)
    },
  )

  // ---- parent portal account ---------------------------------------------------------------

  const accountOf = async (tx: TenantTx, studentId: string, guardianId?: string) => {
    const row = (
      await tx.query<{
        guardianId: string
        name: string
        phone: string
        email: string | null
        userId: string | null
        userStatus: string | null
        activated: boolean | null
        children: number
      }>(
        `SELECT g.id AS "guardianId", g.name, g.phone_e164 AS phone, g.email, g.user_id AS "userId",
                u.status AS "userStatus", (u.password_hash IS NOT NULL) AS activated,
                (SELECT count(*) FROM student_guardians x WHERE x.guardian_id = g.id AND x.active)::int AS children
           FROM student_guardians sg
           JOIN guardians g ON g.id = sg.guardian_id
           LEFT JOIN users u ON u.id = g.user_id
          WHERE sg.student_id = $1 AND sg.active AND ($2::uuid IS NULL OR g.id = $2)
          ORDER BY sg.is_primary DESC, g.name LIMIT 1`,
        [studentId, orNull(guardianId)],
      )
    ).rows[0]
    if (!row) throw notFoundError('Guardian')
    return row
  }

  router.get(
    '/:id/parent-account',
    write,
    requireRole('super_admin', 'branch_manager'),
    validate(one),
    async (_req, res) => {
      const { params } = inputOf(res, one)
      const { context } = getAuth(res)
      const row = await withTenant(db, context, async (tx) => {
        await baseOf(tx, params.id)
        return accountOf(tx, params.id)
      })
      res.json({
        linked: row.userId !== null,
        guardianId: row.guardianId,
        guardianName: row.name,
        phone: row.phone,
        status: row.userStatus,
        activated: row.activated ?? false,
        linkedChildrenCount: row.children,
      })
    },
  )

  // Creates the parent's login for a guardian. They set their own password from a link we send.
  router.post(
    '/:id/parent-account',
    write,
    requireRole('super_admin', 'branch_manager'),
    validate(parentAccount),
    async (req, res) => {
      const { params, body } = inputOf(res, parentAccount)
      const auth = getAuth(res)
      const meta = requestMeta(req)
      const account = await withTenant(db, auth.context, async (tx) => {
        const student = await baseOf(tx, params.id)
        const guardian = await accountOf(tx, params.id, body.guardianId)
        if (guardian.userId) return { created: false, userId: guardian.userId }
        const user = oneOrNotFound(
          (
            await tx.query<{ id: string }>(
              `INSERT INTO users (organization_id, role, name, email, phone_e164)
             VALUES ($1, 'parent', $2, $3, $4) RETURNING id`,
              [auth.context.orgId, guardian.name, orNull(guardian.email), guardian.phone],
            )
          ).rows,
        )
        await tx.query('UPDATE guardians SET user_id = $2 WHERE id = $1', [
          guardian.guardianId,
          user.id,
        ])
        await audit(tx, auth, meta, 'student.parent_account_create', params.id, student.branchId, {
          after: { guardianId: guardian.guardianId, userId: user.id },
        })
        return { created: true, userId: user.id }
      })
      const issued = account.created
        ? await authService.issueLink(auth, account.userId, 'activation', meta)
        : undefined
      res.status(account.created ? 201 : 200).json({
        created: account.created,
        ...(issued ? { delivery: issued.delivery } : {}),
      })
    },
  )

  return router
}
