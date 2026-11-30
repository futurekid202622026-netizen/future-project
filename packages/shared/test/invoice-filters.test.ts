import { describe, expect, it } from 'vitest'
import { invoiceListQuerySchema } from '../src/finance'

describe('invoice filters', () => {
  it('keeps search bounded and trimmed, and leaves summary opt-in', () => {
    expect(invoiceListQuerySchema.parse({ q: '  نور  ' })).toMatchObject({ q: 'نور' })
    expect(invoiceListQuerySchema.parse({})).not.toHaveProperty('includeSummary')
    expect(invoiceListQuerySchema.safeParse({ q: 'a'.repeat(101) }).success).toBe(false)
  })

  it('parses explicit summary query flags without treating false as true', () => {
    expect(invoiceListQuerySchema.parse({ includeSummary: 'true' }).includeSummary).toBe(true)
    expect(invoiceListQuerySchema.parse({ includeSummary: 'false' }).includeSummary).toBe(false)
    expect(invoiceListQuerySchema.safeParse({ includeSummary: 'yes' }).success).toBe(false)
  })

  it('allows inclusive or one-sided due-date ranges and rejects reversed ranges', () => {
    expect(invoiceListQuerySchema.safeParse({ from: '2030-01-01', to: '2030-01-01' }).success).toBe(
      true,
    )
    expect(invoiceListQuerySchema.safeParse({ from: '2030-01-01' }).success).toBe(true)
    expect(invoiceListQuerySchema.safeParse({ to: '2030-01-01' }).success).toBe(true)
    const invalid = invoiceListQuerySchema.safeParse({ from: '2030-01-02', to: '2030-01-01' })
    expect(invalid.success).toBe(false)
    if (!invalid.success) expect(invalid.error.issues[0]?.path).toEqual(['to'])
  })
})
