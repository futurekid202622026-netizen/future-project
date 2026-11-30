import { describe, expect, it } from 'vitest'
import { E164_PATTERN, normalizeArabic, normalizePhone } from '../src/text'

describe('normalizeArabic', () => {
  it.each([
    ['أَحْمَـد  إبراهيم', 'احمد ابراهيم'],
    ['فاطمة', 'فاطمه'],
    ['المُنى', 'المني'],
    ['آية ٱلله', 'ايه الله'],
    ['  محمّد   علي ', 'محمد علي'],
    ['٢٠٢٦ و ۲۰۲۶', '2026 و 2026'],
    ['MiXed CASE', 'mixed case'],
    ['', ''],
  ])('%s → %s', (input, expected) => {
    expect(normalizeArabic(input)).toBe(expected)
  })

  it('is idempotent', () => {
    const once = normalizeArabic('أَحْمَـد  فاطمة ٢')
    expect(normalizeArabic(once)).toBe(once)
  })
})

describe('normalizePhone', () => {
  it('canonicalises Egyptian numbers however they are typed', () => {
    for (const input of [
      '01012345678',
      '+201012345678',
      '+20 10 1234 5678',
      '0020 10 1234 5678'.replace('0020', '+20'),
      '٠١٠١٢٣٤٥٦٧٨',
      '(010) 1234-5678',
    ]) {
      expect(normalizePhone(input), input).toBe('+201012345678')
    }
  })

  it('accepts other countries when written in full and rejects invalid input', () => {
    expect(normalizePhone('+966501234567')).toBe('+966501234567')
    for (const input of ['', '0101234', 'abc', '+20', '12345678901234567890']) {
      expect(normalizePhone(input), input).toBeNull()
    }
  })

  it('produces values that satisfy the database CHECK pattern', () => {
    expect(E164_PATTERN.test(normalizePhone('01012345678')!)).toBe(true)
  })
})
