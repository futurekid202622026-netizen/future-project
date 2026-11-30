import { withTenant, type TenantTx } from '@fk/db'
import {
  studentGuardianParamsSchema,
  updateGuardianNurseryRightsSchema,
  type GuardianNurseryRights,
  type GuardianNurseryRightsDetail,
  type GuardianNurseryRightsVersion,
} from '@fk/shared'
import { Router } from 'express'
import { auditInTx, requestMeta } from '../auth/audit'
import { getAuth, requireAccess, requireRole } from '../auth/middleware'
import { conflictError, inputOf, oneOrNotFound, SQL_TODAY } from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'

const read = { params: studentGuardianParamsSchema }
const write = { ...read, body: updateGuardianNurseryRightsSchema }
const LINK = `SELECT (sg.active AND sg.started_at <= now() AND sg.ended_at IS NULL
  AND g.deleted_at IS NULL AND s.status <> 'withdrawn') AS "linkActive",
  sg.can_pickup AS "legacyCanPickup", s.branch_id AS "branchId"
  FROM student_guardians sg JOIN students s ON s.id = sg.student_id JOIN guardians g ON g.id = sg.guardian_id
 WHERE sg.student_id = $1 AND sg.guardian_id = $2 AND s.deleted_at IS NULL`
const LOCKED_LINK = `${LINK} FOR UPDATE OF sg`
const CALENDAR = `SELECT ${SQL_TODAY} AS today`
const VERSIONS = `SELECT v.revision::text, valid_from AS "validFrom", valid_until AS "validUntil",
 education, attendance, meetings, pickup, finance, health, submit_work AS "submitWork",
 reason, created_at AS "createdAt", created_by AS "createdBy"
 FROM guardian_nursery_rights_versions v WHERE student_id = $1 AND guardian_id = $2
 ORDER BY v.revision DESC LIMIT 20`

type VersionRow = Omit<GuardianNurseryRightsVersion, 'rights' | 'createdAt'> &
  GuardianNurseryRights & { createdAt: Date }
type Link = { linkActive: boolean; legacyCanPickup: boolean; branchId: string }

const disabled: GuardianNurseryRights = {
  education: false,
  attendance: false,
  meetings: false,
  pickup: false,
  finance: false,
  health: false,
  submitWork: false,
}

async function detail(
  tx: TenantTx,
  studentId: string,
  guardianId: string,
  link: Link,
): Promise<GuardianNurseryRightsDetail> {
  const today = oneOrNotFound((await tx.query<{ today: string }>(CALENDAR)).rows).today
  const history = (await tx.query<VersionRow>(VERSIONS, [studentId, guardianId])).rows.map(
    ({
      education,
      attendance,
      meetings,
      pickup,
      finance,
      health,
      submitWork,
      createdAt,
      ...version
    }) => ({
      ...version,
      createdAt: createdAt.toISOString(),
      rights: { education, attendance, meetings, pickup, finance, health, submitWork },
    }),
  )
  const current = history[0] ?? null
  const inWindow =
    !current ||
    (current.validFrom <= today && (current.validUntil === null || current.validUntil >= today))
  const rights = current?.rights ?? {
    ...disabled,
    education: true,
    attendance: true,
    meetings: true,
    pickup: true,
  }
  return {
    studentId,
    guardianId,
    revision: current?.revision ?? '0',
    mode: current ? 'explicit' : 'legacy',
    today,
    linkActive: link.linkActive,
    legacyCanPickup: link.legacyCanPickup,
    effectiveRights:
      link.linkActive && inWindow
        ? { ...rights, pickup: rights.pickup && link.legacyCanPickup }
        : { ...disabled },
    current,
    history,
  }
}

/** Nursery rights are explicit administrative snapshots; no portal account is created here. */
export function guardianNurseryRightsRouter({ db }: ModuleDeps): Router {
  const router = Router()
  const path = '/:id/guardians/:guardianId/nursery-rights'
  router.use(path, requireRole('super_admin'), (_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store')
    next()
  })

  router.get(path, requireAccess('students', 'read'), validate(read), async (_req, res) => {
    const { params } = inputOf(res, read)
    const auth = getAuth(res)
    const result = await withTenant(
      db,
      auth.context,
      async (tx) => {
        const link = oneOrNotFound(
          (await tx.query<Link>(LINK, [params.id, params.guardianId])).rows,
          'Guardian link',
        )
        return detail(tx, params.id, params.guardianId, link)
      },
      { readOnly: true },
    )
    res.json(result)
  })

  router.put(path, requireAccess('students', 'write'), validate(write), async (req, res) => {
    const { params, body } = inputOf(res, write)
    const auth = getAuth(res)
    const result = await withTenant(db, auth.context, async (tx) => {
      // The shared link lock serializes snapshots with link revocation and pickup restrictions.
      const link = oneOrNotFound(
        (await tx.query<Link>(LOCKED_LINK, [params.id, params.guardianId])).rows,
        'Guardian link',
      )
      if (!link.linkActive)
        throw conflictError('The guardian link has ended; reload the student file')
      const before = await detail(tx, params.id, params.guardianId, link)
      if (body.expectedRevision !== before.revision)
        throw conflictError('Family rights changed; reload the current version before saving')
      if (before.revision === '9223372036854775807')
        throw conflictError('Family rights revision limit reached')
      const revision = (BigInt(before.revision) + 1n).toString()
      const rights = body.rights
      await tx.query(
        `INSERT INTO guardian_nursery_rights_versions
          (organization_id, student_id, guardian_id, revision, valid_from, valid_until,
           education, attendance, meetings, pickup, finance, health, submit_work, reason, created_by)
         VALUES ($1,$2,$3,$4::bigint,$5::date,$6::date,$7,$8,$9,$10,false,false,$11,$12,$13)`,
        [
          auth.context.orgId,
          params.id,
          params.guardianId,
          revision,
          body.validFrom,
          body.validUntil,
          rights.education,
          rights.attendance,
          rights.meetings,
          rights.pickup,
          rights.submitWork,
          body.reason,
          auth.user.id,
        ],
      )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'student.guardian_nursery_rights',
          entity: 'student',
          entityId: params.id,
          branchId: link.branchId,
          before: { guardianId: params.guardianId, revision: before.revision },
          after: {
            guardianId: params.guardianId,
            revision,
            validFrom: body.validFrom,
            validUntil: body.validUntil,
            rights,
          },
        },
        requestMeta(req),
      )
      return detail(tx, params.id, params.guardianId, link)
    })
    res.json(result)
  })
  return router
}
