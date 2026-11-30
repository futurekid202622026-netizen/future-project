import { z } from 'zod'
import {
  atLeastOne,
  dateSchema,
  emailSchema,
  editRevisionSchema,
  moneySchema,
  nameSchema,
  phoneSchema,
  searchSchema,
  shortText,
} from './common'
import { uuidSchema } from './ids'
import { cursorPageQuerySchema } from './pagination'

export const STUDENT_STATUSES = ['active', 'inactive', 'withdrawn'] as const
export const GUARDIAN_RELATIONS = ['father', 'mother', 'guardian', 'other'] as const
export const FEE_CYCLES = ['monthly', 'annual'] as const
export const SHIFTS = ['morning', 'evening', 'both'] as const
export const DELIVERY_METHODS = ['nursery', 'guardian'] as const
export const ENROLLMENT_PAYMENT_METHODS = ['cash', 'wallet'] as const

const birthDate = dateSchema
  .refine((value) => value >= '2000-01-01', 'Date of birth is too early')
  .refine(
    (value) => value <= new Date().toISOString().slice(0, 10),
    'Date of birth cannot be in the future',
  )

const nationalId = z
  .string()
  .trim()
  .regex(/^[0-9A-Za-z]{6,30}$/, 'Invalid identity number')

export const guardianInputSchema = z
  .object({
    name: nameSchema,
    phone: phoneSchema,
    relation: z.enum(GUARDIAN_RELATIONS),
    email: emailSchema.nullish(),
    job: shortText(200).default(''),
    qualification: shortText(200).default(''),
    nationalId: nationalId.nullish(),
    isPrimary: z.boolean().default(false),
    canPickup: z.boolean().default(true),
  })
  .strict()

export const healthSchema = z
  .object({
    diseases: shortText(2000).default(''),
    allergies: shortText(2000).default(''),
    notes: shortText(4000).default(''),
  })
  .strict()

/** Updates require the exact version read by the editor; creation uses healthSchema. */
export const updateHealthSchema = healthSchema.extend({
  expectedRevision: editRevisionSchema,
})

export const enrollmentSchema = z
  .object({
    consent: z.boolean().default(false),
    feeCycle: z.enum(FEE_CYCLES).nullish(),
    shift: z.enum(SHIFTS).nullish(),
    monthlyFeeMinor: moneySchema.default(0),
    annualFeeMinor: moneySchema.default(0),
    deliveryMethod: z.enum(DELIVERY_METHODS).nullish(),
    birthCertificateReceived: z.boolean().default(false),
    birthCertificateFileId: uuidSchema.nullish(),
    receivedUniform: z.boolean().default(false),
    receivedBooks: z.boolean().default(false),
    enrollmentPaymentMethod: z.enum(ENROLLMENT_PAYMENT_METHODS).nullish(),
    paymentReceiptFileId: uuidSchema.nullish(),
  })
  .strict()

export const pickupInputSchema = z
  .object({ name: nameSchema, relation: shortText(100).default(''), phone: phoneSchema.nullish() })
  .strict()

/** Shared registration facts; the identity is supplied by each entry point. */
export const studentRegistrationDetailsSchema = z
  .object({
    guardians: z.array(guardianInputSchema).min(1).max(4),
    health: healthSchema.optional(),
    enrollment: enrollmentSchema.refine((value) => value.consent, {
      message: 'The enrollment instructions must be accepted',
      path: ['consent'],
    }),
    pickups: z.array(pickupInputSchema).max(10).default([]),
  })
  .strict()
  .superRefine((value, ctx) => {
    const primaries = value.guardians.filter((guardian) => guardian.isPrimary).length
    if (primaries > 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['guardians'],
        message: 'Only one guardian can be primary',
      })
    }
    const phones = value.guardians.map((guardian) => guardian.phone)
    if (new Set(phones).size !== phones.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['guardians'],
        message: 'Each guardian needs a different phone number',
      })
    }
  })

export const createStudentSchema = studentRegistrationDetailsSchema.safeExtend({
  branchId: uuidSchema,
  classId: uuidSchema.nullish(),
  name: nameSchema,
  dob: birthDate,
  gender: z.enum(['boy', 'girl']).nullish(),
  address: shortText(500).default(''),
  enrollmentDate: dateSchema.optional(),
  photoFileId: uuidSchema.nullish(),
})

export const updateStudentSchema = atLeastOne(
  z
    .object({
      name: nameSchema.optional(),
      dob: birthDate.optional(),
      gender: z.enum(['boy', 'girl']).nullable().optional(),
      address: shortText(500).optional(),
      classId: uuidSchema.nullable().optional(),
      branchId: uuidSchema.optional(),
      enrollmentDate: dateSchema.optional(),
      photoFileId: uuidSchema.nullable().optional(),
    })
    .strict(),
)

export const studentStatusSchema = z
  .object({ status: z.enum(STUDENT_STATUSES), reason: shortText(300).optional() })
  .strict()

export const studentListQuerySchema = cursorPageQuerySchema
  .extend({
    branchId: uuidSchema.optional(),
    classId: uuidSchema.optional(),
    status: z.enum(STUDENT_STATUSES).optional(),
    q: searchSchema.optional(),
  })
  .strict()

export const linkGuardianSchema = z.object({ guardian: guardianInputSchema }).strict()

export const updateGuardianLinkSchema = atLeastOne(
  z
    .object({
      relation: z.enum(GUARDIAN_RELATIONS).optional(),
      isPrimary: z.boolean().optional(),
      canPickup: z.boolean().optional(),
    })
    .strict(),
)

/** Guardian details and optional edits to this student's link, saved atomically.
 * The phone number identifies the person and cannot be edited (finding M5).
 */
export const updateGuardianSchema = atLeastOne(
  z
    .object({
      name: nameSchema.optional(),
      email: emailSchema.nullable().optional(),
      job: shortText(200).optional(),
      qualification: shortText(200).optional(),
      nationalId: nationalId.nullable().optional(),
      link: updateGuardianLinkSchema.optional(),
    })
    .strict(),
)

export const endGuardianLinkSchema = z.object({ reason: shortText(300).default('') }).strict()

export const studentGuardianParamsSchema = z
  .object({ id: uuidSchema, guardianId: uuidSchema })
  .strict()
export const studentPickupParamsSchema = z.object({ id: uuidSchema, pickupId: uuidSchema }).strict()
export const parentAccountSchema = z.object({ guardianId: uuidSchema.optional() }).strict()
