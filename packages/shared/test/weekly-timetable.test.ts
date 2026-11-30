import { expect, it } from 'vitest'
import {
  weeklyCreateSchema,
  weeklyDefinitionSchema,
  weeklyApplySchema,
  weeklyWeekApplySchema,
  notificationWeeklyPlanSchema,
} from '../src'
const id = '00000000-0000-4000-8000-000000000001'
const slot = { id, weekday: 1, title: 'حصة', teacherId: id, startTime: '09:00', endTime: '10:00' }
const definition = { title: 'أسبوعي', startsOn: '2030-01-01', endsOn: '2030-02-01', slots: [slot] }
it('bounds inclusive date ranges, weekly clock intervals and stable slot identities', () => {
  expect(weeklyDefinitionSchema.safeParse(definition).success).toBe(true)
  for (const patch of [
    { endsOn: '2029-12-31' },
    { endsOn: '2031-01-02' },
    { slots: [] },
    { slots: [slot, slot] },
    { slots: [{ ...slot, weekday: 7 }] },
    { slots: [{ ...slot, endTime: '08:00' }] },
    { slots: [{ ...slot, startTime: '9:00' }] },
  ])
    expect(weeklyDefinitionSchema.safeParse({ ...definition, ...patch }).success).toBe(false)
})
it('requires one explicit scope and keeps generated status out of draft inputs', () => {
  const value = { ...definition, branchId: id, targetKind: 'class', classId: id, groupId: null }
  expect(weeklyCreateSchema.safeParse(value).success).toBe(true)
  for (const patch of [{ groupId: id }, { classId: null }, { status: 'active' }])
    expect(weeklyCreateSchema.safeParse({ ...value, ...patch }).success).toBe(false)
})
it('requires version and preview hash and rejects duplicate week patches', () => {
  const value = { expectedRevision: '1', previewHash: 'a'.repeat(64), definition }
  expect(weeklyApplySchema.safeParse(value).success).toBe(true)
  expect(weeklyApplySchema.safeParse({ ...value, previewHash: 'old' }).success).toBe(false)
  expect(weeklyApplySchema.safeParse({ ...value, expectedRevision: '0' }).success).toBe(false)
  const patch = {
    id,
    expectedRevision: '1',
    title: 'بديل',
    teacherId: id,
    startsAt: '2030-01-07T08:00:00Z',
    endsAt: '2030-01-07T09:00:00Z',
    status: 'scheduled',
  }
  const week = {
    expectedRevision: '1',
    previewHash: 'a'.repeat(64),
    weekStart: '2030-01-05',
    changes: [patch],
  }
  expect(weeklyWeekApplySchema.safeParse(week).success).toBe(true)
  expect(weeklyWeekApplySchema.safeParse({ ...week, changes: [patch, patch] }).success).toBe(false)
})
it('keeps the own summary bounded and excludes raw staff and template data', () => {
  const value = {
    notificationId: id,
    planId: id,
    title: 'جدول',
    branchName: 'فرع',
    targetName: 'فصل',
    timezone: 'Africa/Cairo',
    weekOf: '2030-01-05',
    availableFrom: '2030-01-07',
    availableUntil: '2030-01-28',
    sessionCount: 4,
    removedCount: 0,
  }
  expect(notificationWeeklyPlanSchema.safeParse(value).success).toBe(true)
  for (const patch of [{ teacherId: id }, { slots: [slot] }, { sessionCount: -1 }])
    expect(notificationWeeklyPlanSchema.safeParse({ ...value, ...patch }).success).toBe(false)
})
