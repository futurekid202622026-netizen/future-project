import { it, expect } from 'vitest'
import {
  guardianCardResolveSchema,
  pickupDelegationSchema,
  pickupDelegationDecisionSchema,
  pickupHandoverSchema,
  serviceLifecycleActionSchema,
} from '../src'
const id = '00000000-0000-4000-8000-000000000001'
it('accepts only the guardian credential namespace and bounded dated requests', () => {
  expect(guardianCardResolveSchema.safeParse({ code: `FKP1:${'a'.repeat(43)}` }).success).toBe(true)
  expect(guardianCardResolveSchema.safeParse({ code: `FKS1:${'a'.repeat(43)}` }).success).toBe(
    false,
  )
  expect(
    pickupDelegationSchema.safeParse({
      commandId: id,
      name: 'مفوض',
      relation: 'خال',
      validFrom: '2026-11-03',
      validUntil: '2026-11-02',
      reason: 'طلب',
    }).success,
  ).toBe(false)
})
it('requires a reviewed administrative approval and explicit identity verification', () => {
  expect(
    pickupDelegationDecisionSchema.safeParse({
      decision: 'approve',
      expectedRevision: '1',
      reviewed: false,
      reason: 'موافقة',
    }).success,
  ).toBe(false)
  expect(
    pickupHandoverSchema.safeParse({
      commandId: id,
      recipientKind: 'guardian',
      recipientId: id,
      expectedFingerprint: 'a'.repeat(64),
      identityVerified: false,
      reason: 'استلام',
    }).success,
  ).toBe(false)
})
it('requires a destination only for transfer', () => {
  expect(
    serviceLifecycleActionSchema.safeParse({
      action: 'transfer',
      effectiveOn: '2026-11-03',
      groupId: null,
      reason: 'نقل',
    }).success,
  ).toBe(false)
  expect(
    serviceLifecycleActionSchema.safeParse({
      action: 'terminate',
      effectiveOn: '2026-11-03',
      groupId: id,
      reason: 'إنهاء',
    }).success,
  ).toBe(false)
})
