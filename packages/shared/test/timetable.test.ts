import { it, expect } from 'vitest'
import {
  timetableDraftSchema,
  timetableEditSchema,
  timetableTransitionSchema,
  timetablePublicSchema,
} from '../src'
const id = '00000000-0000-4000-8000-000000000001'
const value = {
  branchId: id,
  targetKind: 'class',
  classId: id,
  groupId: null,
  teacherId: id,
  title: 'حصة',
  startsAt: '2030-01-01T08:00:00+02:00',
  endsAt: '2030-01-01T09:00:00+02:00',
}
it('requires a teacher, one scope and absolute instants with a bounded positive duration', () => {
  expect(timetableDraftSchema.safeParse(value).success).toBe(true)
  for (const extra of [
    { groupId: id },
    { classId: null },
    { teacherId: '' },
    { endsAt: value.startsAt },
    { endsAt: '2030-01-03T09:00:00Z' },
    { startsAt: '2030-01-01T08:00' },
    { title: ' ' },
    { status: 'scheduled' },
  ])
    expect(timetableDraftSchema.safeParse({ ...value, ...extra }).success).toBe(false)
})
it('requires revision-based changes and keeps unreviewed content out of publish requests', () => {
  expect(timetableEditSchema.safeParse({ ...value, expectedRevision: '1' }).success).toBe(true)
  expect(timetableEditSchema.safeParse({ ...value, expectedRevision: '0' }).success).toBe(false)
  expect(
    timetableTransitionSchema.safeParse({ expectedRevision: '1', startsAt: value.startsAt })
      .success,
  ).toBe(false)
})
it('keeps raw staff identifiers and revision history out of family projections', () => {
  const projection = {
    id,
    title: 'حصة',
    status: 'scheduled',
    branchName: 'الفرع',
    targetKind: 'class',
    targetName: 'KG1',
    teacherName: 'مدرس',
    startsAt: value.startsAt,
    endsAt: value.endsAt,
    previousStartsAt: null,
    previousEndsAt: null,
  }
  expect(timetablePublicSchema.safeParse(projection).success).toBe(true)
  for (const extra of [{ teacherId: id }, { createdBy: id }, { history: [] }, { status: 'draft' }])
    expect(timetablePublicSchema.safeParse({ ...projection, ...extra }).success).toBe(false)
})
