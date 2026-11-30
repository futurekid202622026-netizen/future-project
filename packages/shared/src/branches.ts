import { z } from 'zod'
import {
  atLeastOne,
  nameSchema,
  phoneSchema,
  searchSchema,
  shortText,
  statusSchema,
} from './common'
import { uuidSchema } from './ids'

export const createBranchSchema = z
  .object({
    name: nameSchema,
    nameEn: shortText(200).optional(),
    address: shortText(500).default(''),
    phone: phoneSchema.nullish(),
    capacity: z.number().int().min(1).max(5000).default(50),
  })
  .strict()

export const updateBranchSchema = atLeastOne(
  z
    .object({
      name: nameSchema.optional(),
      nameEn: shortText(200).nullable().optional(),
      address: shortText(500).optional(),
      phone: phoneSchema.nullable().optional(),
      capacity: z.number().int().min(1).max(5000).optional(),
      status: statusSchema.optional(),
      managerUserId: uuidSchema.nullable().optional(),
    })
    .strict(),
)

export const branchListQuerySchema = z
  .object({ status: statusSchema.optional(), q: searchSchema.optional() })
  .strict()
