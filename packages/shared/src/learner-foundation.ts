import { z } from 'zod'
import { nameSchema } from './common'
import { uuidSchema } from './ids'
import { GUARDIAN_RELATIONS, STUDENT_STATUSES } from './students'

/**
 * Batch 0A contracts describe a private legacy snapshot and future domain drafts.
 * They are not connected to an API, an authorization decision, or the live student model.
 * app_foundation is evidence for migration rehearsal, not a canonical learner registry.
 */
export const LEARNER_FOUNDATION_SOURCES = ['legacy_snapshot', 'direct_draft'] as const
export const learnerFoundationSourceSchema = z.enum(LEARNER_FOUNDATION_SOURCES)
export const learnerFoundationDateSchema = z.iso.date()
export const learnerFoundationFingerprintSchema = z.string().regex(/^[0-9a-f]{64}$/)

const legacySnapshotMetadata = {
  source: z.literal('legacy_snapshot'),
  orgId: uuidSchema,
  learnerId: uuidSchema,
  legacyStudentId: uuidSchema,
  capturedAt: z.iso.datetime({ offset: true }),
  sourceFingerprint: learnerFoundationFingerprintSchema,
}

function requireLegacyIdentity(
  value: { learnerId: string; legacyStudentId: string },
  ctx: z.RefinementCtx,
) {
  if (value.learnerId.toLowerCase() !== value.legacyStudentId.toLowerCase()) {
    ctx.addIssue({
      code: 'custom',
      path: ['learnerId'],
      message: 'A legacy snapshot must retain its existing student UUID',
    })
  }
}

/** Snapshot identity metadata deliberately has no nursery/service status or new rights. */
export const learnerFoundationIdentitySnapshotSchema = z
  .object(legacySnapshotMetadata)
  .strict()
  .superRefine(requireLegacyIdentity)

/** Legacy nursery evidence; the status does not describe the person's other services. */
export const learnerFoundationNurserySnapshotSchema = z
  .object({
    ...legacySnapshotMetadata,
    branchId: uuidSchema,
    classId: uuidSchema.nullable(),
    legacyStatus: z.enum(STUDENT_STATUSES),
    enrollmentDate: learnerFoundationDateSchema,
    withdrawnOn: learnerFoundationDateSchema.nullable(),
  })
  .strict()
  .superRefine(requireLegacyIdentity)

/** canPickup is historical evidence only; it cannot grant any future family right. */
export const learnerFoundationGuardianSnapshotSchema = z
  .object({
    ...legacySnapshotMetadata,
    legacyGuardianId: uuidSchema,
    legacyCanPickup: z.boolean(),
    legacyActive: z.boolean(),
    legacyStartedAt: z.iso.datetime({ offset: true }),
    legacyEndedAt: z.iso.datetime({ offset: true }).nullable(),
    rights: z.null(),
  })
  .strict()
  .superRefine((value, ctx) => {
    requireLegacyIdentity(value, ctx)
    if (
      value.legacyEndedAt !== null &&
      Date.parse(value.legacyEndedAt) < Date.parse(value.legacyStartedAt)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['legacyEndedAt'],
        message: 'A legacy link cannot end before it starts',
      })
    }
    if (value.legacyActive !== (value.legacyEndedAt === null)) {
      ctx.addIssue({
        code: 'custom',
        path: ['legacyActive'],
        message: 'The legacy active flag must match the existing link period',
      })
    }
  })

const snapshotCountsSchema = z
  .object({
    sourceCount: z.number().int().nonnegative(),
    snapshotCount: z.number().int().nonnegative(),
    insertedCount: z.number().int().nonnegative(),
    fingerprint: learnerFoundationFingerprintSchema,
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.sourceCount !== value.snapshotCount) {
      ctx.addIssue({
        code: 'custom',
        path: ['snapshotCount'],
        message: 'A successful snapshot report must match its source count',
      })
    }
    if (value.insertedCount > value.snapshotCount) {
      ctx.addIssue({
        code: 'custom',
        path: ['insertedCount'],
        message: 'Inserted rows cannot exceed the captured row count',
      })
    }
  })

/** Aggregate verification only: names, person identifiers, and raw snapshots are rejected. */
export const learnerFoundationSnapshotSummarySchema = z
  .object({
    source: z.literal('legacy_snapshot'),
    learners: snapshotCountsSchema,
    nurseryEnrollments: snapshotCountsSchema,
    guardianLinks: snapshotCountsSchema,
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.learners.sourceCount !== value.nurseryEnrollments.sourceCount) {
      ctx.addIssue({
        code: 'custom',
        path: ['nurseryEnrollments', 'sourceCount'],
        message: 'The legacy rehearsal must retain one nursery snapshot per student',
      })
    }
  })

/** Future drafts below are domain design only; they do not create live rows or grant access. */
export const learnerFoundationIdentityDraftSchema = z
  .object({
    source: z.literal('direct_draft'),
    orgId: uuidSchema,
    learnerId: uuidSchema,
    name: nameSchema,
    dob: learnerFoundationDateSchema,
  })
  .strict()

export const learnerFoundationValiditySchema = z
  .object({
    validFrom: learnerFoundationDateSchema,
    validUntil: learnerFoundationDateSchema.nullable(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.validUntil !== null && value.validUntil < value.validFrom) {
      ctx.addIssue({
        code: 'custom',
        path: ['validUntil'],
        message: 'The validity period cannot end before it starts',
      })
    }
  })

/** Every right must be stated explicitly; null means undecided and never means granted. */
export const learnerFoundationGuardianRightsDraftSchema = z
  .object({
    view: z.boolean().nullable(),
    submitWork: z.boolean().nullable(),
    finance: z.boolean().nullable(),
    health: z.boolean().nullable(),
    pickup: z.boolean().nullable(),
  })
  .strict()

export const learnerFoundationGuardianLinkDraftSchema = z
  .object({
    source: z.literal('direct_draft'),
    orgId: uuidSchema,
    learnerId: uuidSchema,
    guardianId: uuidSchema,
    relation: z.enum(GUARDIAN_RELATIONS),
    validity: learnerFoundationValiditySchema,
    rights: learnerFoundationGuardianRightsDraftSchema.nullable(),
  })
  .strict()

export const FOUNDATION_SERVICE_REGISTRATION_STATUSES = [
  'draft',
  'incomplete',
  'eligible',
  'registered',
  'suspended',
  'ended',
  'withdrawn',
] as const
export const FOUNDATION_SERVICE_SEAT_STATUSES = [
  'unreserved',
  'waiting',
  'temporarily_reserved',
  'confirmed',
  'released',
] as const
export const FOUNDATION_SERVICE_PAYMENT_STATUSES = [
  'not_due',
  'unpaid',
  'partially_paid',
  'paid',
  'settlement_required',
] as const

/** Independent facts, not transitions or inference from a payment/nursery status. */
export const learnerFoundationServiceStatesSchema = z
  .object({
    registration: z.enum(FOUNDATION_SERVICE_REGISTRATION_STATUSES),
    seat: z.enum(FOUNDATION_SERVICE_SEAT_STATUSES),
    payment: z.enum(FOUNDATION_SERVICE_PAYMENT_STATUSES),
  })
  .strict()

/** A future reference carries no price, seat policy, or institutional defaults. */
export const learnerFoundationPolicyReferenceSchema = z
  .object({
    orgId: uuidSchema,
    policyId: uuidSchema,
    revision: z.number().int().positive(),
    status: z.enum(['draft', 'approved', 'retired']),
    validity: learnerFoundationValiditySchema,
  })
  .strict()

/**
 * Offline readiness validation, not an API action or proof of authorization.
 * A later implementation must also enforce actor/scope, policy contents, and effective time.
 */
export const learnerFoundationPolicyDependentActionSchema = z
  .object({
    orgId: uuidSchema,
    action: z.enum(['confirm_registration', 'confirm_seat', 'issue_charge', 'enable_study_access']),
    policy: learnerFoundationPolicyReferenceSchema.nullable(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.policy === null || value.policy.status !== 'approved') {
      ctx.addIssue({
        code: 'custom',
        path: ['policy'],
        message: 'An explicitly approved policy is required before this action',
      })
    } else if (value.policy.orgId.toLowerCase() !== value.orgId.toLowerCase()) {
      ctx.addIssue({
        code: 'custom',
        path: ['policy', 'orgId'],
        message: 'The policy must belong to the same organization',
      })
    }
  })

export type LearnerFoundationIdentitySnapshot = z.infer<
  typeof learnerFoundationIdentitySnapshotSchema
>
export type LearnerFoundationNurserySnapshot = z.infer<
  typeof learnerFoundationNurserySnapshotSchema
>
export type LearnerFoundationGuardianSnapshot = z.infer<
  typeof learnerFoundationGuardianSnapshotSchema
>
export type LearnerFoundationSnapshotSummary = z.infer<
  typeof learnerFoundationSnapshotSummarySchema
>
export type LearnerFoundationIdentityDraft = z.infer<typeof learnerFoundationIdentityDraftSchema>
export type LearnerFoundationGuardianLinkDraft = z.infer<
  typeof learnerFoundationGuardianLinkDraftSchema
>
export type LearnerFoundationServiceStates = z.infer<typeof learnerFoundationServiceStatesSchema>
