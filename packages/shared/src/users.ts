import { z } from 'zod'
import { passwordSchema } from './auth'
import {
  atLeastOne,
  dateSchema,
  emailSchema,
  editRevisionSchema,
  moneySchema,
  nameSchema,
  phoneSchema,
  searchSchema,
  statusSchema,
} from './common'
import { uuidSchema } from './ids'
import { cursorPageQuerySchema } from './pagination'
import { PERMISSIONS, STAFF_ROLES } from './roles'

const branchIds = z.array(uuidSchema).max(50)
const classIds = z.array(uuidSchema).max(500)

export const createUserSchema = z
  .object({
    name: nameSchema,
    email: emailSchema,
    phone: phoneSchema.nullish(),
    role: z.enum(STAFF_ROLES),
    customRoleId: uuidSchema.nullish(),
    classIds: classIds.default([]),
    branchIds: branchIds.default([]),
    hireDate: dateSchema.nullish(),
    baseSalaryMinor: moneySchema.default(0),
    temporaryPassword: passwordSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if ((value.role === 'custom_staff') !== Boolean(value.customRoleId)) {
      ctx.addIssue({
        code: 'custom',
        path: ['customRoleId'],
        message: 'Select a custom role only for custom staff',
      })
    }
    if (value.role === 'super_admin' && value.branchIds.length > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['branchIds'],
        message: 'A super admin works in every branch',
      })
    }
    if (value.role !== 'super_admin' && value.branchIds.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['branchIds'], message: 'Choose at least one branch' })
    }
  })

export const updateUserSchema = atLeastOne(
  z
    .object({
      name: nameSchema.optional(),
      email: emailSchema.optional(),
      phone: phoneSchema.nullable().optional(),
      role: z.enum(STAFF_ROLES).optional(),
      customRoleId: uuidSchema.nullable().optional(),
      classIds: classIds.optional(),
      status: statusSchema.optional(),
    })
    .strict(),
)

export const userBranchesSchema = z.object({ branchIds: branchIds.min(1) }).strict()
export const userScopeSchema = z
  .object({ branchIds: branchIds.min(1), classIds: classIds.default([]) })
  .strict()

export const userPermissionsSchema = z
  .object({ permissions: z.partialRecord(z.enum(PERMISSIONS), z.boolean()) })
  .strict()

export const staffProfileSchema = atLeastOne(
  z
    .object({
      hireDate: dateSchema.nullable().optional(),
      baseSalaryMinor: moneySchema.optional(),
      expectedRevision: editRevisionSchema,
    })
    .strict(),
).refine((value) => value.hireDate !== undefined || value.baseSalaryMinor !== undefined, {
  message: 'Provide at least one field to change',
})

export const userListQuerySchema = cursorPageQuerySchema
  .extend({
    role: z.enum(STAFF_ROLES).optional(),
    status: statusSchema.optional(),
    branchId: uuidSchema.optional(),
    q: searchSchema.optional(),
  })
  .strict()

export const linkKindSchema = z.object({ kind: z.enum(['activation', 'password_reset']) }).strict()

/** Administrative handover always requires a password change; clients cannot opt out. */
export const temporaryPasswordSchema = z.object({ temporaryPassword: passwordSchema }).strict()
