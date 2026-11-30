import { describe, expect, it } from 'vitest'
import { updateLearnerFamilySchema } from '../src/learner-family'
const serviceId = '00000000-0000-4000-8000-000000000001',
  branchId = '00000000-0000-4000-8000-000000000002'
const scope = {
  serviceId,
  branchId,
  education: false,
  attendance: false,
  meetings: false,
  finance: false,
  health: false,
  submitWork: false,
  pickup: false,
}
const input = {
  expectedRevision: '0',
  relation: 'mother',
  active: true,
  validFrom: '2026-10-23',
  validUntil: null,
  reason: 'تحقق إداري',
  scopes: [scope],
}
describe('independent family configuration', () => {
  it('requires explicit booleans and rejects reserved operational capabilities', () => {
    expect(updateLearnerFamilySchema.safeParse(input).success).toBe(true)
    for (const field of ['finance', 'health', 'submitWork', 'pickup'])
      expect(
        updateLearnerFamilySchema.safeParse({ ...input, scopes: [{ ...scope, [field]: true }] })
          .success,
      ).toBe(false)
    expect(
      updateLearnerFamilySchema.safeParse({ ...input, scopes: [{ serviceId, branchId }] }).success,
    ).toBe(false)
  })
  it('rejects duplicate scopes, invalid periods and rights on revoked links', () => {
    for (const patch of [
      { scopes: [scope, scope] },
      { validUntil: '2026-10-01' },
      { validFrom: '2026-02-30' },
      { active: false },
    ])
      expect(updateLearnerFamilySchema.safeParse({ ...input, ...patch }).success).toBe(false)
    expect(
      updateLearnerFamilySchema.safeParse({ ...input, active: false, scopes: [] }).success,
    ).toBe(true)
  })
  it('preserves lossless revision strings and permits links without any grants', () => {
    expect(
      updateLearnerFamilySchema.parse({
        ...input,
        expectedRevision: '9223372036854775807',
        scopes: [],
      }).expectedRevision,
    ).toBe('9223372036854775807')
    expect(
      updateLearnerFamilySchema.safeParse({ ...input, expectedRevision: '9223372036854775808' })
        .success,
    ).toBe(false)
  })
})
