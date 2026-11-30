import { describe, expect, it } from 'vitest'
import { assignServiceGroupSchema } from '../src/service-group-assignments'

const intent = {
  expectedRevision: '3',
  groupId: '01a152f7-28aa-7448-aa97-1f250e2e6be9',
  expectedCapacityVersionId: '01a152f7-28aa-7448-aa97-1f250e2e6bea',
  reason: ' توزيع الاشتراك على المجموعة المناسبة ',
}

describe('first service group assignment intent', () => {
  it('requires explicit destination, revision, capacity version and bounded reason', () => {
    expect(assignServiceGroupSchema.parse(intent)).toEqual({
      ...intent,
      reason: intent.reason.trim(),
    })
    for (const invalid of [
      { expectedRevision: '0' },
      { expectedRevision: '-1' },
      { expectedRevision: '1.5' },
      { groupId: '' },
      { expectedCapacityVersionId: 'current' },
      { reason: ' ' },
      { reason: 'x'.repeat(1001) },
    ])
      expect(assignServiceGroupSchema.safeParse({ ...intent, ...invalid }).success).toBe(false)
    for (const field of Object.keys(intent)) {
      const incomplete = { ...intent } as Record<string, unknown>
      delete incomplete[field]
      expect(assignServiceGroupSchema.safeParse(incomplete).success).toBe(false)
    }
  })

  it('rejects client-supplied financial, identity, seat and audit facts', () => {
    for (const field of [
      'priceMinor',
      'invoiceId',
      'paidMinor',
      'learnerId',
      'branchId',
      'capacity',
      'available',
      'startsOn',
      'endsOn',
      'deliveryMode',
      'assignedAt',
      'assignedBy',
      'enrollmentId',
    ])
      expect(assignServiceGroupSchema.safeParse({ ...intent, [field]: 1 }).success).toBe(false)
  })
})
