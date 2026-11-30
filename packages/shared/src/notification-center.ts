import { z } from 'zod'
import { uuidSchema } from './ids'
import { httpsUrlSchema } from './lms'

export const notificationKindSchema = z.enum([
  'pickup_delegation_requested',
  'pickup_delegation_approved',
  'pickup_delegation_rejected',
  'pickup_delegation_revoked',
  'evaluation_published',
  'evaluation_changed',
  'attendance_arrived',
  'attendance_departed',
  'attendance_absent',
  'attendance_corrected',
  'site_request',
  'homework_published',
  'homework_changed',
  'homework_reminder',
  'homework_submitted',
  'homework_returned',
  'homework_reviewed',
  'invoice_issued',
  'invoice_reminder',
  'payment_received',
  'payment_reversed',
  'meeting_created',
  'meeting_changed',
  'meeting_cancelled',
  'meeting_reminder',
  'registration_transferred',
  'registration_cancelled',
  'registration_ended',
  'registration_confirmed',
  'registration_waiting',
  'registration_assigned',
  'announcement_published',
  'session_scheduled',
  'session_changed',
  'session_cancelled',
  'session_reminder',
  'session_plan_published',
  'session_plan_changed',
  'session_week_changed',
])
export const notificationListQuerySchema = z
  .object({
    kind: z
      .enum([
        'site',
        'homework',
        'billing',
        'meetings',
        'registrations',
        'announcements',
        'timetable',
        'attendance',
        'evaluations',
        'pickup',
      ])
      .optional(),
    unread: z.enum(['true', 'false']).default('false'),
    cursor: uuidSchema.optional(),
    id: uuidSchema.optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict()
export const notificationItemSchema = z
  .object({
    id: uuidSchema,
    kind: notificationKindSchema,
    assignmentStatus: z.enum(['assigned', 'removed']).nullable().optional(),
    createdAt: z.iso.datetime({ offset: true }),
    readAt: z.iso.datetime({ offset: true }).nullable(),
    entityId: uuidSchema,
    studentId: uuidSchema.nullable(),
    studentName: z.string().nullable(),
    title: z.string(),
    branchName: z.string().nullable().optional(),
    dueAt: z.string().nullable(),
    outstandingMinor: z.string().regex(/^\d+$/).nullable(),
    paidMinor: z.string().regex(/^\d+$/).nullable().optional(),
    reversedMinor: z.string().regex(/^\d+$/).nullable().optional(),
    currency: z.string().length(3).nullable(),
    stage: z.string(),
  })
  .strict()
export const notificationFeedSchema = z
  .object({
    items: z.array(notificationItemSchema),
    unreadCount: z.number().int().nonnegative(),
    nextCursor: uuidSchema.nullable(),
  })
  .strict()
export const notificationReceiptSchema = z
  .object({
    notificationId: uuidSchema,
    receiptId: uuidSchema,
    organizationName: z.string(),
    branchName: z.string(),
    studentName: z.string(),
    paidAt: z.iso.datetime({ offset: true }),
    amountMinor: z.string().regex(/^[1-9]\d*$/),
    currency: z.string().length(3),
    method: z.enum(['cash', 'card', 'transfer', 'other']),
    reversedMinor: z.string().regex(/^\d+$/),
    netMinor: z.string().regex(/^\d+$/),
    checkedAt: z.iso.datetime({ offset: true }),
  })
  .strict()
export type NotificationReceipt = z.infer<typeof notificationReceiptSchema>
export const notificationMeetingSchema = z
  .object({
    notificationId: uuidSchema,
    meetingId: uuidSchema,
    title: z.string(),
    branchName: z.string(),
    startsAt: z.iso.datetime({ offset: true }),
    status: z.enum(['scheduled', 'cancelled']),
    meetingUrl: httpsUrlSchema.nullable(),
    notes: z.string(),
  })
  .strict()
  .refine(
    (value) => value.status !== 'cancelled' || (value.meetingUrl === null && value.notes === ''),
    { message: 'Cancelled meetings cannot expose joining details' },
  )
export type NotificationMeeting = z.infer<typeof notificationMeetingSchema>
export const notificationRegistrationSchema = z
  .object({
    notificationId: uuidSchema,
    enrollmentId: uuidSchema,
    learnerName: z.string(),
    serviceName: z.string(),
    branchName: z.string(),
    status: z.enum(['waiting_group', 'assigned']),
    groupName: z.string().nullable(),
    deliveryMode: z.enum(['online', 'in_person']).nullable(),
    startsOn: z.iso.date(),
    endsOn: z.iso.date().nullable(),
    confirmedAt: z.iso.datetime({ offset: true }),
    assignedAt: z.iso.datetime({ offset: true }).nullable(),
  })
  .strict()
  .refine(
    (v) =>
      v.status === 'waiting_group'
        ? v.groupName === null && v.deliveryMode === null && v.assignedAt === null
        : v.groupName !== null && v.deliveryMode !== null,
    { message: 'Registration group state must match its actual assignment' },
  )
export type NotificationRegistration = z.infer<typeof notificationRegistrationSchema>
export const notificationPreferencesSchema = z
  .object({
    siteRequests: z.boolean(),
    homework: z.boolean(),
    billing: z.boolean(),
    meetings: z.boolean().default(true),
    registrations: z.boolean().default(true),
    announcements: z.boolean().default(true),
    timetable: z.boolean().default(true),
    attendance: z.boolean().default(true),
    evaluations: z.boolean().default(true),
    pickup: z.boolean().default(true),
  })
  .strict()
const revision = z.string().regex(/^(0|[1-9]\d{0,17})$/)
export const notificationScheduleSchema = z
  .object({
    billingReminders: z.boolean(),
    daysBefore: z.number().int().min(1).max(30),
    overdueDays: z.number().int().min(1).max(30),
    homeworkReminders: z.boolean(),
    homeworkHours: z.number().int().min(1).max(168),
    meetingReminders: z.boolean(),
    meetingHours: z.number().int().min(1).max(168),
    sessionReminders: z.boolean(),
    sessionHours: z.number().int().min(1).max(168),
    sendHour: z.number().int().min(0).max(23),
    expectedRevision: revision,
  })
  .strict()
export const notificationScheduleUpdateSchema = notificationScheduleSchema.partial({
  meetingReminders: true,
  meetingHours: true,
  sessionReminders: true,
  sessionHours: true,
})
export const billingNotificationContactSchema = z
  .object({ guardianId: uuidSchema.nullable(), expectedRevision: revision })
  .strict()
export type NotificationItem = z.infer<typeof notificationItemSchema>
export type NotificationFeed = z.infer<typeof notificationFeedSchema>
export type NotificationPreferences = z.infer<typeof notificationPreferencesSchema>
export type NotificationSchedule = z.infer<typeof notificationScheduleSchema>
export type BillingNotificationContact = {
  guardianId: string | null
  revision: string
  choices: { id: string; name: string }[]
}
