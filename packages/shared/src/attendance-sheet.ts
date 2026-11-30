import type { AttendanceStatus } from './attendance'

/** A scoped monthly register. A missing day is unrecorded, never an absence. */
export type AttendanceMonthSheet = {
  generatedAt: string
  organizationName: string
  month: string
  days: number
  class: { id: string; name: string; branchId: string; branchName: string }
  totals: { students: number; present: number; absent: number; late: number; unrecorded: number }
  rows: {
    studentId: string
    studentName: string
    days: (AttendanceStatus | null)[]
    present: number
    absent: number
    late: number
    unrecorded: number
  }[]
}
