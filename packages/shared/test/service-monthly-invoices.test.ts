import { describe, expect, it } from 'vitest'
import { blankServiceAgreement, serviceAgreementDraftGaps } from '../src/service-requests'
import {
  calculateServiceMonthlyPeriod,
  issueServiceMonthlyInvoicesSchema,
} from '../src/service-monthly-invoices'
const agreement = (overrides: Record<string, unknown> = {}) => ({
  ...blankServiceAgreement(),
  billingModel: 'monthly' as const,
  paymentMode: 'full' as const,
  monthlyPeriod: 'calendar' as const,
  partialMonthBilling: 'prorated' as const,
  currency: 'EGP',
  amountMinor: 10000,
  ...overrides,
})
describe('canonical monthly service periods', () => {
  it('requires explicit partial-period treatment without a business default', () => {
    const a = { ...agreement(), partialMonthBilling: null }
    expect(serviceAgreementDraftGaps(a)).toContain('partialMonthBilling')
    expect(() => calculateServiceMonthlyPeriod(a, '2026-10-15', null, 0)).toThrow('partial month')
  })
  it('prorates an inclusive calendar first month and rounds only the final minor amount', () => {
    expect(calculateServiceMonthlyPeriod(agreement(), '2026-10-15', null, 0)).toEqual({
      canonicalStart: '2026-10-01',
      canonicalEnd: '2026-10-31',
      startsOn: '2026-10-15',
      endsOn: '2026-10-31',
      fullDays: 31,
      coveredDays: 17,
      amountMinor: 5484,
      isPartial: true,
    })
    expect(calculateServiceMonthlyPeriod(agreement(), '2026-10-15', null, 1)).toMatchObject({
      startsOn: '2026-11-01',
      endsOn: '2026-11-30',
      amountMinor: 10000,
      isPartial: false,
    })
  })
  it('uses the explicitly selected full-price rule for partial first and final periods', () => {
    for (const index of [0, 1])
      expect(
        calculateServiceMonthlyPeriod(
          agreement({ partialMonthBilling: 'full' }),
          '2026-10-15',
          '2026-11-05',
          index,
        ).amountMinor,
      ).toBe(10000)
    expect(calculateServiceMonthlyPeriod(agreement(), '2026-10-15', '2026-11-05', 1)).toMatchObject(
      { coveredDays: 5, fullDays: 30, amountMinor: 1667 },
    )
  })
  it('clamps anniversaries from the original31st without drifting after February', () => {
    const a = agreement({ monthlyPeriod: 'subscription_date' })
    expect(calculateServiceMonthlyPeriod(a, '2026-01-31', null, 0)).toMatchObject({
      startsOn: '2026-01-31',
      endsOn: '2026-02-27',
      coveredDays: 28,
    })
    expect(calculateServiceMonthlyPeriod(a, '2026-01-31', null, 1)).toMatchObject({
      startsOn: '2026-02-28',
      endsOn: '2026-03-30',
      coveredDays: 31,
    })
    expect(calculateServiceMonthlyPeriod(a, '2026-01-31', null, 2).startsOn).toBe('2026-03-31')
  })
  it('handles leap years and inclusive one-day coverage without timezone drift', () => {
    expect(calculateServiceMonthlyPeriod(agreement(), '2024-02-29', '2024-02-29', 0)).toMatchObject(
      { fullDays: 29, coveredDays: 1, amountMinor: 345 },
    )
    expect(
      calculateServiceMonthlyPeriod(
        agreement({ monthlyPeriod: 'subscription_date' }),
        '2024-01-31',
        null,
        1,
      ).startsOn,
    ).toBe('2024-02-29')
    expect(calculateServiceMonthlyPeriod(agreement(), '0099-02-01', null, 0)).toMatchObject({
      fullDays: 28,
      startsOn: '0099-02-01',
    })
  })
  it('blocks out-of-range, zero-rounded and uncovered periods instead of inventing debt', () => {
    expect(() => calculateServiceMonthlyPeriod(agreement(), '2026-10-15', '2026-10-20', 1)).toThrow(
      'outside',
    )
    expect(() =>
      calculateServiceMonthlyPeriod(agreement({ amountMinor: 1 }), '2026-10-31', null, 0),
    ).toThrow('below one')
    for (const index of [-1, 0.5, 1201])
      expect(() => calculateServiceMonthlyPeriod(agreement(), '2026-10-15', null, index)).toThrow(
        'index',
      )
    expect(() => calculateServiceMonthlyPeriod(agreement(), '9999-12-01', null, 0)).toThrow(
      'supported date',
    )
  })
  it('accepts intent only and rejects client prices, date coverage and paid states', () => {
    const body = {
      requestId: '00000000-0000-4000-8000-000000000001',
      expectedRevision: '2',
      periodIndex: 0,
      dueOn: '2030-01-01',
      reason: 'إصدار شهر',
    }
    expect(issueServiceMonthlyInvoicesSchema.safeParse(body).success).toBe(true)
    for (const extra of [
      { amountMinor: 1 },
      { startsOn: '2026-01-01' },
      { paid: true },
      { periodIndex: -1 },
      { dueOn: '2030-02-30' },
    ])
      expect(issueServiceMonthlyInvoicesSchema.safeParse({ ...body, ...extra }).success).toBe(false)
  })
})
