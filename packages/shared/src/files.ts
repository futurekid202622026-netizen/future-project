import { z } from 'zod'
import { uuidSchema } from './ids'
import type { Permission, Role } from './roles'
import { canOperation } from './permissions'
import { canFinanceOperation } from './finance-capabilities'

export const FILE_PURPOSES = [
  'student_photo',
  'staff_photo',
  'guardian_id',
  'birth_certificate',
  'payment_receipt',
  'expense_attachment',
  'lms_lesson',
  'lms_textbook',
] as const
export type FilePurpose = (typeof FILE_PURPOSES)[number]

export function canCustomFilePurpose(
  me: { role: Role; permissions: readonly Permission[]; scopeMode?: string | null },
  purpose: FilePurpose,
  writing = false,
): boolean {
  if (purpose === 'staff_photo') return false
  if (
    me.role !== 'custom_staff' ||
    !canOperation(me.role, me.permissions, 'files.read') ||
    (writing &&
      (!canOperation(me.role, me.permissions, 'files.write') || me.scopeMode !== 'branches'))
  )
    return false
  if (purpose === 'payment_receipt')
    return (
      canFinanceOperation(me, 'finance.receipts') &&
      (!writing || canFinanceOperation(me, 'finance.collect'))
    )
  if (purpose === 'expense_attachment') return canFinanceOperation(me, 'finance.expenses')
  const capability: Record<
    Exclude<FilePurpose, 'payment_receipt' | 'expense_attachment' | 'staff_photo'>,
    Permission
  > = {
    student_photo: 'students.read',
    guardian_id: 'students.identity.read',
    birth_certificate: 'students.documents.read',
    lms_lesson: 'lms.read',
    lms_textbook: 'lms.read',
  }
  const read = capability[purpose]
  return (
    canOperation(me.role, me.permissions, read) &&
    (!writing ||
      canOperation(me.role, me.permissions, read.replace(/\.read$/, '.write') as Permission))
  )
}

export const SCAN_STATUSES = ['pending', 'clean', 'infected', 'failed'] as const

/** Who may upload each kind of file. Row-level security checks the branch; this adds the "why". */
export const PURPOSE_ROLES: Record<FilePurpose, readonly Role[]> = {
  student_photo: ['super_admin', 'branch_manager'],
  staff_photo: ['super_admin', 'branch_manager'],
  guardian_id: ['super_admin', 'branch_manager'],
  birth_certificate: ['super_admin', 'branch_manager'],
  payment_receipt: ['super_admin', 'branch_manager', 'accountant'],
  expense_attachment: ['super_admin', 'branch_manager', 'accountant'],
  lms_lesson: ['super_admin', 'branch_manager', 'teacher'],
  lms_textbook: ['super_admin', 'branch_manager', 'teacher'],
}

/** Photos are images; everything else may also be a scanned PDF. */
export const HOMEWORK_ATTACHMENT_MIMES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const
export const HOMEWORK_ATTACHMENT_ACCEPT = HOMEWORK_ATTACHMENT_MIMES.join(',')

export const PURPOSE_MIMES: Record<FilePurpose, readonly string[]> = {
  student_photo: ['image/jpeg', 'image/png', 'image/webp'],
  staff_photo: ['image/jpeg', 'image/png', 'image/webp'],
  guardian_id: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
  birth_certificate: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
  payment_receipt: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
  expense_attachment: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
  lms_lesson: HOMEWORK_ATTACHMENT_MIMES,
  lms_textbook: ['application/pdf'],
}

/** Documents about identity and money: opening one is itself recorded in the audit log. */
export const SENSITIVE_PURPOSES: readonly FilePurpose[] = [
  'guardian_id',
  'birth_certificate',
  'payment_receipt',
]

export const uploadFieldsSchema = z
  .object({ purpose: z.enum(FILE_PURPOSES), branchId: uuidSchema })
  .strict()

/** How long a contract link stays valid. Short by default; managers can extend up to two weeks. */
export const shareLinkCreateSchema = z
  .object({ ttlDays: z.number().int().min(1).max(14).default(7) })
  .strict()
