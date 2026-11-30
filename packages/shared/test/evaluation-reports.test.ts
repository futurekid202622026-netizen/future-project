import { it, expect } from 'vitest'
import {
  evaluationPublishSchema,
  evaluationReportSchema,
  notificationPreferencesSchema,
  notificationListQuerySchema,
} from '../src'
it('requires an exact reviewed draft and monotonic publication revision', () => {
  const body = {
    expectedFingerprint: 'a'.repeat(64),
    expectedPublishedReportId: null,
    expectedPublicationRevision: '0',
  }
  expect(evaluationPublishSchema.parse(body)).toEqual(body)
  for (const change of [
    { expectedPublicationRevision: '-1' },
    { expectedPublicationRevision: 1 },
    { expectedFingerprint: 'short' },
    { content: 'unreviewed' },
  ])
    expect(evaluationPublishSchema.safeParse({ ...body, ...change }).success).toBe(false)
})
it('bounds a reviewed family report and separates notification preferences', () => {
  expect(notificationListQuerySchema.parse({ kind: 'evaluations' }).kind).toBe('evaluations')
  expect(
    notificationPreferencesSchema.parse({
      siteRequests: true,
      homework: true,
      billing: true,
      meetings: true,
    }).evaluations,
  ).toBe(true)
  expect(
    evaluationReportSchema.safeParse({ createdBy: 'private', studentId: 'private' }).success,
  ).toBe(false)
})
