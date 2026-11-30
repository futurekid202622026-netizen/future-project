import { describe, it, expect } from 'vitest'
import { ledgerAccountListQuerySchema, openServiceLedgerAccountSchema } from '../src'
describe('financial account contracts', () => {
  it('allows explicit scope filters and rejects unknown fields', () => {
    expect(
      ledgerAccountListQuerySchema.parse({
        kind: 'service',
        serviceId: crypto.randomUUID(),
        q: 'بحث',
      }).kind,
    ).toBe('service')
    expect(ledgerAccountListQuerySchema.safeParse({ includeDob: true }).success).toBe(false)
    expect(ledgerAccountListQuerySchema.safeParse({ kind: 'class' }).success).toBe(false)
  })
  it('opens only from an explicit request revision and never accepts identity, price or paid flags', () => {
    const body = {
      requestId: crypto.randomUUID(),
      expectedRevision: '9223372036854775807',
      reason: 'فتح حساب',
    }
    expect(openServiceLedgerAccountSchema.safeParse(body).success).toBe(true)
    for (const extra of [
      { learnerId: crypto.randomUUID() },
      { currency: 'EGP' },
      { paid: true },
      { amountMinor: 1 },
    ])
      expect(openServiceLedgerAccountSchema.safeParse({ ...body, ...extra }).success).toBe(false)
    expect(
      openServiceLedgerAccountSchema.safeParse({ ...body, expectedRevision: '0' }).success,
    ).toBe(false)
  })
})
