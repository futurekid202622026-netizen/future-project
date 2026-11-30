import { normalizeArabic } from '@fk/shared'
import { describe, expect, it } from 'vitest'
import { demoStudentIdentity, MAX_DEMO_STUDENTS } from '../src/demo-student'

describe('local demo student identities', () => {
  it('keeps all supported students and guardians distinct after Arabic search normalization', () => {
    const students = new Set<string>()
    const guardians = new Set<string>()
    for (let n = 0; n < MAX_DEMO_STUDENTS; n++) {
      const identity = demoStudentIdentity(n)
      students.add(normalizeArabic(identity.name))
      guardians.add(normalizeArabic(identity.guardianName))
      expect(identity.name.endsWith(` ${identity.guardianName}`)).toBe(true)
    }
    expect(students.size).toBe(MAX_DEMO_STUDENTS)
    expect(guardians.size).toBe(MAX_DEMO_STUDENTS)
  })

  it('uses the appropriate first names for the seeded gender', () => {
    expect(demoStudentIdentity(0)).toMatchObject({ gender: 'boy', name: 'أحمد إبراهيم السيد حسن' })
    expect(demoStudentIdentity(1)).toMatchObject({ gender: 'girl', name: 'ليلى حسن يوسف علي' })
    expect(demoStudentIdentity(2)).toMatchObject({ gender: 'boy', name: 'محمد علي عادل السيد' })
    expect(demoStudentIdentity(3)).toMatchObject({
      gender: 'girl',
      name: 'مريم السيد إبراهيم السعيد',
    })
  })

  it.each([-1, MAX_DEMO_STUDENTS, 1.5, Number.NaN])('rejects unsupported index %s', (index) => {
    expect(() => demoStudentIdentity(index)).toThrow(RangeError)
  })
})
