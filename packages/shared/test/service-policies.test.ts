import { describe, expect, it } from 'vitest'
import {
  createServicePolicySchema,
  servicePolicyDraftSchema,
  servicePolicyActionSchema,
  courseRegistrationRulesSchema,
  registrationRulesComplete,
  quickRegistrationPolicySchema,
} from '../src/service-policies'
describe('simple registration activation contract', () => {
  const body = () => ({
    policyId: crypto.randomUUID(),
    name: 'قواعد الاشتراك',
    branchId: null,
    expectedVersionId: null,
    expectedRevision: null,
    content: '',
    registrationRules: {
      schemaVersion: 1,
      groupSelection: 'family_choice',
      seatConfirmation: 'after_payment',
      learnerAccess: 'family_only',
    },
  })
  it('requires three explicit choices for a one-click activation', () => {
    const b = body()
    expect(quickRegistrationPolicySchema.safeParse(b).success).toBe(true)
    expect(
      quickRegistrationPolicySchema.safeParse({
        ...b,
        registrationRules: { ...b.registrationRules, groupSelection: null },
      }).success,
    ).toBe(false)
  })
  it('rejects forged status, owners and incomplete concurrency markers', () => {
    const b = body()
    expect(
      quickRegistrationPolicySchema.safeParse({
        ...b,
        status: 'approved',
        ownerUserId: crypto.randomUUID(),
      }).success,
    ).toBe(false)
    expect(
      quickRegistrationPolicySchema.safeParse({
        ...b,
        expectedVersionId: crypto.randomUUID(),
        expectedRevision: null,
      }).success,
    ).toBe(false)
  })
})
describe('policy contracts', () => {
  it('permits incomplete drafts without inventing institutional values', () => {
    expect(
      servicePolicyDraftSchema.parse({
        content: '',
        ownerUserId: null,
        effectiveFrom: null,
        expectedRevision: '1',
        reason: 'قيد التجهيز',
      }),
    ).toMatchObject({ ownerUserId: null, effectiveFrom: null, content: '' })
  })
  it('does not permit clients to approve content through a draft payload', () => {
    expect(
      servicePolicyDraftSchema.safeParse({
        content: 'نص',
        ownerUserId: null,
        effectiveFrom: null,
        expectedRevision: '1',
        reason: 'تعديل',
        status: 'approved',
      }).success,
    ).toBe(false)
    expect(
      servicePolicyActionSchema.safeParse({
        action: 'approve',
        expectedRevision: '1',
        reason: '',
        approvedBy: 'forged',
      }).success,
    ).toBe(false)
  })
  it('requires explicit scope and category and validates dates and revision precision', () => {
    expect(createServicePolicySchema.safeParse({ name: 'سياسة', reason: 'تجهيز' }).success).toBe(
      false,
    )
    expect(
      servicePolicyDraftSchema.safeParse({
        content: '',
        ownerUserId: null,
        effectiveFrom: '2026-02-30',
        expectedRevision: '1',
        reason: 'تجهيز',
      }).success,
    ).toBe(false)
    expect(
      servicePolicyActionSchema.safeParse({
        action: 'submit',
        expectedRevision: 1,
        reason: 'إرسال',
      }).success,
    ).toBe(false)
  })
})

describe('explicit course registration rules', () => {
  const incomplete = {
    schemaVersion: 1,
    groupSelection: null,
    seatConfirmation: null,
    learnerAccess: null,
  }
  it('keeps unknown choices unknown and permits an incomplete draft', () => {
    expect(courseRegistrationRulesSchema.parse(incomplete)).toEqual(incomplete)
    expect(registrationRulesComplete(null)).toBe(false)
    expect(registrationRulesComplete(incomplete)).toBe(false)
    const input = {
      content: '',
      ownerUserId: null,
      effectiveFrom: null,
      expectedRevision: '1',
      reason: 'تجهيز',
    }
    expect(servicePolicyDraftSchema.parse(input)).not.toHaveProperty('registrationRules')
    expect(
      servicePolicyDraftSchema.parse({ ...input, registrationRules: incomplete }).registrationRules,
    ).toEqual(incomplete)
  })
  it('accepts only the supported version, known keys and explicit choice values', () => {
    for (const value of [
      { ...incomplete, schemaVersion: 2 },
      { ...incomplete, unknown: true },
      { ...incomplete, groupSelection: 'any' },
      { schemaVersion: 1 },
    ])
      expect(courseRegistrationRulesSchema.safeParse(value).success).toBe(false)
  })
  it('requires all three choices without treating completeness as authorization', () => {
    const complete = {
      ...incomplete,
      groupSelection: 'family_choice',
      seatConfirmation: 'after_payment',
      learnerAccess: 'family_only',
    }
    expect(registrationRulesComplete(complete)).toBe(true)
    expect(registrationRulesComplete({ ...complete, learnerAccess: null })).toBe(false)
  })
})
