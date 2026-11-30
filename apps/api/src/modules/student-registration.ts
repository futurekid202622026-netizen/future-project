import type { FieldCipher, TenantTx } from '@fk/db'
import type {
  createStudentSchema,
  healthSchema,
  studentRegistrationDetailsSchema,
} from '@fk/shared'
import { enrollmentSchema, moneySchema } from '@fk/shared'
import type { z } from 'zod'
import { assertOperation } from '../auth/custom-access'
import type { Auth } from '../auth/middleware'
import { conflictError, invalidError, orNull } from '../http/kit'
import { aad } from './student-profile'

export const enrollmentUpdateSchema = enrollmentSchema.extend({
  birthCertificateReceived: enrollmentSchema.shape.birthCertificateReceived.unwrap().optional(),
  monthlyFeeMinor: moneySchema.optional(),
  annualFeeMinor: moneySchema.optional(),
})

export function assertInitialEnrollmentFees(auth: Auth, value: z.infer<typeof enrollmentSchema>) {
  if (
    value.feeCycle ||
    value.monthlyFeeMinor ||
    value.annualFeeMinor ||
    value.enrollmentPaymentMethod
  )
    assertOperation(auth, 'students.enrollment.fees')
}

type GuardianInput = z.infer<typeof createStudentSchema>['guardians'][number]
type RegistrationDetails = z.infer<typeof studentRegistrationDetailsSchema>
const sealOrNull = (cipher: FieldCipher, value: string, context: string) =>
  value.trim() === '' ? null : cipher.encrypt(value.trim(), context)

/** Both legacy registration and canonical admission share the same encrypted care writers. */
export function studentRegistrationWriter(cipher: FieldCipher) {
  async function writeHealth(
    tx: TenantTx,
    orgId: string,
    studentId: string,
    value: z.infer<typeof healthSchema>,
    expectedRevision = 'missing',
  ) {
    const values = [
      orgId,
      studentId,
      sealOrNull(cipher, value.diseases, aad.diseases(studentId)),
      sealOrNull(cipher, value.allergies, aad.allergies(studentId)),
      sealOrNull(cipher, value.notes, aad.notes(studentId)),
    ]
    const result = await tx.query<{ revision: string }>(
      expectedRevision !== 'missing'
        ? `UPDATE student_health SET diseases_encrypted = $3, allergies_encrypted = $4, notes_encrypted = $5
             WHERE organization_id = $1::uuid AND student_id = $2 AND revision::text = $6 RETURNING revision::text`
        : `INSERT INTO student_health (organization_id, student_id, diseases_encrypted, allergies_encrypted, notes_encrypted)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (student_id) DO NOTHING RETURNING revision::text`,
      expectedRevision !== 'missing' ? [...values, expectedRevision] : values,
    )
    if (result.rowCount === 0)
      throw conflictError('This health record changed; reload before saving')
    return result.rows[0]!.revision
  }

  async function writeEnrollment(
    tx: TenantTx,
    orgId: string,
    studentId: string,
    value: z.infer<typeof enrollmentUpdateSchema>,
    documents = true,
    receipts = true,
  ) {
    await tx.query(
      `INSERT INTO student_enrollment
         (organization_id, student_id, consent_at, fee_cycle, shift, monthly_fee_minor, annual_fee_minor,
          delivery_method, birth_certificate_received, birth_certificate_file_id, received_uniform,
          received_books, enrollment_payment_method, payment_receipt_file_id)
       VALUES ($1, $2, CASE WHEN $3::boolean THEN now() END, $4, $5, coalesce($6::bigint, 0), coalesce($7::bigint, 0), $8, $9, $10, $11, $12, $13, $14)
       ON CONFLICT (student_id) DO UPDATE SET
         consent_at = coalesce(student_enrollment.consent_at, EXCLUDED.consent_at),
         fee_cycle = CASE WHEN $17 THEN EXCLUDED.fee_cycle ELSE student_enrollment.fee_cycle END,
         shift = EXCLUDED.shift,
         monthly_fee_minor = coalesce($6, student_enrollment.monthly_fee_minor),
         annual_fee_minor = coalesce($7, student_enrollment.annual_fee_minor),
         delivery_method = EXCLUDED.delivery_method,
         birth_certificate_received = CASE WHEN $15 THEN EXCLUDED.birth_certificate_received ELSE student_enrollment.birth_certificate_received END,
         birth_certificate_file_id = CASE WHEN $15 THEN EXCLUDED.birth_certificate_file_id ELSE student_enrollment.birth_certificate_file_id END,
         received_uniform = EXCLUDED.received_uniform, received_books = EXCLUDED.received_books,
         enrollment_payment_method = CASE WHEN $18 THEN EXCLUDED.enrollment_payment_method ELSE student_enrollment.enrollment_payment_method END,
         payment_receipt_file_id = CASE WHEN $16 THEN EXCLUDED.payment_receipt_file_id ELSE student_enrollment.payment_receipt_file_id END`,
      [
        orgId,
        studentId,
        value.consent,
        orNull(value.feeCycle),
        orNull(value.shift),
        orNull(value.monthlyFeeMinor),
        orNull(value.annualFeeMinor),
        orNull(value.deliveryMethod),
        value.birthCertificateReceived ?? false,
        orNull(value.birthCertificateFileId),
        value.receivedUniform,
        value.receivedBooks,
        orNull(value.enrollmentPaymentMethod),
        orNull(value.paymentReceiptFileId),
        documents,
        receipts,
        value.feeCycle !== undefined,
        value.enrollmentPaymentMethod !== undefined,
      ],
    )
  }

  /** Siblings reuse a visible guardian with this normalized phone. */
  async function upsertGuardian(
    tx: TenantTx,
    orgId: string,
    input: GuardianInput,
  ): Promise<string> {
    await tx.query(
      `INSERT INTO guardians (organization_id, name, phone_e164, email, job, qualification)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (organization_id, phone_e164) WHERE deleted_at IS NULL DO NOTHING`,
      [orgId, input.name, input.phone, orNull(input.email), input.job, input.qualification],
    )
    const guardian = (
      await tx.query<{ id: string }>(
        'SELECT id FROM guardians WHERE phone_e164 = $1 AND deleted_at IS NULL',
        [input.phone],
      )
    ).rows[0]
    if (!guardian)
      throw conflictError(
        'This phone number is already registered to a family in another branch. Ask a super admin to link them.',
      )
    return guardian.id
  }

  async function saveGuardianIdentity(
    tx: TenantTx,
    orgId: string,
    guardianId: string,
    input: GuardianInput,
  ) {
    if (input.nationalId)
      await tx.query(
        `INSERT INTO guardian_identity (organization_id, guardian_id, national_id_encrypted)
       VALUES ($1, $2, $3)
       ON CONFLICT (guardian_id) DO UPDATE SET national_id_encrypted = EXCLUDED.national_id_encrypted`,
        [orgId, guardianId, cipher.encrypt(input.nationalId, aad.nationalId(guardianId))],
      )
  }

  async function linkGuardianTo(
    tx: TenantTx,
    orgId: string,
    studentId: string,
    guardianId: string,
    input: Pick<GuardianInput, 'relation' | 'isPrimary' | 'canPickup'>,
  ) {
    if (input.isPrimary)
      await tx.query(
        `UPDATE student_guardians SET is_primary = false WHERE student_id = $1 AND is_primary AND guardian_id <> $2`,
        [studentId, guardianId],
      )
    await tx.query(
      `INSERT INTO student_guardians (organization_id, student_id, guardian_id, relation, is_primary, can_pickup)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (student_id, guardian_id) DO UPDATE SET
         relation = EXCLUDED.relation, is_primary = EXCLUDED.is_primary, can_pickup = EXCLUDED.can_pickup,
         active = true, ended_at = NULL, ended_reason = NULL`,
      [orgId, studentId, guardianId, input.relation, input.isPrimary, input.canPickup],
    )
  }

  async function assertClassFits(
    tx: TenantTx,
    classId: string | null | undefined,
    branchId: string,
  ) {
    if (!classId) return
    const ok = await tx.query(
      `SELECT 1 FROM classes WHERE id = $1 AND branch_id = $2 AND status = 'active' AND deleted_at IS NULL`,
      [classId, branchId],
    )
    if (ok.rowCount === 0)
      throw invalidError('Class not found, inactive, or in another branch', 'classId')
  }

  async function assertPhoto(tx: TenantTx, fileId: string | null | undefined, branchId: string) {
    if (!fileId) return
    const ok = await tx.query(
      `SELECT 1 FROM files WHERE id = $1 AND purpose = 'student_photo' AND branch_id = $2 AND deleted_at IS NULL`,
      [fileId, branchId],
    )
    if (ok.rowCount === 0) throw invalidError('Photo not found', 'photoFileId')
  }

  async function writeRegistrationDetails(
    tx: TenantTx,
    orgId: string,
    studentId: string,
    value: RegistrationDetails,
  ) {
    await writeEnrollment(tx, orgId, studentId, value.enrollment)
    if (value.health) await writeHealth(tx, orgId, studentId, value.health)
    const hasPrimary = value.guardians.some((guardian) => guardian.isPrimary)
    for (const [index, guardian] of value.guardians.entries()) {
      const guardianId = await upsertGuardian(tx, orgId, guardian)
      await linkGuardianTo(tx, orgId, studentId, guardianId, {
        relation: guardian.relation,
        isPrimary: hasPrimary ? guardian.isPrimary : index === 0,
        canPickup: guardian.canPickup,
      })
      await saveGuardianIdentity(tx, orgId, guardianId, guardian)
    }
    for (const pickup of value.pickups) {
      await tx.query(
        `INSERT INTO pickup_authorizations (organization_id, student_id, name, relation, phone_e164)
         VALUES ($1, $2, $3, $4, $5)`,
        [orgId, studentId, pickup.name, pickup.relation, orNull(pickup.phone)],
      )
    }
  }
  return {
    writeHealth,
    writeEnrollment,
    upsertGuardian,
    saveGuardianIdentity,
    linkGuardianTo,
    assertClassFits,
    assertPhoto,
    writeRegistrationDetails,
  }
}
