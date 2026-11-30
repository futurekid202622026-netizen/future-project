import { describe, expect, it } from 'vitest'
import { updateClassSchema } from '../src/classes'
import { attendanceReportQuerySchema, studentsReportQuerySchema } from '../src/insights'
import { updateGuardianSchema } from '../src/students'

describe('report page validation', () => {
  it('defaults to bounded pages and accepts later offsets', () => {
    expect(studentsReportQuerySchema.parse({})).toEqual({ limit: 50, offset: 0 })
    expect(
      attendanceReportQuerySchema.parse({
        from: '2026-01-01',
        to: '2026-01-31',
        limit: '50',
        offset: '300',
      }),
    ).toMatchObject({ limit: 50, offset: 300 })
  })

  it('rejects invalid page bounds and still validates date filters', () => {
    for (const query of [
      { limit: 0 },
      { limit: 101 },
      { limit: 1.5 },
      { offset: -1 },
      { offset: 0.5 },
      { offset: Number.MAX_SAFE_INTEGER + 1 },
      { from: '2026-01-31', to: '2026-01-01' },
    ]) {
      expect(studentsReportQuerySchema.safeParse(query).success).toBe(false)
    }
    expect(
      attendanceReportQuerySchema.safeParse({ from: '2026-01-01', to: '2026-12-31' }).success,
    ).toBe(false)
  })
})

describe('atomic management inputs', () => {
  it('accepts a teacher replacement in the same class PATCH and retains details-only requests', () => {
    expect(updateClassSchema.parse({ teacherIds: [] })).toEqual({ teacherIds: [] })
    expect(updateClassSchema.parse({ name: 'New name', teacherIds: [] })).toEqual({
      name: 'New name',
      teacherIds: [],
    })
    expect(updateClassSchema.parse({ name: 'New name' })).toEqual({ name: 'New name' })
    expect(updateClassSchema.safeParse({ teacherIds: ['invalid'] }).success).toBe(false)
  })

  it('accepts guardian details and relationship edits together without allowing identity mass assignment', () => {
    const value = { name: 'Parent name', link: { relation: 'mother', canPickup: false } }
    expect(updateGuardianSchema.parse(value)).toEqual(value)
    expect(updateGuardianSchema.parse({ link: { isPrimary: true } })).toEqual({
      link: { isPrimary: true },
    })
    expect(updateGuardianSchema.safeParse({ link: {} }).success).toBe(false)
    expect(updateGuardianSchema.safeParse({ link: { active: false } }).success).toBe(false)
    expect(updateGuardianSchema.safeParse({ phone: '01099999999' }).success).toBe(false)
  })
})
