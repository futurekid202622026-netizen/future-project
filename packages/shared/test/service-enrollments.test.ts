import { describe, expect, it } from 'vitest'
import { confirmServiceRequestSchema } from '../src/service-enrollments'
describe('service registration confirmation intent', () => {
  it('accepts only a current revision and explicit bounded reason', () => {
    expect(
      confirmServiceRequestSchema.parse({ expectedRevision: '2', reason: ' تأكيد الاشتراك ' }),
    ).toEqual({ expectedRevision: '2', reason: 'تأكيد الاشتراك' })
    for (const body of [
      { expectedRevision: '0', reason: 'تأكيد' },
      { expectedRevision: '2', reason: ' ' },
      { reason: 'تأكيد' },
    ])
      expect(confirmServiceRequestSchema.safeParse(body).success).toBe(false)
  })
  it('does not accept client facts about capacity, cash, identity or registration state', () => {
    for (const field of [
      'paidMinor',
      'capacity',
      'learnerId',
      'groupId',
      'seatCondition',
      'confirmedAt',
      'enrollmentId',
    ])
      expect(
        confirmServiceRequestSchema.safeParse({
          expectedRevision: '2',
          reason: 'تأكيد',
          [field]: 1,
        }).success,
      ).toBe(false)
  })
})
