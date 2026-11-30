import { z } from 'zod'
import { guardianNurseryRightsRevisionSchema } from './guardian-nursery-rights'

export const submitNurseryHomeworkSchema = z
  .object({
    expectedRevision: guardianNurseryRightsRevisionSchema,
    answer: z.string().trim().min(1).max(5000),
  })
  .strict()

export const reviewNurseryHomeworkSchema = z
  .object({
    expectedRevision: guardianNurseryRightsRevisionSchema,
    decision: z.enum(['reviewed', 'returned']),
    feedback: z.string().trim().min(1).max(3000),
  })
  .strict()

export const submitNurseryHomeworkAttachmentSchema = submitNurseryHomeworkSchema.extend({
  answer: z.string().trim().max(5000).default(''),
})

export type NurseryHomeworkRow = {
  studentId: string
  studentName: string
  status: 'submitted' | 'reviewed' | 'returned'
  submittedAt: string
  late: boolean
}

export type NurseryHomeworkSubmission = NurseryHomeworkRow & {
  revision: string
  answer: string
  attachment: { scanStatus: 'pending' | 'clean' | 'infected' | 'failed' } | null
  feedback: string | null
  reviewedAt: string | null
}

export type NurseryHomeworkRosterRow =
  | NurseryHomeworkRow
  | (Pick<NurseryHomeworkRow, 'studentId' | 'studentName'> & {
      status: 'not_submitted'
      submittedAt: null
      late: false
    })

export type NurseryHomeworkRoster = { published: boolean; items: NurseryHomeworkRosterRow[] }
