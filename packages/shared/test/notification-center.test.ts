import { describe, expect, it } from 'vitest'
import {
  billingNotificationContactSchema,
  notificationListQuerySchema,
  notificationPreferencesSchema,
  notificationReceiptSchema,
  notificationMeetingSchema,
  notificationRegistrationSchema,
  notificationScheduleSchema,
} from '../src'
describe('notification input contracts', () => {
  it('separates waiting registration from actual group assignment and rejects financial additions', () => {
    const id = '00000000-0000-4000-8000-000000000001',
      value = {
        notificationId: id,
        enrollmentId: id,
        learnerName: 'Learner',
        serviceName: 'Course',
        branchName: 'Branch',
        status: 'waiting_group',
        groupName: null,
        deliveryMode: null,
        startsOn: '2026-11-01',
        endsOn: null,
        confirmedAt: '2026-11-01T08:00:00Z',
        assignedAt: null,
      }
    expect(notificationRegistrationSchema.safeParse(value).success).toBe(true)
    expect(notificationListQuerySchema.parse({ kind: 'registrations' }).kind).toBe('registrations')
    for (const patch of [
      { groupName: 'Source pricing group' },
      { amountMinor: 10000 },
      { status: 'assigned' },
      { status: 'waiting_group', deliveryMode: 'online' },
    ])
      expect(notificationRegistrationSchema.safeParse({ ...value, ...patch }).success).toBe(false)
  })
  it('keeps meeting preferences backwards compatible and cancels joining details explicitly', () => {
    expect(
      notificationPreferencesSchema.parse({ siteRequests: true, homework: true, billing: true })
        .meetings,
    ).toBe(true)
    expect(notificationListQuerySchema.parse({ kind: 'meetings' }).kind).toBe('meetings')
    const id = '00000000-0000-4000-8000-000000000001'
    const meeting = {
      notificationId: id,
      meetingId: id,
      title: 'Meeting',
      branchName: 'Branch',
      startsAt: '2026-11-03T09:00:00Z',
      status: 'cancelled',
      meetingUrl: null,
      notes: '',
    }
    expect(notificationMeetingSchema.safeParse(meeting).success).toBe(true)
    expect(
      notificationMeetingSchema.safeParse({
        ...meeting,
        status: 'scheduled',
        meetingUrl: 'HTTPS://example.test/room',
      }).success,
    ).toBe(true)
    for (const patch of [
      { meetingUrl: 'https://example.test/private-room' },
      { notes: 'Old notes' },
      { status: 'scheduled', meetingUrl: 'javascript:alert(1)' },
    ])
      expect(notificationMeetingSchema.safeParse({ ...meeting, ...patch }).success).toBe(false)
  })
  it('rejects private ledger additions and invalid amounts in a guardian receipt', () => {
    const id = '00000000-0000-4000-8000-000000000001'
    const receipt = {
      notificationId: id,
      receiptId: id,
      organizationName: 'Nursery',
      branchName: 'Branch',
      studentName: 'Child',
      paidAt: '2026-10-31T08:00:00Z',
      checkedAt: '2026-10-31T09:00:00Z',
      amountMinor: '10000',
      reversedMinor: '2000',
      netMinor: '8000',
      currency: 'EGP',
      method: 'cash',
    }
    expect(notificationReceiptSchema.safeParse(receipt).success).toBe(true)
    for (const patch of [
      { note: 'private' },
      { accountId: id },
      { netMinor: '-1' },
      { amountMinor: '0' },
    ])
      expect(notificationReceiptSchema.safeParse({ ...receipt, ...patch }).success).toBe(false)
  })
  it('bounds lists and refuses recipient impersonation fields', () => {
    expect(notificationListQuerySchema.parse({})).toEqual({ unread: 'false', limit: 20 })
    for (const input of [
      { limit: 51 },
      { limit: 0 },
      { unread: 'yes' },
      { kind: 'private' },
      { userId: 'x' },
    ])
      expect(notificationListQuerySchema.safeParse(input).success).toBe(false)
  })
  it('requires explicit bounded reminder settings and an exact revision', () => {
    const value = {
      billingReminders: false,
      daysBefore: 3,
      overdueDays: 7,
      homeworkReminders: false,
      homeworkHours: 24,
      meetingReminders: false,
      meetingHours: 24,
      sessionReminders: false,
      sessionHours: 24,
      sendHour: 9,
      expectedRevision: '0',
    }
    expect(notificationScheduleSchema.safeParse(value).success).toBe(true)
    for (const patch of [
      { sendHour: 24 },
      { daysBefore: 0 },
      { homeworkHours: 169 },
      { meetingHours: 0 },
      { sessionHours: 169 },
      { expectedRevision: '-1' },
      { email: true },
    ])
      expect(notificationScheduleSchema.safeParse({ ...value, ...patch }).success).toBe(false)
  })
  it('supports explicit removal of a billing contact without inventing a default recipient', () => {
    expect(
      billingNotificationContactSchema.parse({ guardianId: null, expectedRevision: '0' })
        .guardianId,
    ).toBeNull()
    expect(billingNotificationContactSchema.safeParse({ expectedRevision: '0' }).success).toBe(
      false,
    )
  })
  it('keeps personal preferences to in-app categories without a caller-selected user', () => {
    const prefs = { siteRequests: true, homework: true, billing: false }
    expect(notificationPreferencesSchema.safeParse(prefs).success).toBe(true)
    expect(notificationPreferencesSchema.safeParse({ ...prefs, userId: 'x' }).success).toBe(false)
  })
})
