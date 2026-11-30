import type { Database } from './database'
import { withTenant } from './tenant'

/** Counts only. No objects or ledger records are deleted without an institution policy. */
export async function maintenanceStatus(db: Database, orgId: string) {
  return withTenant(
    db,
    {
      orgId,
      userId: null,
      role: 'super_admin',
      branchIds: [],
      classIds: [],
      studentIds: [],
    },
    async (tx) => {
      const defaults = (
        await tx.query<{
          studentAttendance: number
          staffAttendance: number
          auditLogs: number
          notifications: number
        }>(`SELECT
      (SELECT count(*)::int FROM student_attendance WHERE tableoid = 'student_attendance_default'::regclass) AS "studentAttendance",
      (SELECT count(*)::int FROM staff_attendance WHERE tableoid = 'staff_attendance_default'::regclass) AS "staffAttendance",
      (SELECT count(*)::int FROM audit_logs WHERE tableoid = 'audit_logs_default'::regclass) AS "auditLogs",
      (SELECT count(*)::int FROM notifications WHERE tableoid = 'notifications_default'::regclass) AS notifications`)
      ).rows[0]!
      const lifecycle = (
        await tx.query<{
          deletedFilesRetained: number
          pendingScans: number
          failedScans: number
          expiredSessions: number
          expiredAccountLinks: number
        }>(`SELECT
      (SELECT count(*)::int FROM files WHERE deleted_at IS NOT NULL) AS "deletedFilesRetained",
      (SELECT count(*)::int FROM files WHERE deleted_at IS NULL AND scan_status = 'pending') AS "pendingScans",
      (SELECT count(*)::int FROM files WHERE deleted_at IS NULL AND scan_status = 'failed') AS "failedScans",
      (SELECT count(*)::int FROM sessions WHERE expires_at <= now()) AS "expiredSessions",
      (SELECT count(*)::int FROM auth_tokens WHERE expires_at <= now()) AS "expiredAccountLinks"`)
      ).rows[0]!
      return { defaultPartitionRows: defaults, lifecycle, deletionEnabled: false }
    },
    { readOnly: true },
  )
}
