import { describe, expect, it } from 'vitest'
import {
  learnerFoundationDateSchema,
  learnerFoundationGuardianLinkDraftSchema,
  learnerFoundationGuardianRightsDraftSchema,
  learnerFoundationGuardianSnapshotSchema,
  learnerFoundationIdentityDraftSchema,
  learnerFoundationIdentitySnapshotSchema,
  learnerFoundationNurserySnapshotSchema,
  learnerFoundationPolicyDependentActionSchema,
  learnerFoundationServiceStatesSchema,
  learnerFoundationSnapshotSummarySchema,
  learnerFoundationSourceSchema,
  learnerFoundationValiditySchema,
} from '../src'

const orgId = '00000000-0000-4000-8000-000000000001'
const learnerId = '00000000-0000-4000-8000-000000000002'
const siblingId = '00000000-0000-4000-8000-000000000003'
const guardianId = '00000000-0000-4000-8000-000000000004'
const branchId = '00000000-0000-4000-8000-000000000005'
const policyId = '00000000-0000-4000-8000-000000000006'
const capturedAt = '2026-10-13T10:00:00.000Z'
const identitySnapshot = {
  source: 'legacy_snapshot',
  orgId,
  learnerId,
  legacyStudentId: learnerId,
  capturedAt,
  sourceFingerprint: 'a'.repeat(64),
}
const nurserySnapshot = {
  ...identitySnapshot,
  branchId,
  classId: null,
  legacyStatus: 'withdrawn',
  enrollmentDate: '2025-09-01',
  withdrawnOn: '2026-10-12',
}
const guardianSnapshot = {
  ...identitySnapshot,
  legacyGuardianId: guardianId,
  legacyCanPickup: true,
  legacyActive: false,
  legacyStartedAt: '2025-09-01T10:00:00.000Z',
  legacyEndedAt: '2026-10-12T10:00:00.000Z',
  rights: null,
}
const identityDraft = {
  source: 'direct_draft',
  orgId,
  learnerId,
  name: 'Learner fixture',
  dob: '2018-05-06',
}
const unknownRights = { view: null, submitWork: null, finance: null, health: null, pickup: null }
const validity = { validFrom: '2026-10-01', validUntil: null }
const guardianDraft = {
  source: 'direct_draft',
  orgId,
  learnerId,
  guardianId,
  relation: 'guardian',
  validity,
  rights: null,
}
const countReport = {
  sourceCount: 2,
  snapshotCount: 2,
  insertedCount: 2,
  fingerprint: 'b'.repeat(64),
}
const summary = {
  source: 'legacy_snapshot',
  learners: countReport,
  nurseryEnrollments: countReport,
  guardianLinks: { ...countReport, sourceCount: 3, snapshotCount: 3, insertedCount: 3 },
}

describe('learner foundation snapshot contracts', () => {
  it('retains the existing student UUID and never accepts another person as its snapshot', () => {
    expect(learnerFoundationIdentitySnapshotSchema.parse(identitySnapshot)).toEqual(
      identitySnapshot,
    )
    for (const schema of [
      learnerFoundationIdentitySnapshotSchema,
      learnerFoundationNurserySnapshotSchema,
      learnerFoundationGuardianSnapshotSchema,
    ]) {
      const input =
        schema === learnerFoundationIdentitySnapshotSchema
          ? identitySnapshot
          : schema === learnerFoundationNurserySnapshotSchema
            ? nurserySnapshot
            : guardianSnapshot
      expect(schema.safeParse({ ...input, learnerId: siblingId }).success).toBe(false)
    }
    expect(
      learnerFoundationIdentitySnapshotSchema.parse({
        ...identitySnapshot,
        learnerId: siblingId,
        legacyStudentId: siblingId,
      }).learnerId,
    ).toBe(siblingId)
  })

  it('keeps nursery withdrawal separate from identity and the learner’s active course facts', () => {
    expect(learnerFoundationNurserySnapshotSchema.parse(nurserySnapshot).legacyStatus).toBe(
      'withdrawn',
    )
    expect(learnerFoundationIdentitySnapshotSchema.parse(identitySnapshot)).not.toHaveProperty(
      'legacyStatus',
    )
    expect(
      learnerFoundationIdentitySnapshotSchema.safeParse({
        ...identitySnapshot,
        status: 'withdrawn',
      }).success,
    ).toBe(false)
    expect(
      learnerFoundationServiceStatesSchema.parse({
        registration: 'registered',
        seat: 'confirmed',
        payment: 'unpaid',
      }),
    ).toEqual({ registration: 'registered', seat: 'confirmed', payment: 'unpaid' })
  })

  it('preserves old pickup evidence without inventing family rights', () => {
    expect(learnerFoundationGuardianSnapshotSchema.parse(guardianSnapshot)).toMatchObject({
      legacyCanPickup: true,
      legacyActive: false,
      rights: null,
    })
    for (const rights of [undefined, true, { pickup: true }, unknownRights]) {
      expect(
        learnerFoundationGuardianSnapshotSchema.safeParse({ ...guardianSnapshot, rights }).success,
      ).toBe(false)
    }
    expect(
      learnerFoundationGuardianSnapshotSchema.safeParse({ ...guardianSnapshot, canPickup: true })
        .success,
    ).toBe(false)
  })

  it('checks legacy link periods and active evidence without making authorization decisions', () => {
    expect(
      learnerFoundationGuardianSnapshotSchema.safeParse({
        ...guardianSnapshot,
        legacyActive: true,
        legacyEndedAt: null,
      }).success,
    ).toBe(true)
    for (const change of [
      { legacyActive: true },
      { legacyEndedAt: null },
      { legacyEndedAt: '2024-09-01T10:00:00.000Z' },
      { legacyStartedAt: '2026-02-30T10:00:00.000Z' },
    ]) {
      expect(
        learnerFoundationGuardianSnapshotSchema.safeParse({ ...guardianSnapshot, ...change })
          .success,
      ).toBe(false)
    }
  })

  it('rejects untrusted provenance, malformed IDs, coercions and unexpected snapshot fields', () => {
    for (const change of [
      { source: 'direct_draft' },
      { source: undefined },
      { orgId: 'organization-name' },
      { learnerId: 'child-name' },
      { legacyStudentId: 'student-123' },
      { sourceFingerprint: 'sha256-not-provided' },
      { sourceFingerprint: 'A'.repeat(64) },
      { capturedAt: '2026-10-13' },
      { canonical: true },
      { rights: { finance: true } },
    ]) {
      expect(
        learnerFoundationIdentitySnapshotSchema.safeParse({ ...identitySnapshot, ...change })
          .success,
      ).toBe(false)
    }
    expect(learnerFoundationSourceSchema.parse('direct_draft')).toBe('direct_draft')
    expect(learnerFoundationSourceSchema.safeParse('canonical').success).toBe(false)
  })

  it('validates matching counts and safe aggregate evidence on first run and rerun', () => {
    expect(learnerFoundationSnapshotSummarySchema.parse(summary)).toEqual(summary)
    const rerun = {
      ...summary,
      learners: { ...summary.learners, insertedCount: 0 },
      nurseryEnrollments: { ...summary.nurseryEnrollments, insertedCount: 0 },
      guardianLinks: { ...summary.guardianLinks, insertedCount: 0 },
    }
    expect(learnerFoundationSnapshotSummarySchema.parse(rerun)).toEqual(rerun)
    for (const change of [
      { snapshotCount: 1 },
      { insertedCount: 3 },
      { sourceCount: -1 },
      { insertedCount: 0.5 },
      { sourceCount: Number.MAX_SAFE_INTEGER + 1 },
      { sourceCount: '2' },
      { learnerId },
      { items: [identitySnapshot] },
    ]) {
      expect(
        learnerFoundationSnapshotSummarySchema.safeParse({
          ...summary,
          learners: { ...summary.learners, ...change },
        }).success,
      ).toBe(false)
    }
    expect(
      learnerFoundationSnapshotSummarySchema.safeParse({
        ...summary,
        nurseryEnrollments: { ...countReport, sourceCount: 1, snapshotCount: 1, insertedCount: 1 },
      }).success,
    ).toBe(false)
    expect(
      learnerFoundationSnapshotSummarySchema.safeParse({ ...summary, names: ['Learner fixture'] })
        .success,
    ).toBe(false)
  })
})

describe('future learner domain drafts (not connected to an API)', () => {
  it('supports an external identity without implicitly creating nursery enrollment or billing', () => {
    expect(learnerFoundationIdentityDraftSchema.parse(identityDraft)).toEqual(identityDraft)
    for (const field of ['branchId', 'status', 'nurseryStatus', 'monthlyFeeMinor', 'role']) {
      expect(
        learnerFoundationIdentityDraftSchema.safeParse({ ...identityDraft, [field]: branchId })
          .success,
      ).toBe(false)
    }
    expect(
      learnerFoundationIdentityDraftSchema.safeParse({
        ...identityDraft,
        source: 'legacy_snapshot',
      }).success,
    ).toBe(false)
  })

  it('requires each service state explicitly and does not make payment imply a seat or access', () => {
    const paidButAwaitingAssignment = {
      registration: 'registered',
      seat: 'waiting',
      payment: 'paid',
    }
    expect(learnerFoundationServiceStatesSchema.parse(paidButAwaitingAssignment)).toEqual(
      paidButAwaitingAssignment,
    )
    for (const change of [
      { registration: undefined },
      { seat: undefined },
      { payment: undefined },
      { registration: 'active' },
      { seat: 'paid' },
      { payment: 'confirmed' },
      { studyAccess: true },
    ]) {
      expect(
        learnerFoundationServiceStatesSchema.safeParse({ ...paidButAwaitingAssignment, ...change })
          .success,
      ).toBe(false)
    }
  })

  it('allows two links with different explicit rights without inventing missing rights', () => {
    expect(learnerFoundationGuardianLinkDraftSchema.parse(guardianDraft).rights).toBeNull()
    const limitedRights = { ...unknownRights, view: true, submitWork: false, finance: false }
    const secondGuardian = '00000000-0000-4000-8000-000000000007'
    expect(
      learnerFoundationGuardianLinkDraftSchema.parse({
        ...guardianDraft,
        guardianId: secondGuardian,
        rights: limitedRights,
      }).rights,
    ).toEqual(limitedRights)
    expect(
      learnerFoundationGuardianLinkDraftSchema.safeParse({ ...guardianDraft, rights: undefined })
        .success,
    ).toBe(false)
    expect(learnerFoundationGuardianRightsDraftSchema.safeParse({ view: true }).success).toBe(false)
    expect(
      learnerFoundationGuardianRightsDraftSchema.safeParse({ ...unknownRights, canPickup: true })
        .success,
    ).toBe(false)
    expect(
      learnerFoundationGuardianRightsDraftSchema.safeParse({ ...unknownRights, finance: 'true' })
        .success,
    ).toBe(false)
  })

  it('rejects calendar rollover dates and unordered validity periods', () => {
    expect(learnerFoundationDateSchema.parse('2024-02-29')).toBe('2024-02-29')
    expect(learnerFoundationValiditySchema.parse(validity)).toEqual(validity)
    expect(
      learnerFoundationValiditySchema.safeParse({
        validFrom: '2026-10-01',
        validUntil: '2026-10-01',
      }).success,
    ).toBe(true)
    for (const invalidDate of [
      '2026-02-29',
      '2026-02-30',
      '2026-04-31',
      '2026-13-01',
      '2026-10-00',
      '2026-1-01',
      '2026-10-01T00:00:00Z',
    ]) {
      expect(learnerFoundationDateSchema.safeParse(invalidDate).success).toBe(false)
      expect(
        learnerFoundationIdentityDraftSchema.safeParse({ ...identityDraft, dob: invalidDate })
          .success,
      ).toBe(false)
      expect(
        learnerFoundationNurserySnapshotSchema.safeParse({
          ...nurserySnapshot,
          enrollmentDate: invalidDate,
        }).success,
      ).toBe(false)
    }
    expect(
      learnerFoundationGuardianLinkDraftSchema.safeParse({
        ...guardianDraft,
        validity: { validFrom: '2026-10-13', validUntil: '2026-10-12' },
      }).success,
    ).toBe(false)
    expect(
      learnerFoundationValiditySchema.safeParse({ validFrom: validity.validFrom }).success,
    ).toBe(false)
  })

  it.each(['confirm_registration', 'confirm_seat', 'issue_charge', 'enable_study_access'])(
    'blocks %s when policy is absent, unapproved or outside the organization',
    (action) => {
      const policy = { orgId, policyId, revision: 1, status: 'approved', validity }
      expect(learnerFoundationPolicyDependentActionSchema.parse({ orgId, action, policy })).toEqual(
        {
          orgId,
          action,
          policy,
        },
      )
      for (const invalidPolicy of [
        null,
        undefined,
        { ...policy, status: 'draft' },
        { ...policy, status: 'retired' },
        { ...policy, orgId: siblingId },
        { ...policy, revision: 0 },
        { ...policy, policyId: 'default-policy' },
        { ...policy, seatPolicy: 'confirmed_immediately' },
        { ...policy, priceMinor: 0 },
      ]) {
        expect(
          learnerFoundationPolicyDependentActionSchema.safeParse({
            orgId,
            action,
            policy: invalidPolicy,
          }).success,
        ).toBe(false)
      }
    },
  )
})
