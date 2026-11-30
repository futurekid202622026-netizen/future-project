import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { updateStaffNurseryAssignmentsSchema } from '../src'

const entry = () => ({
  branchId: randomUUID(),
  classId: null,
  validFrom: '2026-10-14',
  validUntil: null,
})
const body = () => ({ expectedRevision: '0', reason: 'تكليف العمل', entries: [entry()] })

describe('dated nursery staff assignment snapshots', () => {
  it('accepts an explicit empty replacement and keeps full bigint revisions as strings', () => {
    expect(
      updateStaffNurseryAssignmentsSchema.parse({
        ...body(),
        entries: [],
        expectedRevision: '9223372036854775807',
      }).expectedRevision,
    ).toBe('9223372036854775807')
  })
  it('requires actual calendar dates and an inclusive non-inverted interval', () => {
    const value = body()
    expect(updateStaffNurseryAssignmentsSchema.safeParse(value).success).toBe(true)
    for (const patch of [
      { validFrom: '2026-02-30' },
      { validFrom: '0000-01-01' },
      { validUntil: '2026-10-13' },
    ])
      expect(
        updateStaffNurseryAssignmentsSchema.safeParse({
          ...value,
          entries: [{ ...value.entries[0], ...patch }],
        }).success,
      ).toBe(false)
    expect(
      updateStaffNurseryAssignmentsSchema.safeParse({
        ...value,
        entries: [{ ...value.entries[0], validUntil: '2026-10-14' }],
      }).success,
    ).toBe(true)
  })
  it('rejects identity fields, blank reasons and noncanonical or overflow revisions', () => {
    for (const patch of [
      { role: 'super_admin' },
      { reason: '  ' },
      { expectedRevision: '00' },
      { expectedRevision: 1 },
      { expectedRevision: '9223372036854775808' },
    ])
      expect(updateStaffNurseryAssignmentsSchema.safeParse({ ...body(), ...patch }).success).toBe(
        false,
      )
    expect(
      updateStaffNurseryAssignmentsSchema.safeParse({
        ...body(),
        entries: [{ ...entry(), permissions: ['students.write'] }],
      }).success,
    ).toBe(false)
  })
  it('rejects duplicate assignments including differently cased UUIDs', () => {
    const value = body()
    const first = value.entries[0]!
    expect(
      updateStaffNurseryAssignmentsSchema.safeParse({
        ...value,
        entries: [first, { ...first, branchId: first.branchId.toUpperCase() }],
      }).success,
    ).toBe(false)
  })
  it('limits a replacement to the database ceiling of one hundred entries', () => {
    const entries = Array.from({ length: 101 }, entry)
    expect(
      updateStaffNurseryAssignmentsSchema.safeParse({ ...body(), entries: entries.slice(0, 100) })
        .success,
    ).toBe(true)
    expect(updateStaffNurseryAssignmentsSchema.safeParse({ ...body(), entries }).success).toBe(
      false,
    )
  })
})
