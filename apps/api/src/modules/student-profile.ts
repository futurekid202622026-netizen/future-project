import type { FieldCipher, TenantTx } from '@fk/db'
import { canOperation, type Permission, type Role } from '@fk/shared'
import { oneOrNotFound } from '../http/kit'

export const BASE_COLUMNS = `s.id, s.branch_id AS "branchId", s.class_id AS "classId", s.name, s.dob, s.gender,
  s.address, s.photo_file_id AS "photoFileId", s.status, s.enrollment_date AS "enrollmentDate",
  s.withdrawn_on AS "withdrawnOn", s.created_at AS "createdAt",
  (SELECT c.name FROM classes c WHERE c.id = s.class_id) AS "className",
  (SELECT b.name FROM branches b WHERE b.id = s.branch_id) AS "branchName"`

export const SELECT_BASE = `SELECT ${BASE_COLUMNS} FROM students s WHERE s.id = $1 AND s.deleted_at IS NULL`

export const aad = {
  nationalId: (guardianId: string) => `guardian_identity.national_id:${guardianId}`,
  diseases: (studentId: string) => `student_health.diseases:${studentId}`,
  allergies: (studentId: string) => `student_health.allergies:${studentId}`,
  notes: (studentId: string) => `student_health.notes:${studentId}`,
}

/** The full file of a child; every section appears only if the caller's role may read it (row-level security decides). */
export async function loadStudentProfile(
  tx: TenantTx,
  cipher: FieldCipher,
  studentId: string,
  actor?: { role: Role; permissions: readonly Permission[] },
) {
  const allowed = (key: Permission) =>
    actor?.role !== 'custom_staff' || canOperation(actor.role, actor.permissions, key)
  const base = oneOrNotFound((await tx.query(SELECT_BASE, [studentId])).rows, 'Student')
  const guardians = allowed('students.guardians.read')
    ? (
        await tx.query(
          `SELECT g.id, g.name, g.phone_e164 AS phone, g.email, g.job, g.qualification,
              sg.relation, sg.is_primary AS "isPrimary", sg.can_pickup AS "canPickup",
              CASE WHEN app.guardian_nursery_rights_read(sg.student_id, sg.guardian_id)
                THEN app.guardian_nursery_pickup(sg.student_id, sg.guardian_id) ELSE NULL END AS "effectiveCanPickup",
              (g.user_id IS NOT NULL) AS "hasPortalAccount",
              EXISTS (SELECT 1 FROM guardian_identity gi
                       WHERE gi.guardian_id = g.id AND gi.national_id_encrypted IS NOT NULL) AS "hasNationalId"
         FROM student_guardians sg JOIN guardians g ON g.id = sg.guardian_id
        WHERE sg.student_id = $1 AND sg.active
        ORDER BY sg.is_primary DESC, g.name`,
          [studentId],
        )
      ).rows
    : []
  const healthRow = allowed('students.health.read')
    ? (
        await tx.query<{ d: string | null; a: string | null; n: string | null }>(
          `SELECT diseases_encrypted AS d, allergies_encrypted AS a, notes_encrypted AS n
         FROM student_health WHERE student_id = $1`,
          [studentId],
        )
      ).rows[0]
    : undefined
  const enrollmentRow = allowed('students.enrollment.read')
    ? (
        await tx.query(
          `SELECT consent_at AS "consentAt", fee_cycle AS "feeCycle", shift,
              monthly_fee_minor AS "monthlyFeeMinor", annual_fee_minor AS "annualFeeMinor",
              currency, delivery_method AS "deliveryMethod",
              birth_certificate_received AS "birthCertificateReceived",
              birth_certificate_file_id AS "birthCertificateFileId",
              received_uniform AS "receivedUniform", received_books AS "receivedBooks",
              enrollment_payment_method AS "enrollmentPaymentMethod",
              payment_receipt_file_id AS "paymentReceiptFileId"
         FROM student_enrollment WHERE student_id = $1`,
          [studentId],
        )
      ).rows[0]
    : undefined
  const pickups = allowed('students.pickup.read')
    ? (
        await tx.query(
          `SELECT id, name, relation, phone_e164 AS phone FROM pickup_authorizations
        WHERE student_id = $1 AND deleted_at IS NULL ORDER BY created_at, id`,
          [studentId],
        )
      ).rows
    : []
  return {
    ...base,
    guardians,
    health: healthRow
      ? {
          diseases: healthRow.d ? cipher.decrypt(healthRow.d, aad.diseases(studentId)) : '',
          allergies: healthRow.a ? cipher.decrypt(healthRow.a, aad.allergies(studentId)) : '',
          notes: healthRow.n ? cipher.decrypt(healthRow.n, aad.notes(studentId)) : '',
        }
      : null,
    enrollment: enrollmentRow
      ? {
          ...enrollmentRow,
          ...(!allowed('students.documents.read')
            ? { birthCertificateReceived: null, birthCertificateFileId: null }
            : {}),
          ...(!allowed('finance.receipts') ? { paymentReceiptFileId: null } : {}),
        }
      : null,
    pickups,
  }
}
