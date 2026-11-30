import { z } from 'zod'
import { uuidSchema } from './ids'

export const attendanceTokenSchema = z.string().regex(/^fk-attendance:v1:[A-Za-z0-9_-]{43}$/)
export const attendanceCardIssueSchema = z
  .object({ expectedCardId: uuidSchema.nullable() })
  .strict()
export const attendanceScanSchema = z
  .object({
    token: attendanceTokenSchema,
    source: z.enum(['qr', 'nfc', 'usb']),
    classId: uuidSchema.optional(),
    branchId: uuidSchema.optional(),
  })
  .strict()
export type AttendanceCard = { id: string; issuedAt: string }
/** Card printing metadata is restricted to administrators and scoped branch managers. */
export type AttendanceCardMetadata = {
  studentId: string
  studentName: string
  branchId: string
  branchName: string | null
  classId: string | null
  className: string | null
  educationStageName: string | null
  photoAvailable: boolean
  card: AttendanceCard | null
}
export type AttendanceCardDirectoryStudent = Omit<AttendanceCardMetadata, 'photoAvailable'> & {
  studentStatus: 'active' | 'inactive' | 'withdrawn'
  classStatus: 'active' | 'inactive' | null
}
export type AttendanceCardIssue = { studentId: string; card: AttendanceCard; token: string }
export type AttendanceScanResult = {
  outcome: 'recorded' | 'already_recorded'
  date: string
  timezone: string
  studentId: string
  studentName: string
  classId: string
  className: string
  branchId: string
  attendance: {
    id: string
    status: 'present' | 'absent' | 'late'
    checkIn: string | null
    checkOut: string | null
  }
}
