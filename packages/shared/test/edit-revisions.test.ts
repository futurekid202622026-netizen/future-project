import { describe, expect, it } from 'vitest'
import { editRevisionSchema, staffProfileSchema, updateHealthSchema, healthSchema } from '../src'

describe('sensitive edit preconditions', () => {
  it('retains exact revision digits and distinguishes an absent row', () => {
    expect(editRevisionSchema.parse('9007199254740993')).toBe('9007199254740993')
    expect(editRevisionSchema.parse('missing')).toBe('missing')
    for (const token of ['', '0', '-1', '1.1', ' 1 ', 1, null, 'x'.repeat(500)])
      expect(editRevisionSchema.safeParse(token).success).toBe(false)
  })
  it('requires preconditions on updates and still keeps new-record creation separate', () => {
    expect(updateHealthSchema.parse({ allergies: 'Dust', expectedRevision: '1' })).toMatchObject({
      allergies: 'Dust',
      expectedRevision: '1',
    })
    expect(updateHealthSchema.safeParse({ allergies: 'Missing token' }).success).toBe(false)
    expect(
      staffProfileSchema.safeParse({ baseSalaryMinor: 0, expectedRevision: 'missing' }).success,
    ).toBe(true)
    expect(staffProfileSchema.safeParse({ expectedRevision: '1' }).success).toBe(false)
    expect(staffProfileSchema.safeParse({ baseSalaryMinor: 1 }).success).toBe(false)
    expect(healthSchema.safeParse({ allergies: 'Registration' }).success).toBe(true)
    expect(
      healthSchema.safeParse({ allergies: 'Registration', expectedRevision: '1' }).success,
    ).toBe(false)
  })
})
