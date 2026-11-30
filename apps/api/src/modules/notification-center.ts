import { withTenant, type TenantTx } from '@fk/db'
import {
  billingNotificationContactSchema,
  idParamsSchema,
  notificationListQuerySchema,
  notificationItemSchema,
  notificationReceiptSchema,
  notificationMeetingSchema,
  notificationRegistrationSchema,
  notificationAnnouncementSchema,
  notificationSessionSchema,
  notificationWeeklyPlanSchema,
  notificationPreferencesSchema,
  notificationScheduleUpdateSchema,
  notificationAttendanceSchema,
  notificationEvaluationSchema,
  notificationSubscriptionChangeSchema,
  notificationPickupDelegationSchema,
  type NotificationPreferences,
  type NotificationSchedule,
} from '@fk/shared'
import { Router } from 'express'
import { z } from 'zod'
import { getAuth, requireRole } from '../auth/middleware'
import { auditInTx, requestMeta } from '../auth/audit'
import { conflictError, inputOf, notFoundError, oneOrNotFound } from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'

const PREFS = `SELECT site_requests AS "siteRequests",homework,billing,meetings,registrations,announcements,timetable,attendance,evaluations,pickup FROM notification_preferences WHERE user_id=$1`
const SETTINGS = `SELECT billing_reminders AS "billingReminders",days_before AS "daysBefore",overdue_days AS "overdueDays",
 homework_reminders AS "homeworkReminders",homework_hours AS "homeworkHours",send_hour AS "sendHour",
 meeting_reminders AS "meetingReminders",meeting_hours AS "meetingHours",
 session_reminders AS "sessionReminders",session_hours AS "sessionHours",
 revision::text AS "expectedRevision" FROM organization_notification_settings`
const CONTACT = `SELECT guardian_id AS "guardianId",revision::text FROM learner_billing_contacts WHERE learner_id=$1`
const CONTACT_CHOICES = `SELECT g.id,g.name FROM guardians g JOIN users u ON u.id=g.user_id AND u.organization_id=g.organization_id
 WHERE g.deleted_at IS NULL AND u.role='parent' AND u.status='active' AND u.deleted_at IS NULL AND (
 EXISTS(SELECT 1 FROM student_guardians sg JOIN students s ON s.id=sg.student_id WHERE sg.guardian_id=g.id AND sg.student_id=$1 AND sg.active AND sg.started_at<=now() AND sg.ended_at IS NULL AND s.deleted_at IS NULL AND s.status<>'withdrawn')
 OR EXISTS(SELECT 1 FROM learner_family_versions f WHERE f.learner_id=$1 AND f.guardian_id=g.id AND f.revision=(SELECT max(v.revision) FROM learner_family_versions v WHERE v.learner_id=$1 AND v.guardian_id=g.id) AND f.active AND f.valid_from<=app.organization_today() AND (f.valid_until IS NULL OR f.valid_until>=app.organization_today()))) ORDER BY g.name,g.id`
const prefDefault: NotificationPreferences = {
  siteRequests: true,
  homework: true,
  billing: true,
  meetings: true,
  registrations: true,
  announcements: true,
  timetable: true,
  attendance: true,
  evaluations: true,
  pickup: true,
}
const settingsDefault: NotificationSchedule = {
  billingReminders: false,
  daysBefore: 3,
  overdueDays: 7,
  homeworkReminders: false,
  homeworkHours: 24,
  meetingReminders: false,
  meetingHours: 24,
  sessionReminders: false,
  sessionHours: 24,
  sendHour: 9,
  expectedRevision: '0',
}
async function contact(tx: TenantTx, id: string) {
  oneOrNotFound((await tx.query('SELECT id FROM learners WHERE id=$1', [id])).rows, 'Learner')
  return {
    ...((await tx.query<{ guardianId: string | null; revision: string }>(CONTACT, [id]))
      .rows[0] ?? { guardianId: null, revision: '0' }),
    choices: (await tx.query<{ id: string; name: string }>(CONTACT_CHOICES, [id])).rows,
  }
}
export function notificationCenterRouter({ db }: Pick<ModuleDeps, 'db'>) {
  const router = Router()
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store')
    next()
  })
  router.get('/status', requireRole('super_admin'), async (_req, res) =>
    res.json(
      await withTenant(
        db,
        getAuth(res).context,
        async (tx) =>
          (await tx.query<{ result: unknown }>("SELECT app.notification_inbox('status') AS result"))
            .rows[0]!.result,
        { readOnly: true },
      ),
    ),
  )
  const list = { query: notificationListQuerySchema }
  router.get('/', validate(list), async (_req, res) => {
    const { query } = inputOf(res, list),
      auth = getAuth(res)
    const data = await withTenant(
      db,
      auth.context,
      async (tx) =>
        (
          await tx.query<{ result: unknown }>(
            "SELECT app.notification_inbox('list',$1,$2,$3,$4,$5) AS result",
            [
              query.id ?? null,
              query.kind ?? null,
              query.unread === 'true',
              query.cursor ?? null,
              query.limit + 1,
            ],
          )
        ).rows[0]!.result,
      { readOnly: true },
    )
    const result = z
      .object({ items: z.array(notificationItemSchema), unreadCount: z.number().int() })
      .strict()
      .parse(data)
    const more = result.items.length > query.limit,
      items = result.items.slice(0, query.limit)
    res.json({ ...result, items, nextCursor: more ? items.at(-1)!.id : null })
  })
  const one = { params: idParamsSchema }
  router.get('/:id/pickup-delegation', validate(one), async (_req, res) => {
    try {
      const data = await withTenant(
        db,
        getAuth(res).context,
        async (tx) =>
          (
            await tx.query<{ result: unknown }>(
              "SELECT app.notification_inbox('pickup_delegation',$1) AS result",
              [inputOf(res, one).params.id],
            )
          ).rows[0]!.result,
        { readOnly: true },
      )
      res.json(notificationPickupDelegationSchema.parse(data))
    } catch (error) {
      if ((error as { code?: string }).code === 'P0002') throw notFoundError('Pickup delegation')
      throw error
    }
  })
  router.get('/:id/subscription-change', validate(one), async (_req, res) => {
    try {
      const data = await withTenant(
        db,
        getAuth(res).context,
        async (tx) =>
          (
            await tx.query<{ result: unknown }>(
              "SELECT app.notification_inbox('subscription_change',$1) AS result",
              [inputOf(res, one).params.id],
            )
          ).rows[0]!.result,
        { readOnly: true },
      )
      res.json(notificationSubscriptionChangeSchema.parse(data))
    } catch (error) {
      if ((error as { code?: string }).code === 'P0002') throw notFoundError('Subscription change')
      throw error
    }
  })
  router.get('/:id/evaluation', validate(one), async (_req, res) => {
    try {
      const data = await withTenant(
        db,
        getAuth(res).context,
        async (tx) =>
          (
            await tx.query<{ result: unknown }>(
              "SELECT app.notification_inbox('evaluation',$1) AS result",
              [inputOf(res, one).params.id],
            )
          ).rows[0]!.result,
        { readOnly: true },
      )
      res.json(notificationEvaluationSchema.parse(data))
    } catch (error) {
      if ((error as { code?: string }).code === 'P0002') throw notFoundError('Evaluation report')
      throw error
    }
  })
  router.get('/:id/attendance', validate(one), async (_req, res) => {
    try {
      const data = await withTenant(
        db,
        getAuth(res).context,
        async (tx) =>
          (
            await tx.query<{ result: unknown }>(
              "SELECT app.notification_inbox('attendance',$1) AS result",
              [inputOf(res, one).params.id],
            )
          ).rows[0]!.result,
        { readOnly: true },
      )
      res.json(notificationAttendanceSchema.parse(data))
    } catch (error) {
      if ((error as { code?: string }).code === 'P0002')
        throw notFoundError('Attendance notification')
      throw error
    }
  })
  router.get('/:id/weekly-plan', validate(one), async (_req, res) => {
    try {
      const data = await withTenant(
        db,
        getAuth(res).context,
        async (tx) =>
          (
            await tx.query<{ result: unknown }>(
              "SELECT app.notification_inbox('weekly_plan',$1) AS result",
              [inputOf(res, one).params.id],
            )
          ).rows[0]!.result,
        { readOnly: true },
      )
      res.json(notificationWeeklyPlanSchema.parse(data))
    } catch (error) {
      if ((error as { code?: string }).code === 'P0002')
        throw notFoundError('Weekly plan notification')
      throw error
    }
  })
  router.get('/:id/session', validate(one), async (_req, res) => {
    try {
      const result = await withTenant(
        db,
        getAuth(res).context,
        async (tx) =>
          (
            await tx.query<{ result: unknown }>(
              "SELECT app.notification_inbox('session',$1) AS result",
              [inputOf(res, one).params.id],
            )
          ).rows[0]!.result,
        { readOnly: true },
      )
      res.json(notificationSessionSchema.parse(result))
    } catch (error) {
      if ((error as { code?: string }).code === 'P0002') throw notFoundError('Session notification')
      throw error
    }
  })
  router.get('/:id/announcement', validate(one), async (_req, res) => {
    try {
      const result = await withTenant(
        db,
        getAuth(res).context,
        async (tx) =>
          (
            await tx.query<{ result: unknown }>(
              "SELECT app.notification_inbox('announcement',$1) AS result",
              [inputOf(res, one).params.id],
            )
          ).rows[0]!.result,
        { readOnly: true },
      )
      res.json(notificationAnnouncementSchema.parse(result))
    } catch (error) {
      if ((error as { code?: string }).code === 'P0002')
        throw notFoundError('Announcement notification')
      throw error
    }
  })
  router.get('/:id/registration', validate(one), async (_req, res) => {
    try {
      const result = await withTenant(
        db,
        getAuth(res).context,
        async (tx) =>
          (
            await tx.query<{ result: unknown }>(
              "SELECT app.notification_inbox('registration',$1) AS result",
              [inputOf(res, one).params.id],
            )
          ).rows[0]!.result,
        { readOnly: true },
      )
      res.json(notificationRegistrationSchema.parse(result))
    } catch (error) {
      if ((error as { code?: string }).code === 'P0002')
        throw notFoundError('Registration notification')
      throw error
    }
  })
  router.get('/:id/meeting', validate(one), async (_req, res) => {
    try {
      const result = await withTenant(
        db,
        getAuth(res).context,
        async (tx) =>
          (
            await tx.query<{ result: unknown }>(
              "SELECT app.notification_inbox('meeting',$1) AS result",
              [inputOf(res, one).params.id],
            )
          ).rows[0]!.result,
        { readOnly: true },
      )
      res.json(notificationMeetingSchema.parse(result))
    } catch (error) {
      if ((error as { code?: string }).code === 'P0002') throw notFoundError('Meeting notification')
      throw error
    }
  })
  router.get('/:id/receipt', validate(one), async (_req, res) => {
    try {
      const result = await withTenant(
        db,
        getAuth(res).context,
        async (tx) =>
          (
            await tx.query<{ result: unknown }>(
              "SELECT app.notification_inbox('receipt',$1) AS result",
              [inputOf(res, one).params.id],
            )
          ).rows[0]!.result,
        { readOnly: true },
      )
      res.json(notificationReceiptSchema.parse(result))
    } catch (error) {
      if ((error as { code?: string }).code === 'P0002') throw notFoundError('Receipt')
      throw error
    }
  })
  router.post('/read-all', async (_req, res) => {
    await withTenant(db, getAuth(res).context, (tx) =>
      tx.query("SELECT app.notification_inbox('read_all')"),
    )
    res.sendStatus(204)
  })
  router.post('/:id/read', validate(one), async (_req, res) => {
    try {
      await withTenant(db, getAuth(res).context, (tx) =>
        tx.query("SELECT app.notification_inbox('read',$1)", [inputOf(res, one).params.id]),
      )
    } catch (error) {
      if ((error as { code?: string }).code === 'P0002') throw notFoundError('Notification')
      throw error
    }
    res.sendStatus(204)
  })
  router.get('/preferences', async (_req, res) =>
    res.json(
      await withTenant(
        db,
        getAuth(res).context,
        async (tx) => (await tx.query(PREFS, [getAuth(res).user.id])).rows[0] ?? prefDefault,
        { readOnly: true },
      ),
    ),
  )
  const prefs = { body: notificationPreferencesSchema }
  router.put('/preferences', validate(prefs), async (_req, res) => {
    const { body } = inputOf(res, prefs),
      auth = getAuth(res)
    await withTenant(db, auth.context, (tx) =>
      tx.query(
        `INSERT INTO notification_preferences(organization_id,user_id,site_requests,homework,billing,meetings,registrations,announcements,timetable,attendance,evaluations,pickup) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
   ON CONFLICT(organization_id,user_id) DO UPDATE SET site_requests=EXCLUDED.site_requests,homework=EXCLUDED.homework,billing=EXCLUDED.billing,meetings=EXCLUDED.meetings,registrations=EXCLUDED.registrations,announcements=EXCLUDED.announcements,timetable=EXCLUDED.timetable,attendance=EXCLUDED.attendance,evaluations=EXCLUDED.evaluations,pickup=EXCLUDED.pickup`,
        [
          auth.context.orgId,
          auth.user.id,
          body.siteRequests,
          body.homework,
          body.billing,
          body.meetings,
          body.registrations,
          body.announcements,
          body.timetable,
          body.attendance,
          body.evaluations,
          body.pickup,
        ],
      ),
    )
    res.json(body)
  })
  router.get('/schedule', requireRole('super_admin'), async (_req, res) =>
    res.json(
      await withTenant(
        db,
        getAuth(res).context,
        async (tx) => (await tx.query(SETTINGS)).rows[0] ?? settingsDefault,
        { readOnly: true },
      ),
    ),
  )
  const schedule = { body: notificationScheduleUpdateSchema }
  router.put('/schedule', requireRole('super_admin'), validate(schedule), async (req, res) => {
    const { body } = inputOf(res, schedule),
      auth = getAuth(res)
    const result = await withTenant(db, auth.context, async (tx) => {
      await tx.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('notification-settings:'||$1,0))",
        [auth.context.orgId],
      )
      const current = (await tx.query<NotificationSchedule>(SETTINGS)).rows[0] ?? settingsDefault
      if (current.expectedRevision !== body.expectedRevision)
        throw conflictError('Settings changed; reload before saving')
      await tx.query(
        `INSERT INTO organization_notification_settings(organization_id,billing_reminders,days_before,overdue_days,
          homework_reminders,homework_hours,send_hour,meeting_reminders,meeting_hours,session_reminders,session_hours)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT(organization_id) DO UPDATE SET billing_reminders=EXCLUDED.billing_reminders,
          days_before=EXCLUDED.days_before,overdue_days=EXCLUDED.overdue_days,homework_reminders=EXCLUDED.homework_reminders,
          homework_hours=EXCLUDED.homework_hours,send_hour=EXCLUDED.send_hour,meeting_reminders=EXCLUDED.meeting_reminders,
          meeting_hours=EXCLUDED.meeting_hours,session_reminders=EXCLUDED.session_reminders,session_hours=EXCLUDED.session_hours`,
        [
          auth.context.orgId,
          body.billingReminders,
          body.daysBefore,
          body.overdueDays,
          body.homeworkReminders,
          body.homeworkHours,
          body.sendHour,
          body.meetingReminders ?? current.meetingReminders,
          body.meetingHours ?? current.meetingHours,
          body.sessionReminders ?? current.sessionReminders,
          body.sessionHours ?? current.sessionHours,
        ],
      )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'notifications.schedule',
          entity: 'notification_settings',
          after: { fields: Object.keys(body).filter((k) => k !== 'expectedRevision') },
        },
        requestMeta(req),
      )
      return (await tx.query(SETTINGS)).rows[0]
    })
    res.json(result)
  })
  const pair = { params: idParamsSchema },
    editContact = { ...pair, body: billingNotificationContactSchema }
  router.get(
    '/billing-contacts/:id',
    requireRole('super_admin'),
    validate(pair),
    async (_req, res) =>
      res.json(
        await withTenant(
          db,
          getAuth(res).context,
          (tx) => contact(tx, inputOf(res, pair).params.id),
          { readOnly: true },
        ),
      ),
  )
  router.put(
    '/billing-contacts/:id',
    requireRole('super_admin'),
    validate(editContact),
    async (req, res) => {
      const { params, body } = inputOf(res, editContact),
        auth = getAuth(res)
      const result = await withTenant(db, auth.context, async (tx) => {
        oneOrNotFound(
          (await tx.query('SELECT id FROM learners WHERE id=$1 FOR UPDATE', [params.id])).rows,
          'Learner',
        )
        const current = await contact(tx, params.id)
        if (current.revision !== body.expectedRevision)
          throw conflictError('Billing contact changed; reload before saving')
        if (body.guardianId !== null && !current.choices.some((g) => g.id === body.guardianId))
          throw conflictError('Choose a currently linked parent account')
        await tx.query(
          `INSERT INTO learner_billing_contacts(organization_id,learner_id,guardian_id) VALUES($1,$2,$3)
    ON CONFLICT(organization_id,learner_id) DO UPDATE SET guardian_id=EXCLUDED.guardian_id`,
          [auth.context.orgId, params.id, body.guardianId],
        )
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'notifications.billing_contact',
            entity: 'learner',
            entityId: params.id,
            after: { guardianId: body.guardianId },
          },
          requestMeta(req),
        )
        return contact(tx, params.id)
      })
      res.json(result)
    },
  )
  return router
}
