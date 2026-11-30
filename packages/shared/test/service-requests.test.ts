import { describe, it, expect } from 'vitest'
import {
  blankServiceAgreement,
  serviceAgreementDraftGaps,
  serviceAgreementDraftSchema,
  serviceRequestDraftSchema,
  createServiceRequestSchema,
} from '../src/service-requests'
describe('service request draft contracts', () => {
  it('starts with unknown financial choices and does not infer a currency or amount', () => {
    const v = blankServiceAgreement()
    expect(serviceAgreementDraftSchema.parse(v)).toEqual(v)
    expect(v.currency).toBeNull()
    expect(v.amountMinor).toBeNull()
    expect(serviceAgreementDraftGaps(v)).toEqual([
      'billingModel',
      'currency',
      'amountMinor',
      'paymentMode',
    ])
  })
  it('reports incomplete and unequal installment schedules without inventing installments', () => {
    const v = {
      ...blankServiceAgreement(),
      billingModel: 'fixed_total' as const,
      currency: 'EGP',
      amountMinor: 10000,
      paymentMode: 'installments' as const,
      installments: [{ dueOn: null, amountMinor: null }],
    }
    expect(serviceAgreementDraftSchema.safeParse(v).success).toBe(true)
    expect(serviceAgreementDraftGaps(v)).toContain('installments')
    expect(
      serviceAgreementDraftGaps({
        ...v,
        installments: [{ dueOn: '2026-10-24', amountMinor: 9000 }],
      }),
    ).toContain('installmentTotal')
    expect(
      serviceAgreementDraftGaps({
        ...v,
        installments: [{ dueOn: '2026-10-24', amountMinor: 10000 }],
      }),
    ).toEqual([])
  })
  it('keeps monthly periods separate from fixed-course installment plans', () => {
    expect(
      serviceAgreementDraftSchema.safeParse({
        ...blankServiceAgreement(),
        billingModel: 'monthly',
        paymentMode: 'installments',
      }).success,
    ).toBe(false)
    expect(
      serviceAgreementDraftGaps({ ...blankServiceAgreement(), billingModel: 'monthly' }),
    ).toContain('monthlyPeriod')
  })
  it('rejects invalid money, excess fields and forged state or approval claims', () => {
    for (const amountMinor of [-1, 1.5, 100000000001])
      expect(
        serviceAgreementDraftSchema.safeParse({ ...blankServiceAgreement(), amountMinor }).success,
      ).toBe(false)
    expect(
      serviceAgreementDraftSchema.safeParse({ ...blankServiceAgreement(), status: 'approved' })
        .success,
    ).toBe(false)
    const id = '00000000-0000-4000-8000-000000000001'
    expect(
      createServiceRequestSchema.safeParse({
        requestKey: id,
        serviceId: id,
        branchId: id,
        reason: 'طلب',
        paymentStatus: 'paid',
      }).success,
    ).toBe(false)
  })
  it('binds policy versions and validates lossless revisions and proposed date ranges', () => {
    const v = {
      expectedRevision: '1',
      reason: 'تجهيز',
      groupId: null,
      policyId: null,
      policyVersionId: null,
      levelName: '',
      startsOn: null,
      endsOn: null,
      agreement: blankServiceAgreement(),
    }
    expect(serviceRequestDraftSchema.safeParse(v).success).toBe(true)
    expect(
      serviceRequestDraftSchema.safeParse({ ...v, expectedRevision: '9223372036854775808' })
        .success,
    ).toBe(false)
    expect(
      serviceRequestDraftSchema.safeParse({
        ...v,
        policyId: '00000000-0000-4000-8000-000000000001',
      }).success,
    ).toBe(false)
    expect(
      serviceRequestDraftSchema.safeParse({ ...v, startsOn: '2026-10-25', endsOn: '2026-10-24' })
        .success,
    ).toBe(false)
  })
})
