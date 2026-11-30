import { describe, expect, it } from 'vitest'
import {
  createClassSchema,
  createEducationStageSchema,
  deleteEducationStageSchema,
  educationStageListQuerySchema,
  updateClassSchema,
  updateEducationStageSchema,
} from '../src'

const id = '00000000-0000-4000-8000-000000000001'

describe('education stage contracts', () => {
  it('distinguishes a retained class association from an explicitly removed association', () => {
    expect(updateClassSchema.parse({ name: 'Sunflowers' })).not.toHaveProperty('stageId')
    expect(updateClassSchema.parse({ stageId: null })).toEqual({ stageId: null })
    expect(
      createClassSchema.parse({ branchId: id, name: 'Sunflowers', stageId: id }),
    ).toMatchObject({
      stageId: id,
    })
    expect(
      createClassSchema.parse({ branchId: id, name: 'Sunflowers', stageId: null }),
    ).toMatchObject({
      stageId: null,
    })
    expect(updateClassSchema.safeParse({ stageId: 'KG1' }).success).toBe(false)
  })

  it('keeps the institution age policy optional and validates both endpoints together', () => {
    expect(createEducationStageSchema.parse({ name: '  KG1  ' })).toEqual({
      name: 'KG1',
      ageMin: null,
      ageMax: null,
      status: 'active',
      sortOrder: 0,
    })
    expect(
      createEducationStageSchema.parse({ name: 'Range', ageMin: 0, ageMax: 18 }),
    ).toMatchObject({
      ageMin: 0,
      ageMax: 18,
    })
    for (const range of [
      { ageMin: 3 },
      { ageMax: 5 },
      { ageMin: null, ageMax: 5 },
      { ageMin: 6, ageMax: 5 },
      { ageMin: -1, ageMax: 5 },
      { ageMin: 3, ageMax: 19 },
      { ageMin: 3.5, ageMax: 5 },
    ])
      expect(createEducationStageSchema.safeParse({ name: 'Invalid', ...range }).success).toBe(
        false,
      )
  })

  it('requires a reviewed revision plus a change and preserves exact revision digits', () => {
    expect(
      updateEducationStageSchema.parse({ name: 'Renamed', expectedRevision: '9007199254740993' }),
    ).toEqual({
      name: 'Renamed',
      expectedRevision: '9007199254740993',
    })
    expect(updateEducationStageSchema.safeParse({ expectedRevision: '1' }).success).toBe(false)
    expect(
      updateEducationStageSchema.safeParse({ name: undefined, expectedRevision: '1' }).success,
    ).toBe(false)
    expect(updateEducationStageSchema.safeParse({ name: 'Renamed' }).success).toBe(false)
    for (const expectedRevision of ['', '0', '-1', '1.2', '01', ' 1 ', 1, null, 'missing']) {
      expect(
        updateEducationStageSchema.safeParse({ name: 'Renamed', expectedRevision }).success,
      ).toBe(false)
      expect(deleteEducationStageSchema.safeParse({ expectedRevision }).success).toBe(false)
    }
  })

  it('allows partial ages for server-side merge but rejects invalid complete age pairs', () => {
    expect(updateEducationStageSchema.parse({ ageMin: 4, expectedRevision: '1' })).toEqual({
      ageMin: 4,
      expectedRevision: '1',
    })
    expect(
      updateEducationStageSchema.parse({ ageMin: null, ageMax: null, expectedRevision: '1' }),
    ).toMatchObject({
      ageMin: null,
      ageMax: null,
    })
    expect(
      updateEducationStageSchema.safeParse({ ageMin: 5, ageMax: 4, expectedRevision: '1' }).success,
    ).toBe(false)
    expect(
      updateEducationStageSchema.safeParse({ ageMin: null, ageMax: 4, expectedRevision: '1' })
        .success,
    ).toBe(false)
  })

  it('accepts only catalog fields and defined status filters', () => {
    expect(educationStageListQuerySchema.parse({ status: 'inactive' })).toEqual({
      status: 'inactive',
    })
    expect(deleteEducationStageSchema.parse({ expectedRevision: '2' })).toEqual({
      expectedRevision: '2',
    })
    for (const draft of [
      { name: '' },
      { name: 'x'.repeat(81) },
      { name: 'X', sortOrder: -1 },
      { name: 'X', sortOrder: 10001 },
      { name: 'X', status: 'deleted' },
      { name: 'X', organizationId: id },
    ])
      expect(createEducationStageSchema.safeParse(draft).success).toBe(false)
    expect(educationStageListQuerySchema.safeParse({ status: 'all' }).success).toBe(false)
    expect(educationStageListQuerySchema.safeParse({ branchId: id }).success).toBe(false)
    expect(
      deleteEducationStageSchema.safeParse({ expectedRevision: '1', force: true }).success,
    ).toBe(false)
  })
})
