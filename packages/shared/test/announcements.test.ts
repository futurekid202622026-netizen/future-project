import { describe, it, expect } from 'vitest'
import {
  announcementDraftSchema,
  announcementEditSchema,
  announcementTransitionSchema,
  notificationAnnouncementSchema,
} from '../src'
const id = '00000000-0000-4000-8000-000000000001'
const draft = {
  branchId: id,
  targetKind: 'branch',
  classId: null,
  groupId: null,
  audience: 'parents',
  title: ' إعلان ',
  body: ' نص ',
}
describe('announcement review contracts', () => {
  it('accepts plain text and explicit scope only, trims text and bounds its length', () => {
    expect(announcementDraftSchema.parse(draft).title).toBe('إعلان')
    for (const patch of [
      { title: ' ' },
      { body: 'x'.repeat(5001) },
      { title: 'x'.repeat(201) },
      { classId: id },
      { targetKind: 'class' },
      { audience: 'all' },
      { recipientIds: [id] },
      { status: 'published' },
    ])
      expect(announcementDraftSchema.safeParse({ ...draft, ...patch }).success).toBe(false)
    expect(
      announcementDraftSchema.safeParse({ ...draft, targetKind: 'group', groupId: id }).success,
    ).toBe(true)
  })
  it('requires a reviewed revision and rejects publication with inline content', () => {
    expect(announcementEditSchema.safeParse({ ...draft, expectedRevision: '1' }).success).toBe(true)
    for (const value of [
      {},
      { expectedRevision: '0' },
      { expectedRevision: '1', title: 'Changed' },
    ])
      expect(announcementTransitionSchema.safeParse(value).success).toBe(false)
    const detail = {
      notificationId: id,
      announcementId: id,
      title: 'A',
      body: 'B',
      branchName: 'Branch',
      targetKind: 'branch',
      targetName: 'Branch',
      publishedAt: '2026-11-01T09:00:00Z',
    }
    expect(notificationAnnouncementSchema.safeParse(detail).success).toBe(true)
    expect(notificationAnnouncementSchema.safeParse({ ...detail, createdBy: id }).success).toBe(
      false,
    )
  })
})
