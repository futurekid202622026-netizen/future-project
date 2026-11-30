import { z } from 'zod'
import { atLeastOne, dateSchema, moneySchema, nameSchema, shortText, statusSchema } from './common'
import { uuidSchema } from './ids'
import { httpsUrlSchema } from './lms'
import { cursorPageQuerySchema } from './pagination'

// ---- meetings -----------------------------------------------------------------------------

export const MEETING_AUDIENCES = ['parents', 'teachers', 'both'] as const
const startsAt = z.iso.datetime({ offset: true })

export const createMeetingSchema = z
  .object({
    branchId: uuidSchema,
    title: nameSchema.max(200),
    audience: z.enum(MEETING_AUDIENCES).default('both'),
    meetingUrl: httpsUrlSchema.nullish(),
    startsAt,
    notes: shortText(4000).default(''),
  })
  .strict()

export const updateMeetingSchema = atLeastOne(
  z
    .object({
      title: nameSchema.max(200).optional(),
      audience: z.enum(MEETING_AUDIENCES).optional(),
      meetingUrl: httpsUrlSchema.nullable().optional(),
      startsAt: startsAt.optional(),
      notes: shortText(4000).optional(),
    })
    .strict(),
)

export const meetingListQuerySchema = cursorPageQuerySchema
  .extend({
    branchId: uuidSchema.optional(),
    audience: z.enum(MEETING_AUDIENCES).optional(),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
  })
  .strict()

// ---- transport ----------------------------------------------------------------------------

export const ROUTE_KINDS = ['to_nursery', 'from_nursery', 'round_trip', 'trip'] as const

export const createRouteSchema = z
  .object({
    branchId: uuidSchema,
    name: nameSchema.max(100),
    busName: shortText(100).default(''),
    driverUserId: uuidSchema.nullish(),
    pickupStaffUserId: uuidSchema.nullish(),
    driverName: shortText(100).default(''),
    kind: z.enum(ROUTE_KINDS).default('round_trip'),
    feeMinor: moneySchema.default(0),
    durationMonths: z.number().int().min(0).max(24).default(1),
    notes: shortText(2000).default(''),
  })
  .strict()

export const updateRouteSchema = atLeastOne(
  z
    .object({
      name: nameSchema.max(100).optional(),
      busName: shortText(100).optional(),
      driverUserId: uuidSchema.nullable().optional(),
      pickupStaffUserId: uuidSchema.nullable().optional(),
      driverName: shortText(100).optional(),
      kind: z.enum(ROUTE_KINDS).optional(),
      feeMinor: moneySchema.optional(),
      durationMonths: z.number().int().min(0).max(24).optional(),
      notes: shortText(2000).optional(),
      status: statusSchema.optional(),
    })
    .strict(),
)

export const routeListQuerySchema = z
  .object({ branchId: uuidSchema.optional(), status: statusSchema.optional() })
  .strict()

export const routeStudentsSchema = z.object({ studentIds: z.array(uuidSchema).max(200) }).strict()

export type TransportPickupRoute = {
  id: string
  branchId: string
  name: string
  busName: string
}

export type TransportPickupChild = { id: string; name: string }
export type TransportPickupRecipient = {
  name: string
  relation: string
  kind: 'guardian' | 'delegation' | 'authorization'
}
