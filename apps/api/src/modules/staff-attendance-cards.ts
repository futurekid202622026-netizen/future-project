import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { withTenant, type TenantTx } from '@fk/db'
import { objectLocation } from '@fk/files'
import {
  canOperation,
  cursorPageQuerySchema,
  dateSchema,
  normalizeArabic,
  searchSchema,
  staffAttendanceCardIssueSchema,
  staffAttendanceCloseSessionSchema,
  staffAttendancePhotoSchema,
  staffAttendanceScanSchema,
  uuidSchema,
  type AttendanceCard,
  type StaffAttendanceCardMetadata,
  type StaffAttendanceMovement,
  type StaffAttendanceOpenSession,
} from '@fk/shared'
import { Router, type RequestHandler } from 'express'
import { z } from 'zod'
import { auditInTx, requestMeta } from '../auth/audit'
import { getAuth, requireRole } from '../auth/middleware'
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
  pageOf,
} from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'

const userParams = z.object({ userId: uuidSchema }).strict()
const branchQuery = z.object({ branchId: uuidSchema }).strict()
const directoryQuery = cursorPageQuerySchema
  .extend({ branchId: uuidSchema, q: searchSchema.optional() })
  .strict()
const directoryCursor = z.object({ name: z.string().max(200), id: uuidSchema }).strict()
const movementQuery = cursorPageQuerySchema
  .extend({ branchId: uuidSchema, date: dateSchema.optional(), userId: uuidSchema.optional() })
  .strict()
const movementCursor = z.object({ at: z.string().datetime(), id: uuidSchema }).strict()
const openQuery = cursorPageQuerySchema.extend({ branchId: uuidSchema }).strict()
const metadata = { params: userParams, query: branchQuery }
const issue = { params: userParams, body: staffAttendanceCardIssueSchema }
const photo = { params: userParams, body: staffAttendancePhotoSchema }
const revoke = {
  params: userParams,
  query: branchQuery.extend({ expectedCardId: uuidSchema }).strict(),
}
const directory = { query: directoryQuery }
const movements = { query: movementQuery }
const scan = { body: staffAttendanceScanSchema }
const openSessions = { query: openQuery }
const close = { params: userParams, body: staffAttendanceCloseSessionSchema }

type Identity = {
  userId: string
  userName: string
  branchId: string
  branchStatus: 'active' | 'inactive'
  userStatus: 'active' | 'inactive'
}
type Session = {
  id: string
  branchId: string
  workDate: string
  checkIn: string
  checkOut: string | null
}
type StoredMovement = { id: string; workDate: string; recordedAt: string }
type DirectoryUser = StaffAttendanceCardMetadata & { nameKey: string }
type MovementPageRow = StaffAttendanceMovement & { cursorTime: string }
type OpenSessionPageRow = StaffAttendanceOpenSession & { cursorTime: string }

const CARD = `SELECT id, issued_at AS "issuedAt" FROM staff_attendance_cards
  WHERE user_id = $1 AND revoked_at IS NULL`
const IDENTITY = `SELECT i.id AS "userId", i.name AS "userName", i.status AS "userStatus",
    membership.branch_id AS "branchId", b.status AS "branchStatus"
  FROM attendance_staff_identities i
  JOIN attendance_staff_branches membership ON membership.user_id = i.id
    AND membership.organization_id = i.organization_id
  JOIN branches b ON b.id = membership.branch_id AND b.organization_id = i.organization_id
  WHERE i.id = $1 AND membership.branch_id = $2
    AND i.deleted_at IS NULL AND i.role <> 'parent'
    AND b.deleted_at IS NULL AND app.staff_attendance_scope(membership.branch_id)`
const CARD_METADATA_COLUMNS = `i.id AS "userId", i.name AS "userName", i.role,
    i.status AS "userStatus", membership.branch_id AS "branchId", b.name AS "branchName",
    (f.id IS NOT NULL) AS "photoAvailable",
    CASE WHEN card.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', card.id, 'issuedAt', card.issued_at) END AS card`
const CARD_METADATA_FROM = `FROM attendance_staff_identities i
  JOIN attendance_staff_branches membership ON membership.user_id = i.id
    AND membership.organization_id = i.organization_id
  JOIN branches b ON b.id = membership.branch_id AND b.organization_id = i.organization_id
  LEFT JOIN staff_badge_profiles profile ON profile.user_id = i.id
    AND profile.organization_id = i.organization_id
  LEFT JOIN files f ON f.id = profile.photo_file_id AND f.organization_id = i.organization_id
    AND f.branch_id = membership.branch_id AND f.purpose = 'staff_photo'
    AND f.scan_status = 'clean' AND f.deleted_at IS NULL
    AND f.mime IN ('image/jpeg', 'image/png', 'image/webp')
  LEFT JOIN staff_attendance_cards card ON card.user_id = i.id
    AND card.organization_id = i.organization_id AND card.revoked_at IS NULL`
const CARD_METADATA_WHERE = `i.deleted_at IS NULL AND i.role <> 'parent'
    AND b.deleted_at IS NULL AND app.staff_attendance_scope(membership.branch_id)`
const CARD_METADATA = `SELECT ${CARD_METADATA_COLUMNS} ${CARD_METADATA_FROM}
  WHERE ${CARD_METADATA_WHERE} AND i.id = $1 AND membership.branch_id = $2`
const CARD_DIRECTORY = `SELECT ${CARD_METADATA_COLUMNS}, app.normalize_arabic(i.name) AS "nameKey"
  ${CARD_METADATA_FROM}
  WHERE ${CARD_METADATA_WHERE} AND membership.branch_id = $1
    AND ($2::text IS NULL OR strpos(app.normalize_arabic(i.name), $2) > 0)
    AND ($3::text IS NULL OR (app.normalize_arabic(i.name), i.id) > ($3::text, $4::uuid))
  ORDER BY app.normalize_arabic(i.name), i.id LIMIT $5`
const CARD_PHOTO = `SELECT f.storage_key AS "storageKey", f.mime
  FROM attendance_staff_identities i
  JOIN attendance_staff_branches membership ON membership.user_id = i.id
    AND membership.organization_id = i.organization_id
  JOIN branches b ON b.id = membership.branch_id AND b.organization_id = i.organization_id
  JOIN staff_badge_profiles profile ON profile.user_id = i.id
    AND profile.organization_id = i.organization_id
  JOIN files f ON f.id = profile.photo_file_id AND f.organization_id = i.organization_id
    AND f.branch_id = membership.branch_id
  WHERE i.id = $1 AND membership.branch_id = $2 AND i.deleted_at IS NULL AND b.deleted_at IS NULL
    AND app.staff_attendance_scope(membership.branch_id)
    AND f.purpose = 'staff_photo' AND f.scan_status = 'clean' AND f.deleted_at IS NULL
    AND f.mime IN ('image/jpeg', 'image/png', 'image/webp')`
const SESSION_COLUMNS = `arrival.id, arrival.branch_id AS "branchId",
    arrival.work_date AS "workDate", arrival.recorded_at AS "checkIn",
    departure.recorded_at AS "checkOut"`
const SESSIONS = `FROM staff_attendance_movements arrival
  LEFT JOIN staff_attendance_movements departure ON departure.session_id = arrival.id
    AND departure.organization_id = arrival.organization_id AND departure.direction = 'check_out'
  WHERE arrival.user_id = $1 AND arrival.direction = 'check_in'`
const SELECT_OPEN_SESSION = `SELECT session_id AS id, branch_id AS "branchId",
    work_date AS "workDate", check_in AS "checkIn", NULL::timestamptz AS "checkOut"
  FROM staff_attendance_open_sessions WHERE user_id = $1`
const SELECT_DAY_SESSION = `SELECT ${SESSION_COLUMNS} ${SESSIONS}
  AND arrival.work_date = $2::date LIMIT 1`
const SELECT_LATEST_SESSION = `SELECT ${SESSION_COLUMNS} ${SESSIONS}
  ORDER BY arrival.recorded_at DESC, arrival.id DESC LIMIT 1`
const INSERT_MOVEMENT = `INSERT INTO staff_attendance_movements
  (id, organization_id, branch_id, user_id, work_date, direction, recorded_at,
    source, card_id, session_id, actor_id)
  VALUES ($1, $2, $3, $4, $5::date, $6, $7::timestamptz, $8, $9, $10, $11)
  RETURNING id, work_date AS "workDate", recorded_at AS "recordedAt"`
const SELECT_CLOCK = `SELECT ${ORG_TZ} AS timezone, clock_timestamp() AS "recordedAt",
  (clock_timestamp() AT TIME ZONE ${ORG_TZ})::date AS date`
const SELECT_CALENDAR = `SELECT (clock_timestamp() AT TIME ZONE ${ORG_TZ})::date AS date,
  ${ORG_TZ} AS timezone`
const SELECT_TIMEZONE = `SELECT ${ORG_TZ} AS timezone`
const INSERT_REVIEW_MOVEMENT = `INSERT INTO staff_attendance_movements
  (id, organization_id, branch_id, user_id, work_date, direction, source,
    card_id, session_id, actor_id, review_reason)
  VALUES ($1, $2, $3, $4, $5::date, 'check_out', 'review', $6, $7, $8, $9)
  RETURNING id, work_date AS "workDate", recorded_at AS "recordedAt"`
const SELECT_REVIEW_SESSION = `SELECT ${SESSION_COLUMNS}, arrival.card_id AS "cardId",
    identity.name AS "userName"
  FROM staff_attendance_movements arrival
  JOIN attendance_staff_identities identity ON identity.id = arrival.user_id
    AND identity.organization_id = arrival.organization_id
  LEFT JOIN staff_attendance_movements departure ON departure.session_id = arrival.id
    AND departure.organization_id = arrival.organization_id AND departure.direction = 'check_out'
  WHERE arrival.user_id = $1 AND arrival.id = $2 AND arrival.branch_id = $3
    AND arrival.direction = 'check_in' AND app.staff_attendance_manager_scope(arrival.branch_id)`

/** Card rotation, scans and staff assignment changes share this employee lock. */
export async function lockAttendanceStaff(tx: TenantTx, userId: string): Promise<void> {
  await tx.query(
    `SELECT pg_advisory_xact_lock(hashtextextended('staff-attendance:' || $1::uuid::text, 0))`,
    [userId],
  )
}

async function lockAttendanceStaffBranch(tx: TenantTx, branchId: string): Promise<void> {
  await tx.query(
    `SELECT pg_advisory_xact_lock(hashtextextended('staff-attendance-branch:' || $1::uuid::text, 0))`,
    [branchId],
  )
}

async function loadIdentity(tx: TenantTx, userId: string, branchId: string, active = false) {
  const identity = oneOrNotFound(
    (await tx.query<Identity>(IDENTITY, [userId, branchId])).rows,
    'Staff member in your branch attendance scope',
  )
  if (active && (identity.userStatus !== 'active' || identity.branchStatus !== 'active'))
    throw notFoundError('Active staff member in your branch attendance scope')
  return identity
}

/** Staff scans collect immutable movements; payroll's manual register is untouched. */
export function staffAttendanceCardsRouter({
  db,
  services,
}: Pick<ModuleDeps, 'db' | 'services'>): Router {
  const router = Router()
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store')
    next()
  })
  const manage = requireRole('super_admin', 'branch_manager')
  const read: RequestHandler = (_req, res, next) => {
    const auth = getAuth(res)
    next(
      canOperation(auth.user.role, auth.permissions, 'attendance.read')
        ? undefined
        : forbiddenError(),
    )
  }
  const write: RequestHandler = (_req, res, next) => {
    const auth = getAuth(res)
    next(
      canOperation(auth.user.role, auth.permissions, 'attendance.read') &&
        canOperation(auth.user.role, auth.permissions, 'attendance.write')
        ? undefined
        : forbiddenError(),
    )
  }
  const scanAccess: RequestHandler = (_req, res, next) => {
    const auth = getAuth(res)
    const allowed =
      auth.user.role === 'custom_staff'
        ? auth.context.scopeMode === 'branches' &&
          canOperation(auth.user.role, auth.permissions, 'attendance.staff.scan')
        : (auth.user.role === 'super_admin' || auth.user.role === 'branch_manager') &&
          canOperation(auth.user.role, auth.permissions, 'attendance.read') &&
          canOperation(auth.user.role, auth.permissions, 'attendance.write')
    next(allowed ? undefined : forbiddenError())
  }
  const historyAccess: RequestHandler = (_req, res, next) => {
    const auth = getAuth(res)
    if (auth.user.role === 'super_admin' || auth.user.role === 'branch_manager') {
      next(
        canOperation(auth.user.role, auth.permissions, 'attendance.read')
          ? undefined
          : forbiddenError(),
      )
      return
    }
    scanAccess(_req, res, next)
  }

  router.get('/staff/cards', manage, read, validate(directory), async (_req, res) => {
    const { query } = inputOf(res, directory)
    const { context } = getAuth(res)
    const cursor = decodeCursor(query.cursor, directoryCursor)
    const rows = await withTenant(
      db,
      context,
      async (tx) =>
        (
          await tx.query<DirectoryUser>(CARD_DIRECTORY, [
            query.branchId,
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
      items: items.map(({ nameKey: _nameKey, ...item }) => item),
      nextCursor: more && last ? encodeCursor({ name: last.nameKey, id: last.userId }) : null,
    })
  })

  router.get('/staff/cards/users/:userId', manage, read, validate(metadata), async (_req, res) => {
    const { params, query } = inputOf(res, metadata)
    const { context } = getAuth(res)
    const result = await withTenant(db, context, async (tx) =>
      oneOrNotFound(
        (
          await tx.query<StaffAttendanceCardMetadata>(CARD_METADATA, [
            params.userId,
            query.branchId,
          ])
        ).rows,
        'Staff member in your branch attendance scope',
      ),
    )
    res.json(result)
  })

  router.get(
    '/staff/cards/users/:userId/photo',
    manage,
    read,
    validate(metadata),
    async (_req, res) => {
      const { params, query } = inputOf(res, metadata)
      const { context } = getAuth(res)
      const image = await withTenant(db, context, async (tx) =>
        oneOrNotFound(
          (
            await tx.query<{ storageKey: string; mime: 'image/jpeg' | 'image/png' | 'image/webp' }>(
              CARD_PHOTO,
              [params.userId, query.branchId],
            )
          ).rows,
          'Available staff photo in your branch attendance scope',
        ),
      )
      let body: Buffer
      try {
        body = await services.storage.get(objectLocation(context.orgId, image.storageKey))
      } catch {
        throw notFoundError('Available staff photo in your branch attendance scope')
      }
      res.setHeader('Content-Type', image.mime)
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
      res.end(body)
    },
  )

  router.put(
    '/staff/cards/users/:userId/photo',
    manage,
    write,
    validate(photo),
    async (req, res) => {
      const { params, body } = inputOf(res, photo)
      const auth = getAuth(res)
      await withTenant(db, auth.context, async (tx) => {
        await lockAttendanceStaff(tx, params.userId)
        await loadIdentity(tx, params.userId, body.branchId)
        if (body.photoFileId)
          oneOrNotFound(
            (
              await tx.query(
                `SELECT id FROM files WHERE id = $1 AND branch_id = $2
                AND purpose = 'staff_photo' AND deleted_at IS NULL
                AND scan_status IN ('pending', 'clean')
                AND mime IN ('image/jpeg', 'image/png', 'image/webp')`,
                [body.photoFileId, body.branchId],
              )
            ).rows,
            'Staff photo uploaded to this branch',
          )
        const previous = (
          await tx.query<{ photoFileId: string | null }>(
            'SELECT photo_file_id AS "photoFileId" FROM staff_badge_profiles WHERE user_id = $1',
            [params.userId],
          )
        ).rows[0]
        await tx.query(
          `INSERT INTO staff_badge_profiles (organization_id, user_id, photo_file_id)
          VALUES ($1, $2, $3) ON CONFLICT (user_id) DO UPDATE SET photo_file_id = EXCLUDED.photo_file_id`,
          [auth.context.orgId, params.userId, body.photoFileId],
        )
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'attendance.staff_photo',
            entity: 'user',
            entityId: params.userId,
            branchId: body.branchId,
            before: { photoFileId: previous?.photoFileId ?? null },
            after: { photoFileId: body.photoFileId },
          },
          requestMeta(req),
        )
      })
      res.status(204).end()
    },
  )

  router.post('/staff/cards/users/:userId', manage, write, validate(issue), async (req, res) => {
    const { params, body } = inputOf(res, issue)
    const auth = getAuth(res)
    const result = await withTenant(db, auth.context, async (tx) => {
      await lockAttendanceStaff(tx, params.userId)
      await lockAttendanceStaffBranch(tx, body.branchId)
      await loadIdentity(tx, params.userId, body.branchId, true)
      const previous = (await tx.query<AttendanceCard>(CARD, [params.userId])).rows[0]
      if ((previous?.id ?? null) !== body.expectedCardId)
        throw conflictError('This staff card changed; reload before issuing a replacement')
      if (previous)
        await tx.query('UPDATE staff_attendance_cards SET revoked_at = now() WHERE id = $1', [
          previous.id,
        ])
      const token = `fk-staff-attendance:v1:${randomBytes(32).toString('base64url')}`
      const card = oneOrNotFound(
        (
          await tx.query<AttendanceCard>(
            `INSERT INTO staff_attendance_cards (organization_id, user_id, token_hash)
            VALUES ($1, $2, $3) RETURNING id, issued_at AS "issuedAt"`,
            [auth.context.orgId, params.userId, createHash('sha256').update(token).digest('hex')],
          )
        ).rows,
      )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'attendance.staff_card_issue',
          entity: 'user',
          entityId: params.userId,
          branchId: body.branchId,
          after: { cardId: card.id, replacedCardId: previous?.id ?? null },
        },
        requestMeta(req),
      )
      return { userId: params.userId, card, token }
    })
    res.status(201).json(result)
  })

  router.delete('/staff/cards/users/:userId', manage, write, validate(revoke), async (req, res) => {
    const { params, query } = inputOf(res, revoke)
    const auth = getAuth(res)
    await withTenant(db, auth.context, async (tx) => {
      await lockAttendanceStaff(tx, params.userId)
      await loadIdentity(tx, params.userId, query.branchId)
      const current = (await tx.query<AttendanceCard>(CARD, [params.userId])).rows[0]
      if (current && current.id !== query.expectedCardId)
        throw conflictError('This staff card changed; reload before revoking it')
      if (!current) {
        oneOrNotFound(
          (
            await tx.query('SELECT id FROM staff_attendance_cards WHERE id = $1 AND user_id = $2', [
              query.expectedCardId,
              params.userId,
            ])
          ).rows,
          'Staff attendance card',
        )
        return
      }
      await tx.query('UPDATE staff_attendance_cards SET revoked_at = now() WHERE id = $1', [
        current.id,
      ])
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'attendance.staff_card_revoke',
          entity: 'user',
          entityId: params.userId,
          branchId: query.branchId,
          after: { cardId: current.id },
        },
        requestMeta(req),
      )
    })
    res.status(204).end()
  })

  router.post('/staff/scan', scanAccess, validate(scan), async (req, res) => {
    const { body } = inputOf(res, scan)
    const auth = getAuth(res)
    const result = await withTenant(db, auth.context, async (tx) => {
      const tokenHash = createHash('sha256').update(body.token).digest('hex')
      const lookup = `SELECT id, user_id AS "userId" FROM staff_attendance_cards
        WHERE token_hash = $1 AND revoked_at IS NULL`
      const first = oneOrNotFound(
        (await tx.query<{ id: string; userId: string }>(lookup, [tokenHash])).rows,
        'Active staff attendance card in your scope',
      )
      await lockAttendanceStaff(tx, first.userId)
      await lockAttendanceStaffBranch(tx, body.branchId)
      const current = oneOrNotFound(
        (await tx.query<{ id: string; userId: string }>(lookup, [tokenHash])).rows,
        'Active staff attendance card in your scope',
      )
      const staff = await loadIdentity(tx, current.userId, body.branchId, true)
      // Read the clock after waiting for this employee: concurrent requests must
      // not write an earlier checkout than the arrival they just waited for.
      const clock = (
        await tx.query<{ date: string; timezone: string; recordedAt: string }>(SELECT_CLOCK)
      ).rows[0]!
      const open = (await tx.query<Session>(SELECT_OPEN_SESSION, [staff.userId])).rows[0]
      let session: Session | undefined
      let recorded = false
      if (body.direction === 'check_in') {
        if (open && open.branchId !== staff.branchId)
          throw conflictError('This staff member has an open attendance session in another branch')
        if (open && open.workDate !== clock.date)
          throw conflictError(
            'Close the previous attendance session before recording another arrival',
          )
        session =
          open ?? (await tx.query<Session>(SELECT_DAY_SESSION, [staff.userId, clock.date])).rows[0]
        if (session && session.branchId !== staff.branchId)
          throw conflictError(
            'This staff member already has attendance in another branch for this day',
          )
        if (!session) {
          const id = randomUUID()
          const stored = oneOrNotFound(
            (
              await tx.query<StoredMovement>(INSERT_MOVEMENT, [
                id,
                auth.context.orgId,
                staff.branchId,
                staff.userId,
                clock.date,
                'check_in',
                clock.recordedAt,
                body.source,
                current.id,
                id,
                auth.context.userId,
              ])
            ).rows,
          )
          session = {
            id: stored.id,
            branchId: staff.branchId,
            workDate: stored.workDate,
            checkIn: stored.recordedAt,
            checkOut: null,
          }
          recorded = true
        }
      } else {
        session = open ?? (await tx.query<Session>(SELECT_LATEST_SESSION, [staff.userId])).rows[0]
        if (!session) throw conflictError('Record an arrival before recording a departure')
        if (session.branchId !== staff.branchId)
          throw conflictError('Record the departure in the same branch as the arrival')
        if (!session.checkOut) {
          const stored = oneOrNotFound(
            (
              await tx.query<StoredMovement>(INSERT_MOVEMENT, [
                randomUUID(),
                auth.context.orgId,
                staff.branchId,
                staff.userId,
                session.workDate,
                'check_out',
                clock.recordedAt,
                body.source,
                current.id,
                session.id,
                auth.context.userId,
              ])
            ).rows,
          )
          session = { ...session, checkOut: stored.recordedAt }
          recorded = true
        }
      }
      if (recorded)
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'attendance.staff_scan',
            entity: 'user',
            entityId: staff.userId,
            branchId: staff.branchId,
            before:
              body.direction === 'check_out'
                ? { workDate: session.workDate, checkIn: session.checkIn, checkOut: null }
                : null,
            after: {
              workDate: session.workDate,
              direction: body.direction,
              source: body.source,
              checkIn: session.checkIn,
              checkOut: session.checkOut,
              sessionId: session.id,
              cardId: current.id,
            },
          },
          requestMeta(req),
        )
      return {
        outcome: recorded ? 'recorded' : 'already_recorded',
        workDate: session.workDate,
        timezone: clock.timezone,
        userId: staff.userId,
        userName: staff.userName,
        branchId: staff.branchId,
        direction: body.direction,
        checkIn: session.checkIn,
        checkOut: session.checkOut,
      }
    })
    res.json(result)
  })

  router.get('/staff/movements', historyAccess, validate(movements), async (_req, res) => {
    const { query } = inputOf(res, movements)
    const { context, user } = getAuth(res)
    const cursor = decodeCursor(query.cursor, movementCursor)
    const result = await withTenant(db, context, async (tx) => {
      const calendar = (await tx.query<{ date: string; timezone: string }>(SELECT_CALENDAR))
        .rows[0]!
      const date = query.date ?? calendar.date
      const rows = (
        await tx.query<MovementPageRow>(
          `SELECT movement.id, movement.user_id AS "userId", identity.name AS "userName",
            movement.branch_id AS "branchId", movement.work_date AS "workDate",
            movement.direction, movement.recorded_at AS "recordedAt", movement.source,
            movement.session_id AS "sessionId",
            CASE WHEN $7::boolean THEN movement.review_reason ELSE NULL END AS "reviewReason",
            to_char(movement.recorded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "cursorTime"
          FROM staff_attendance_movements movement
          JOIN attendance_staff_identities identity ON identity.id = movement.user_id
            AND identity.organization_id = movement.organization_id
          WHERE movement.branch_id = $1 AND app.staff_attendance_scope(movement.branch_id)
            AND movement.work_date = $2::date AND ($3::uuid IS NULL OR movement.user_id = $3)
            AND ($4::timestamptz IS NULL OR (movement.recorded_at, movement.id) < ($4::timestamptz, $5::uuid))
          ORDER BY movement.recorded_at DESC, movement.id DESC LIMIT $6`,
          [
            query.branchId,
            date,
            orNull(query.userId),
            cursor?.at ?? null,
            cursor?.id ?? null,
            query.limit + 1,
            user.role === 'super_admin' || user.role === 'branch_manager',
          ],
        )
      ).rows
      return { rows, timezone: calendar.timezone }
    })
    const { items, more } = pageOf(result.rows, query.limit)
    const last = items[items.length - 1]
    res.json({
      items: items.map(({ cursorTime: _cursorTime, ...item }) => item),
      timezone: result.timezone,
      nextCursor: more && last ? encodeCursor({ at: last.cursorTime, id: last.id }) : null,
    })
  })

  router.get('/staff/open-sessions', manage, read, validate(openSessions), async (_req, res) => {
    const { query } = inputOf(res, openSessions)
    const { context } = getAuth(res)
    const cursor = decodeCursor(query.cursor, movementCursor)
    const result = await withTenant(db, context, async (tx) => {
      const { timezone } = (await tx.query<{ timezone: string }>(SELECT_TIMEZONE)).rows[0]!
      const rows = (
        await tx.query<OpenSessionPageRow>(
          `SELECT open.session_id AS "sessionId", open.user_id AS "userId", identity.name AS "userName",
            open.branch_id AS "branchId", open.work_date AS "workDate", open.check_in AS "checkIn",
            to_char(open.check_in AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "cursorTime"
          FROM staff_attendance_open_sessions open
          JOIN attendance_staff_identities identity ON identity.id = open.user_id
            AND identity.organization_id = open.organization_id
          WHERE open.branch_id = $1 AND app.staff_attendance_manager_scope(open.branch_id)
            AND ($2::timestamptz IS NULL OR (open.check_in, open.session_id) > ($2::timestamptz, $3::uuid))
          ORDER BY open.check_in, open.session_id LIMIT $4`,
          [query.branchId, cursor?.at ?? null, cursor?.id ?? null, query.limit + 1],
        )
      ).rows
      return { rows, timezone }
    })
    const { items, more } = pageOf(result.rows, query.limit)
    const last = items[items.length - 1]
    res.json({
      items: items.map(({ cursorTime: _cursorTime, ...item }) => item),
      timezone: result.timezone,
      nextCursor: more && last ? encodeCursor({ at: last.cursorTime, id: last.sessionId }) : null,
    })
  })

  // Closing an orphaned session records the actual manager action, with a reason.
  // It never backdates a departure or modifies the immutable arrival/payroll rows.
  router.post(
    '/staff/movements/users/:userId/close',
    manage,
    write,
    validate(close),
    async (req, res) => {
      const { params, body } = inputOf(res, close)
      const auth = getAuth(res)
      const result = await withTenant(db, auth.context, async (tx) => {
        await lockAttendanceStaff(tx, params.userId)
        const session = oneOrNotFound(
          (
            await tx.query<Session & { cardId: string; userName: string }>(SELECT_REVIEW_SESSION, [
              params.userId,
              body.expectedSessionId,
              body.branchId,
            ])
          ).rows,
          'Staff attendance session in your branch',
        )
        const open = (await tx.query<Session>(SELECT_OPEN_SESSION, [params.userId])).rows[0]
        if (open && open.id !== body.expectedSessionId)
          throw conflictError('This staff attendance session changed; reload before closing it')
        const { timezone } = (await tx.query<{ timezone: string }>(SELECT_TIMEZONE)).rows[0]!
        let checkOut = session.checkOut
        if (!checkOut) {
          if (!open)
            throw conflictError('This staff attendance session changed; reload before closing it')
          const stored = oneOrNotFound(
            (
              await tx.query<StoredMovement>(INSERT_REVIEW_MOVEMENT, [
                randomUUID(),
                auth.context.orgId,
                body.branchId,
                params.userId,
                session.workDate,
                session.cardId,
                session.id,
                auth.context.userId,
                body.reason,
              ])
            ).rows,
          )
          checkOut = stored.recordedAt
          await auditInTx(
            tx,
            auth.context,
            {
              action: 'attendance.staff_close',
              entity: 'user',
              entityId: params.userId,
              branchId: body.branchId,
              before: { workDate: session.workDate, checkIn: session.checkIn, checkOut: null },
              after: {
                workDate: session.workDate,
                checkIn: session.checkIn,
                checkOut,
                sessionId: session.id,
                source: 'review',
                reason: body.reason,
              },
            },
            requestMeta(req),
          )
        }
        return {
          outcome: session.checkOut ? 'already_recorded' : 'recorded',
          workDate: session.workDate,
          timezone,
          userId: params.userId,
          userName: session.userName,
          branchId: body.branchId,
          direction: 'check_out',
          checkIn: session.checkIn,
          checkOut,
        }
      })
      res.json(result)
    },
  )
  return router
}
