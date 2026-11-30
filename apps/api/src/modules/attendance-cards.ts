import { createHash, randomBytes } from 'node:crypto'
import { withTenant, type TenantTx } from '@fk/db'
import { objectLocation } from '@fk/files'
import {
  attendanceCardIssueSchema,
  attendanceScanSchema,
  canOperation,
  cursorPageQuerySchema,
  ERROR_CODES,
  normalizeArabic,
  searchSchema,
  uuidSchema,
  type AttendanceCardMetadata,
} from '@fk/shared'
import { Router, type RequestHandler } from 'express'
import { z } from 'zod'
import { auditInTx, requestMeta } from '../auth/audit'
import { can, getAuth, requireAccess, requireRole } from '../auth/middleware'
import { AppError } from '../http/errors'
import {
  conflictError,
  decodeCursor,
  encodeCursor,
  forbiddenError,
  inputOf,
  notFoundError,
  oneOrNotFound,
  orNull,
  ORG_TZ,
  SQL_TODAY,
  pageOf,
} from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'

const studentParams = z.object({ studentId: uuidSchema }).strict()
const cardParams = z.object({ cardId: uuidSchema }).strict()
const emptyBody = z.object({}).strict()
const directoryQuery = cursorPageQuerySchema
  .extend({
    branchId: uuidSchema.optional(),
    classId: uuidSchema.optional(),
    q: searchSchema.optional(),
  })
  .strict()
const directoryCursor = z.object({ name: z.string().max(200), id: uuidSchema }).strict()

const student = { params: studentParams }
const issue = { params: studentParams, body: attendanceCardIssueSchema }
const revoke = { params: cardParams, body: emptyBody }
const scan = { body: attendanceScanSchema }
const directory = { query: directoryQuery }

type Student = {
  studentId: string
  studentName: string
  branchId: string
  classId: string
  className: string
}
type Card = { id: string; issuedAt: string }
type DirectoryStudent = {
  studentId: string
  studentName: string
  studentStatus: 'active' | 'inactive' | 'withdrawn'
  branchId: string
  branchName: string | null
  classId: string | null
  className: string | null
  classStatus: 'active' | 'inactive' | null
  educationStageName: string | null
  card: Card | null
  nameKey: string
}
type Attendance = {
  id: string
  status: 'present' | 'absent' | 'late'
  checkIn: string | null
  checkOut: string | null
  note: string
}
type ExistingAttendance = Attendance & { branchId: string; classId: string }

const CARD = `SELECT id, issued_at AS "issuedAt"
  FROM student_attendance_cards WHERE student_id = $1 AND revoked_at IS NULL`
const ATTENDANCE_COLUMNS = `id, status, check_in AS "checkIn", check_out AS "checkOut", note`
const SELECT_DAY = `SELECT ${SQL_TODAY} AS date, ${ORG_TZ} AS timezone`
const SELECT_EXISTING = `SELECT ${ATTENDANCE_COLUMNS}, branch_id AS "branchId", class_id AS "classId"
  FROM student_attendance WHERE student_id = $1 AND date = $2::date`
const ELIGIBLE_STUDENT = `SELECT i."studentId", i."studentName", i."branchId", i."classId", i."className"
  FROM app.attendance_students() i JOIN classes c ON c.id = i."classId"
  WHERE i."studentId" = $1 AND i.status = 'active' AND i."deletedAt" IS NULL
    AND c.status = 'active' AND c.deleted_at IS NULL
    AND app.attendance_scope(i."branchId", i."classId")`
const CARD_DIRECTORY = `SELECT i.id AS "studentId", i.name AS "studentName",
    i.status AS "studentStatus", i.branch_id AS "branchId", b.name AS "branchName",
    i.class_id AS "classId", c.name AS "className", stage.name AS "educationStageName",
    c.status AS "classStatus", app.normalize_arabic(i.name) AS "nameKey",
    CASE WHEN card.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', card.id, 'issuedAt', card.issued_at) END AS card
  FROM attendance_student_identities i
  LEFT JOIN classes c ON c.id = i.class_id AND c.organization_id = i.organization_id
  LEFT JOIN branches b ON b.id = i.branch_id AND b.organization_id = i.organization_id
  LEFT JOIN education_stages stage ON stage.id = c.education_stage_id
    AND stage.organization_id = i.organization_id
  LEFT JOIN student_attendance_cards card ON card.student_id = i.id
    AND card.organization_id = i.organization_id AND card.revoked_at IS NULL
  WHERE i.deleted_at IS NULL AND app.attendance_scope(i.branch_id, i.class_id)
    AND ($1::uuid IS NULL OR i.branch_id = $1)
    AND ($2::uuid IS NULL OR i.class_id = $2)
    AND ($3::text IS NULL OR strpos(app.normalize_arabic(i.name), $3) > 0)
    AND ($4::text IS NULL OR (app.normalize_arabic(i.name), i.id) > ($4::text, $5::uuid))
  ORDER BY app.normalize_arabic(i.name), i.id LIMIT $6`
const CARD_METADATA = `SELECT i.id AS "studentId", i.name AS "studentName",
    i.branch_id AS "branchId", b.name AS "branchName", i.class_id AS "classId",
    c.name AS "className", stage.name AS "educationStageName",
    (s.deleted_at IS NULL AND f.id IS NOT NULL) AS "photoAvailable"
  FROM attendance_student_identities i
  LEFT JOIN classes c ON c.id = i.class_id AND c.organization_id = i.organization_id
  LEFT JOIN branches b ON b.id = i.branch_id AND b.organization_id = i.organization_id
  LEFT JOIN education_stages stage ON stage.id = c.education_stage_id
    AND stage.organization_id = i.organization_id
  LEFT JOIN students s ON s.id = i.id AND s.organization_id = i.organization_id
  LEFT JOIN files f ON f.id = s.photo_file_id AND f.organization_id = i.organization_id
    AND f.branch_id = i.branch_id AND f.purpose = 'student_photo'
    AND f.scan_status = 'clean' AND f.deleted_at IS NULL
    AND f.mime IN ('image/jpeg', 'image/png', 'image/webp')
  WHERE i.id = $1 AND app.attendance_scope(i.branch_id, i.class_id)`
const CARD_PHOTO = `SELECT f.storage_key AS "storageKey", f.mime
  FROM attendance_student_identities i
  JOIN students s ON s.id = i.id AND s.organization_id = i.organization_id
  JOIN files f ON f.id = s.photo_file_id AND f.organization_id = i.organization_id
    AND f.branch_id = i.branch_id
  WHERE i.id = $1 AND i.deleted_at IS NULL AND s.deleted_at IS NULL
    AND app.attendance_scope(i.branch_id, i.class_id)
    AND f.purpose = 'student_photo' AND f.scan_status = 'clean' AND f.deleted_at IS NULL
    AND f.mime IN ('image/jpeg', 'image/png', 'image/webp')`
const CHECK_IN = `INSERT INTO student_attendance
  (organization_id, branch_id, class_id, student_id, date, status, check_in)
  VALUES ($1, $2, $3, $4, $5::date, 'present', now())
  ON CONFLICT (organization_id, student_id, date) DO UPDATE SET
    status = CASE WHEN student_attendance.status IN ('present', 'late')
                  THEN student_attendance.status ELSE 'present' END,
    check_in = coalesce(student_attendance.check_in, EXCLUDED.check_in)
  RETURNING ${ATTENDANCE_COLUMNS}`
const scanScopeError = (message: string, path: string) =>
  new AppError(422, ERROR_CODES.VALIDATION_FAILED, message, [{ path, message }])

/** Same lock for issuance, revocation and check-in: a revoked card cannot win a scan race. */
export async function lockAttendanceStudent(tx: TenantTx, studentId: string) {
  await tx.query(
    `SELECT pg_advisory_xact_lock(hashtextextended('attendance-card:' || $1::uuid::text, 0))`,
    [studentId],
  )
}

export async function lockAttendanceClass(tx: TenantTx, classId: string) {
  await tx.query(
    `SELECT pg_advisory_xact_lock(hashtextextended('attendance-class:' || $1::uuid::text, 0))`,
    [classId],
  )
}

async function loadStudent(
  tx: TenantTx,
  studentId: string,
  synchronizeClass = false,
): Promise<Student> {
  const load = async () =>
    oneOrNotFound(
      (await tx.query<Student>(ELIGIBLE_STUDENT, [studentId])).rows,
      'Active child in your attendance scope',
    )
  const child = await load()
  if (!synchronizeClass) return child
  // Mutations already hold the student key. Class status changes use this
  // second key; re-read after waiting so an archived class cannot win a scan.
  await lockAttendanceClass(tx, child.classId)
  return load()
}

async function loadRevocableStudent(
  tx: TenantTx,
  studentId: string,
): Promise<{ branchId: string }> {
  return oneOrNotFound(
    (
      await tx.query<{ branchId: string }>(
        `SELECT branch_id AS "branchId" FROM attendance_student_identities
         WHERE id = $1 AND app.attendance_scope(branch_id, class_id)`,
        [studentId],
      )
    ).rows,
    'Child in your attendance scope',
  )
}

/** Attendance cards expose only scoped attendance identity, never a child profile. */
export function attendanceCardsRouter({
  db,
  services,
}: Pick<ModuleDeps, 'db' | 'services'>): Router {
  const router = Router()
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store')
    next()
  })
  const manage = requireRole('super_admin', 'branch_manager')
  const read = requireAccess('attendance', 'read')
  const write = requireAccess('attendance', 'write')
  const scanAccess: RequestHandler = (_req, res, next) => {
    const auth = getAuth(res)
    const allowed =
      auth.user.role === 'custom_staff'
        ? canOperation(auth.user.role, auth.permissions, 'attendance.scan')
        : can(auth, 'attendance', 'write')
    next(allowed ? undefined : forbiddenError())
  }

  router.get('/cards', manage, read, validate(directory), async (_req, res) => {
    const { query } = inputOf(res, directory)
    const { context } = getAuth(res)
    const cursor = decodeCursor(query.cursor, directoryCursor)
    const rows = await withTenant(
      db,
      context,
      async (tx) =>
        (
          await tx.query<DirectoryStudent>(CARD_DIRECTORY, [
            orNull(query.branchId),
            orNull(query.classId),
            query.q ? normalizeArabic(query.q) : null,
            cursor?.name ?? null,
            cursor?.id ?? null,
            query.limit + 1,
          ])
        ).rows,
    )
    const { items, more } = pageOf(rows, query.limit)
    const last = items[items.length - 1]
    res.json({
      items: items.map((item) => ({
        studentId: item.studentId,
        studentName: item.studentName,
        studentStatus: item.studentStatus,
        branchId: item.branchId,
        branchName: item.branchName,
        classId: item.classId,
        className: item.className,
        classStatus: item.classStatus,
        educationStageName: item.educationStageName,
        card: item.card,
      })),
      nextCursor: more && last ? encodeCursor({ name: last.nameKey, id: last.studentId }) : null,
    })
  })

  router.get('/cards/students/:studentId', manage, read, validate(student), async (_req, res) => {
    const { params } = inputOf(res, student)
    const { context } = getAuth(res)
    const result = await withTenant(db, context, async (tx) => {
      const identity = oneOrNotFound(
        (await tx.query<Omit<AttendanceCardMetadata, 'card'>>(CARD_METADATA, [params.studentId]))
          .rows,
        'Child in your attendance scope',
      )
      const card = (await tx.query<Card>(CARD, [params.studentId])).rows[0] ?? null
      return { ...identity, card }
    })
    res.json(result)
  })

  // Keep the image authenticated instead of creating a bearer URL that outlives a scope change.
  router.get(
    '/cards/students/:studentId/photo',
    manage,
    read,
    validate(student),
    async (_req, res) => {
      const { params } = inputOf(res, student)
      const { context } = getAuth(res)
      const photo = await withTenant(db, context, async (tx) =>
        oneOrNotFound(
          (
            await tx.query<{ storageKey: string; mime: 'image/jpeg' | 'image/png' | 'image/webp' }>(
              CARD_PHOTO,
              [params.studentId],
            )
          ).rows,
          'Available student photo in your attendance scope',
        ),
      )
      let body: Buffer
      try {
        body = await services.storage.get(objectLocation(context.orgId, photo.storageKey))
      } catch {
        throw notFoundError('Available student photo in your attendance scope')
      }
      res.setHeader('Content-Type', photo.mime)
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
      res.end(body)
    },
  )

  router.post('/cards/students/:studentId', manage, write, validate(issue), async (req, res) => {
    const { params, body } = inputOf(res, issue)
    const auth = getAuth(res)
    const result = await withTenant(db, auth.context, async (tx) => {
      await lockAttendanceStudent(tx, params.studentId)
      const child = await loadStudent(tx, params.studentId, true)
      const previous = (await tx.query<Card>(CARD, [params.studentId])).rows[0]
      if ((previous?.id ?? null) !== body.expectedCardId)
        throw conflictError('This attendance card changed; reload before issuing a replacement')
      if (previous)
        await tx.query('UPDATE student_attendance_cards SET revoked_at = now() WHERE id = $1', [
          previous.id,
        ])
      const token = `fk-attendance:v1:${randomBytes(32).toString('base64url')}`
      const card = oneOrNotFound(
        (
          await tx.query<Card>(
            `INSERT INTO student_attendance_cards (organization_id, student_id, token_hash)
              VALUES ($1, $2, $3) RETURNING id, issued_at AS "issuedAt"`,
            [
              auth.context.orgId,
              params.studentId,
              createHash('sha256').update(token).digest('hex'),
            ],
          )
        ).rows,
      )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'attendance.card_issue',
          entity: 'student',
          entityId: params.studentId,
          branchId: child.branchId,
          after: { cardId: card.id, replacedCardId: previous?.id ?? null },
        },
        requestMeta(req),
      )
      // Plaintext is returned only after the transaction commits; it is never retained in the database.
      return { studentId: params.studentId, card, token }
    })
    res.status(201).json(result)
  })

  router.post('/cards/:cardId/revoke', manage, write, validate(revoke), async (req, res) => {
    const { params } = inputOf(res, revoke)
    const auth = getAuth(res)
    await withTenant(db, auth.context, async (tx) => {
      const first = oneOrNotFound(
        (
          await tx.query<{ studentId: string }>(
            'SELECT student_id AS "studentId" FROM student_attendance_cards WHERE id = $1',
            [params.cardId],
          )
        ).rows,
        'Attendance card',
      )
      await lockAttendanceStudent(tx, first.studentId)
      // A lost credential must remain revocable after withdrawal, unassignment
      // or class archiving; only issuance and scans need active eligibility.
      const child = await loadRevocableStudent(tx, first.studentId)
      const revoked = await tx.query(
        'UPDATE student_attendance_cards SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL RETURNING id',
        [params.cardId],
      )
      if (revoked.rowCount)
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'attendance.card_revoke',
            entity: 'student',
            entityId: first.studentId,
            branchId: child.branchId,
            after: { cardId: params.cardId },
          },
          requestMeta(req),
        )
    })
    res.status(204).end()
  })

  router.post('/scan', scanAccess, validate(scan), async (req, res) => {
    const { body } = inputOf(res, scan)
    const auth = getAuth(res)
    const result = await withTenant(db, auth.context, async (tx) => {
      const tokenHash = createHash('sha256').update(body.token).digest('hex')
      const lookup = `SELECT student_id AS "studentId" FROM student_attendance_cards
        WHERE token_hash = $1 AND revoked_at IS NULL`
      const first = (await tx.query<{ studentId: string }>(lookup, [tokenHash])).rows[0]
      if (!first) throw notFoundError('Active attendance card in your scope')
      await lockAttendanceStudent(tx, first.studentId)
      if (!(await tx.query(lookup, [tokenHash])).rowCount)
        throw notFoundError('Active attendance card in your scope')
      const child = await loadStudent(tx, first.studentId, true)
      if (body.classId && child.classId !== body.classId)
        throw scanScopeError('This child is not a member of the selected class', 'classId')
      if (body.branchId && child.branchId !== body.branchId)
        throw scanScopeError('This child is not a member of the selected branch', 'branchId')
      const { date, timezone } = (await tx.query<{ date: string; timezone: string }>(SELECT_DAY))
        .rows[0]!
      const existing = (
        await tx.query<ExistingAttendance>(SELECT_EXISTING, [child.studentId, date])
      ).rows[0]
      if (existing && (existing.classId !== child.classId || existing.branchId !== child.branchId))
        throw conflictError(
          'This child already has attendance in another class today; a manager must review the register',
        )
      const alreadyRecorded = existing && existing.status !== 'absent' && existing.checkIn !== null
      const attendance = alreadyRecorded
        ? existing
        : oneOrNotFound(
            (
              await tx.query<Attendance>(CHECK_IN, [
                auth.context.orgId,
                child.branchId,
                child.classId,
                child.studentId,
                date,
              ])
            ).rows,
          )
      if (!alreadyRecorded)
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'attendance.scan',
            entity: 'student',
            entityId: child.studentId,
            branchId: child.branchId,
            before: existing ? { status: existing.status, checkIn: existing.checkIn } : null,
            after: {
              date,
              classId: child.classId,
              source: body.source,
              status: attendance.status,
              checkIn: attendance.checkIn,
            },
          },
          requestMeta(req),
        )
      return {
        outcome: alreadyRecorded ? ('already_recorded' as const) : ('recorded' as const),
        date,
        timezone,
        ...child,
        attendance: {
          id: attendance.id,
          status: attendance.status,
          checkIn: attendance.checkIn,
          checkOut: attendance.checkOut,
        },
      }
    })
    res.json(result)
  })

  return router
}
