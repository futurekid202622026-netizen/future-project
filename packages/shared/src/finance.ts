import { z } from 'zod'
import { atLeastOne, dateSchema, monthSchema, positiveMoneySchema, shortText } from './common'
import { uuidSchema } from './ids'
import { cursorPageQuerySchema } from './pagination'

export const FEE_TYPES = ['tuition', 'uniform', 'books', 'transport', 'other'] as const
export const INCOME_TYPES = [
  'tuition',
  'uniform',
  'books',
  'transport',
  'canteen',
  'other',
] as const
export const PAYMENT_METHODS = ['cash', 'card', 'transfer', 'other'] as const
export const PAYOUT_METHODS = ['cash', 'transfer', 'other'] as const
export const EXPENSE_CATEGORIES = [
  'supplies',
  'maintenance',
  'utilities',
  'rent',
  'transport',
  'other',
] as const

const timestamp = z.iso.datetime({ offset: true })
const reason = z.string().trim().min(3).max(500)

export const createInvoiceSchema = z
  .object({
    studentId: uuidSchema,
    feeType: z.enum(FEE_TYPES),
    description: shortText(500).default(''),
    amountMinor: positiveMoneySchema,
    issuedOn: dateSchema.optional(),
    dueOn: dateSchema,
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.issuedOn && value.dueOn < value.issuedOn) {
      ctx.addIssue({
        code: 'custom',
        path: ['dueOn'],
        message: 'The due date cannot be before the issue date',
      })
    }
  })

export const creditNoteSchema = z.object({ amountMinor: positiveMoneySchema, reason }).strict()

export const generateInvoicesSchema = z
  .object({ branchId: uuidSchema, month: monthSchema, dueOn: dateSchema })
  .strict()

export const invoiceListQuerySchema = cursorPageQuerySchema
  .extend({
    studentId: uuidSchema.optional(),
    branchId: uuidSchema.optional(),
    status: z.enum(['open', 'overdue', 'paid']).optional(),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
    q: shortText(100).optional(),
    includeSummary: z
      .enum(['true', 'false'])
      .transform((value) => value === 'true')
      .optional(),
  })
  .strict()
  .refine((value) => !value.from || !value.to || value.to >= value.from, {
    message: 'to must not be before from',
    path: ['to'],
  })

/** A finance lookup contains identity only, never a student's personal file. */
export const financeStudentListQuerySchema = cursorPageQuerySchema
  .extend({ q: shortText(100).optional(), branchId: uuidSchema.optional() })
  .strict()

/** Collect against the invoice the cashier actually reviewed, never another open invoice. */
export const collectInvoiceSchema = z
  .object({
    amountMinor: positiveMoneySchema,
    expectedOutstandingMinor: positiveMoneySchema,
    method: z.enum(PAYMENT_METHODS).default('cash'),
    reference: shortText(200).default(''),
    note: shortText(500).default(''),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.amountMinor > value.expectedOutstandingMinor) {
      ctx.addIssue({
        code: 'custom',
        path: ['amountMinor'],
        message: 'The collection exceeds the invoice balance',
      })
    }
    if (value.method !== 'cash' && value.reference.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['reference'],
        message: 'Provide the payment reference for a non-cash collection',
      })
    }
  })

export const createPaymentSchema = z
  .object({
    studentId: uuidSchema.optional(),
    branchId: uuidSchema.optional(),
    incomeType: z.enum(INCOME_TYPES),
    method: z.enum(PAYMENT_METHODS).default('cash'),
    amountMinor: positiveMoneySchema,
    paidAt: timestamp.optional(),
    reference: shortText(200).default(''),
    note: shortText(500).default(''),
    /** Explicit split across invoices. If omitted and `autoAllocate`, the oldest matching invoices are settled first. */
    allocations: z
      .array(z.object({ invoiceId: uuidSchema, amountMinor: positiveMoneySchema }).strict())
      .max(50)
      .optional(),
    autoAllocate: z.boolean().default(true),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.studentId && !(value.incomeType === 'canteen' || value.incomeType === 'other')) {
      ctx.addIssue({
        code: 'custom',
        path: ['studentId'],
        message: 'Choose the child this payment is for',
      })
    }
    if (!value.studentId && !value.branchId) {
      ctx.addIssue({ code: 'custom', path: ['branchId'], message: 'Choose the branch' })
    }
    if (value.allocations) {
      if (!value.studentId) {
        ctx.addIssue({
          code: 'custom',
          path: ['allocations'],
          message: 'Only a child’s payment can settle invoices',
        })
      }
      const total = value.allocations.reduce((sum, entry) => sum + entry.amountMinor, 0)
      if (total > value.amountMinor) {
        ctx.addIssue({
          code: 'custom',
          path: ['allocations'],
          message: 'Allocations exceed the payment',
        })
      }
    }
  })

export const reversalSchema = z
  .object({ amountMinor: positiveMoneySchema.optional(), reason })
  .strict()

export const paymentListQuerySchema = cursorPageQuerySchema
  .extend({
    studentId: uuidSchema.optional(),
    branchId: uuidSchema.optional(),
    incomeType: z.enum(INCOME_TYPES).optional(),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
  })
  .strict()

export const createExpenseSchema = z
  .object({
    branchId: uuidSchema,
    category: z.enum(EXPENSE_CATEGORIES),
    amountMinor: positiveMoneySchema,
    spentOn: dateSchema.optional(),
    description: shortText(1000).default(''),
    attachmentFileId: uuidSchema.nullish(),
  })
  .strict()

export const expenseReversalSchema = z.object({ reason }).strict()

export const expenseListQuerySchema = cursorPageQuerySchema
  .extend({
    branchId: uuidSchema.optional(),
    category: z.enum(EXPENSE_CATEGORIES).optional(),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
  })
  .strict()

export const financeSummaryQuerySchema = z
  .object({ branchId: uuidSchema.optional(), from: dateSchema, to: dateSchema })
  .strict()
  .refine((value) => value.to >= value.from, {
    message: 'to must not be before from',
    path: ['to'],
  })

export const studentStatementParamsSchema = z.object({ studentId: uuidSchema }).strict()

// ---- payroll ------------------------------------------------------------------------------

export const generatePayrollSchema = z.object({ branchId: uuidSchema, month: monthSchema }).strict()

export const payrollListQuerySchema = cursorPageQuerySchema
  .extend({
    month: monthSchema.optional(),
    branchId: uuidSchema.optional(),
    status: z.enum(['draft', 'finalized']).optional(),
    userId: uuidSchema.optional(),
    pending: z
      .enum(['true', 'false'])
      .transform((value) => value === 'true')
      .optional(),
  })
  .strict()

export const updatePayrollSchema = atLeastOne(
  z
    .object({
      notes: shortText(1000).optional(),
      absenceDays: z.number().min(0).max(31).multipleOf(0.5).optional(),
    })
    .strict(),
)

export const payrollAdjustmentSchema = z
  .object({
    type: z.enum(['bonus', 'deduction']),
    amountMinor: positiveMoneySchema,
    note: shortText(300).default(''),
  })
  .strict()

export const payoutSchema = z
  .object({
    amountMinor: positiveMoneySchema,
    method: z.enum(PAYOUT_METHODS).default('cash'),
    note: shortText(300).default(''),
  })
  .strict()

export const payrollAdjustmentParamsSchema = z
  .object({ id: uuidSchema, adjustmentId: uuidSchema })
  .strict()
export const payrollPayoutParamsSchema = z.object({ id: uuidSchema, payoutId: uuidSchema }).strict()
