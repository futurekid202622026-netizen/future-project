import { parsePhoneNumberFromString } from 'libphonenumber-js/min'

/**
 * Arabic-aware text normalisation. Must stay identical to the SQL function
 * `app.normalize_arabic` (a database test compares the two): unify alef forms,
 * taa marbuta → haa, alef maqsura → yaa, drop tashkeel and tatweel, map
 * Arabic-Indic digits to ASCII, lower-case, collapse whitespace.
 */
export function normalizeArabic(input: string): string {
  const digits: Record<string, string> = {}
  '٠١٢٣٤٥٦٧٨٩'.split('').forEach((ch, i) => (digits[ch] = String(i)))
  '۰۱۲۳۴۵۶۷۸۹'.split('').forEach((ch, i) => (digits[ch] = String(i)))
  return input
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[٠-٩۰-۹]/g, (ch) => digits[ch] ?? ch)
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Canonical E.164 form of a phone number typed by a person (Arabic-Indic digits,
 * spaces, a leading 0 for Egypt, …) or null if it is not a valid number.
 */
export function normalizePhone(input: string, defaultCountry: 'EG' = 'EG'): string | null {
  const ascii = normalizeArabic(input).replace(/[()\-.\s]/g, '')
  const parsed = parsePhoneNumberFromString(ascii, defaultCountry)
  return parsed?.isValid() ? parsed.number : null
}

export const E164_PATTERN = /^\+[1-9][0-9]{7,14}$/
