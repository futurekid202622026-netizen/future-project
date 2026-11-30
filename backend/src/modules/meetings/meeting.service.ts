import { z } from 'zod'
import mongoose from 'mongoose'
import { Meeting, MEETING_AUDIENCES } from './meeting.model.js'
import { Branch } from '../branches/branch.model.js'
import { Student } from '../students/student.model.js'
import { User } from '../users/user.model.js'
import type { AuthUser } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'

const optionalUrl = z
  .string()
  .trim()
  .optional()
  .default('')
  .refine(
    (v) => !v || /^https?:\/\//i.test(v),
    'رابط الاجتماع غير صالح',
  )

export const createMeetingSchema = z.object({
  branchId: z.string().min(1),
  title: z.string().min(2),
  audience: z.enum(MEETING_AUDIENCES).default('both'),
  meetingUrl: optionalUrl,
  startsAt: z.coerce.date(),
  notes: z.string().optional().default(''),
})

export const updateMeetingSchema = createMeetingSchema.partial()

export type MeetingDto = {
  id: string
  branchId: string
  branchName: string | null
  title: string
  audience: (typeof MEETING_AUDIENCES)[number]
  meetingUrl: string
  startsAt: string
  notes: string
  createdBy: string
  createdByName: string | null
  createdAt: string
}

function assertObjectId(id: string, field: string) {
  if (!mongoose.Types.ObjectId.isValid(id)) throw new HttpError(400, `Invalid ${field}`)
  return id
}

function resolveBranchScope(actor: AuthUser, requested?: string | null) {
  if (actor.role === 'super_admin') return requested ?? null
  if (!actor.branchId) throw new HttpError(403, 'No branch assigned')
  if (requested && requested !== actor.branchId) {
    throw new HttpError(403, 'Insufficient permissions')
  }
  return actor.branchId
}

function assertManager(actor: AuthUser) {
  if (actor.role !== 'super_admin' && actor.role !== 'branch_manager') {
    throw new HttpError(403, 'Insufficient permissions')
  }
}

async function toDto(doc: {
  _id: { toString(): string }
  branchId: { toString(): string }
  title: string
  audience: (typeof MEETING_AUDIENCES)[number]
  meetingUrl?: string | null
  startsAt: Date
  notes?: string | null
  createdBy: { toString(): string }
  createdAt?: Date
}): Promise<MeetingDto> {
  const [branch, creator] = await Promise.all([
    Branch.findById(doc.branchId).select('name nameEn'),
    User.findById(doc.createdBy).select('name'),
  ])
  return {
    id: doc._id.toString(),
    branchId: doc.branchId.toString(),
    branchName: branch?.name ?? null,
    title: doc.title,
    audience: doc.audience,
    meetingUrl: doc.meetingUrl ?? '',
    startsAt: doc.startsAt.toISOString(),
    notes: doc.notes ?? '',
    createdBy: doc.createdBy.toString(),
    createdByName: creator?.name ?? null,
    createdAt: (doc.createdAt ?? new Date()).toISOString(),
  }
}

export async function listMeetings(actor: AuthUser, branchId?: string | null) {
  const scope = resolveBranchScope(actor, branchId)
  const filter: Record<string, unknown> = {}
  if (scope) filter.branchId = scope
  if (actor.role === 'teacher') {
    filter.audience = { $in: ['teachers', 'both'] }
  }
  const rows = await Meeting.find(filter).sort({ startsAt: -1 })
  return Promise.all(rows.map(toDto))
}

export async function listParentMeetings(actor: AuthUser) {
  if (actor.role !== 'parent') throw new HttpError(403, 'Parents only')
  const parent = await User.findById(actor.id).select('linkedStudentIds')
  if (!parent) throw new HttpError(404, 'User not found')
  const students = await Student.find({
    _id: { $in: parent.linkedStudentIds ?? [] },
    status: 'active',
  }).select('branchId')
  const branchIds = [...new Set(students.map((s) => s.branchId.toString()))]
  if (branchIds.length === 0) return []
  const rows = await Meeting.find({
    branchId: { $in: branchIds },
    audience: { $in: ['parents', 'both'] },
  }).sort({ startsAt: -1 })
  return Promise.all(rows.map(toDto))
}

export async function createMeeting(
  actor: AuthUser,
  input: z.infer<typeof createMeetingSchema>,
) {
  assertManager(actor)
  const branchId = resolveBranchScope(actor, input.branchId)
  if (!branchId) throw new HttpError(400, 'branchId is required')
  assertObjectId(branchId, 'branchId')
  const branch = await Branch.findById(branchId)
  if (!branch || branch.status !== 'active') {
    throw new HttpError(400, 'Branch not found or inactive')
  }
  const row = await Meeting.create({
    branchId,
    title: input.title.trim(),
    audience: input.audience,
    meetingUrl: input.meetingUrl ?? '',
    startsAt: input.startsAt,
    notes: input.notes ?? '',
    createdBy: actor.id,
  })
  return toDto(row)
}

export async function updateMeeting(
  actor: AuthUser,
  id: string,
  input: z.infer<typeof updateMeetingSchema>,
) {
  assertManager(actor)
  assertObjectId(id, 'id')
  const row = await Meeting.findById(id)
  if (!row) throw new HttpError(404, 'Meeting not found')
  resolveBranchScope(actor, row.branchId.toString())
  if (input.branchId !== undefined) {
    const branchId = resolveBranchScope(actor, input.branchId)
    if (!branchId) throw new HttpError(400, 'branchId is required')
    row.branchId = new mongoose.Types.ObjectId(branchId) as typeof row.branchId
  }
  if (input.title !== undefined) row.title = input.title.trim()
  if (input.audience !== undefined) row.audience = input.audience
  if (input.meetingUrl !== undefined) row.meetingUrl = input.meetingUrl
  if (input.startsAt !== undefined) row.startsAt = input.startsAt
  if (input.notes !== undefined) row.notes = input.notes
  await row.save()
  return toDto(row)
}

export async function deleteMeeting(actor: AuthUser, id: string) {
  assertManager(actor)
  assertObjectId(id, 'id')
  const row = await Meeting.findById(id)
  if (!row) throw new HttpError(404, 'Meeting not found')
  resolveBranchScope(actor, row.branchId.toString())
  await row.deleteOne()
  return { id }
}
