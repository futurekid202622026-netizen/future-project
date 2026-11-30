import { z } from 'zod'
import { uuidSchema } from './ids'
import type { StaffRole } from './roles'
import type { AttendanceCard } from './attendance-cards'

/** Staff badges are deliberately distinct from child attendance tokens. */
export const staffAttendanceTokenSchema = z
  .string()
  .regex(/^fk-staff-attendance:v1:[A-Za-z0-9_-]{43}$/)
export const staffAttendanceCardIssueSchema = z
  .object({ branchId: uuidSchema, expectedCardId: uuidSchema.nullable() })
  .strict()
export const staffAttendancePhotoSchema = z
  .object({ branchId: uuidSchema, photoFileId: uuidSchema.nullable() })
  .strict()
export const staffAttendanceCloseSessionSchema = z
  .object({
    branchId: uuidSchema,
    expectedSessionId: uuidSchema,
    reason: z.string().trim().min(5).max(1000),
  })
  .strict()
export const staffAttendanceScanSchema = z
  .object({
    token: staffAttendanceTokenSchema,
    source: z.enum(['qr', 'nfc', 'usb']),
    branchId: uuidSchema,
    direction: z.enum(['check_in', 'check_out']),
  })
  .strict()
export type StaffAttendanceCardMetadata = {
  userId: string
  userName: string
  role: StaffRole
  userStatus: 'active' | 'inactive'
  branchId: string
  branchName: string | null
  photoAvailable: boolean
  card: AttendanceCard | null
}
export type StaffAttendanceCardDirectoryUser = StaffAttendanceCardMetadata
export type StaffAttendanceCardIssue = { userId: string; card: AttendanceCard; token: string }
export type StaffAttendanceScanResult = {
  outcome: 'recorded' | 'already_recorded'
  workDate: string
  timezone: string
  userId: string
  userName: string
  branchId: string
  direction: 'check_in' | 'check_out'
  checkIn: string
  checkOut: string | null
}
export type StaffAttendanceMovement = {
  id: string
  userId: string
  userName: string
  branchId: string
  workDate: string
  direction: 'check_in' | 'check_out'
  recordedAt: string
  source: 'qr' | 'nfc' | 'usb' | 'review'
  reviewReason: string | null
  sessionId: string
}
export type StaffAttendanceOpenSession = {
  sessionId: string
  userId: string
  userName: string
  branchId: string
  workDate: string
  checkIn: string
}
export type StaffAttendanceOpenSessionPage = {
  items: StaffAttendanceOpenSession[]
  nextCursor: string | null
  timezone: string
}
