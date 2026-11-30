import { describe, it, expect } from 'vitest'
import {
  blankServiceOffer,
  serviceOfferDefinitionSchema,
  serviceOfferGaps,
  serviceOfferAgreement,
  serviceOfferDraftSchema,
} from '../src'
describe('group offer contracts', () => {
  it('starts without institutional price, age, capacity or period assumptions', () => {
    const v = blankServiceOffer()
    expect(serviceOfferDefinitionSchema.safeParse(v).success).toBe(true)
    expect(serviceOfferGaps(v)).toEqual(
      expect.arrayContaining([
        'billingModel',
        'currency',
        'amountMinor',
        'capacity',
        'ageOn',
        'minAgeMonths',
        'ageMaxMode',
        'paymentOptions',
      ]),
    )
  })
  it('requires an explicit bounded or unbounded age and consistent dates', () => {
    expect(
      serviceOfferDefinitionSchema.safeParse({
        ...blankServiceOffer(),
        ageMaxMode: 'unbounded',
        maxAgeMonths: 60,
      }).success,
    ).toBe(false)
    expect(
      serviceOfferDefinitionSchema.safeParse({
        ...blankServiceOffer(),
        startsOn: '2026-10-25',
        endsOn: '2026-10-24',
      }).success,
    ).toBe(false)
    expect(
      serviceOfferDefinitionSchema.safeParse({ ...blankServiceOffer(), capacity: 1.5 }).success,
    ).toBe(false)
    expect(
      serviceOfferDefinitionSchema.safeParse({
        ...blankServiceOffer(),
        ageMaxMode: 'bounded',
        minAgeMonths: 60,
        maxAgeMonths: 59,
      }).success,
    ).toBe(false)
  })
  it('allows only offered payment modes without changing price or inventing installments', () => {
    const v = {
      ...blankServiceOffer(),
      paymentOptions: 'full_or_installments' as const,
      agreement: {
        ...blankServiceOffer().agreement,
        paymentMode: 'installments' as const,
        amountMinor: 10000,
        installments: [{ dueOn: '2026-10-25', amountMinor: 10000 }],
      },
    }
    expect(serviceOfferAgreement(v, 'full')).toMatchObject({
      paymentMode: 'full',
      amountMinor: 10000,
      installments: [],
    })
    expect(serviceOfferAgreement(v, 'installments').installments).toEqual(v.agreement.installments)
    expect(() =>
      serviceOfferAgreement({ ...v, paymentOptions: 'full_only' }, 'installments'),
    ).toThrow()
  })
  it('keeps incomplete drafts editable but blocks their readiness and forged fields', () => {
    const v = {
      ...blankServiceOffer(),
      agreement: {
        ...blankServiceOffer().agreement,
        billingModel: 'monthly' as const,
        paymentMode: 'full' as const,
      },
      paymentOptions: 'full_or_installments' as const,
    }
    expect(serviceOfferGaps(v)).toContain('paymentOptionsMatch')
    expect(serviceOfferDefinitionSchema.safeParse({ ...v, approved: true }).success).toBe(false)
    expect(
      serviceOfferDraftSchema.safeParse({
        expectedRevision: '1',
        definition: v,
        policyId: null,
        policyVersionId: crypto.randomUUID(),
        effectiveFrom: null,
        reason: 'x',
      }).success,
    ).toBe(false)
  })
})
