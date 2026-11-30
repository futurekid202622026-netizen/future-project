import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose'

export const PAYROLL_STATUSES = ['pending', 'paid'] as const
export const PAYROLL_ADJUSTMENT_TYPES = ['bonus', 'deduction'] as const

const payrollAdjustmentSchema = new Schema(
  {
    type: {
      type: String,
      enum: PAYROLL_ADJUSTMENT_TYPES,
      required: true,
    },
    amount: { type: Number, required: true, min: 0 },
    note: { type: String, trim: true, default: '' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true },
)

const payrollSchema = new Schema(
  {
    teacherId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    branchId: {
      type: Schema.Types.ObjectId,
      ref: 'Branch',
      required: true,
      index: true,
    },
    month: { type: String, required: true, index: true }, // YYYY-MM
    baseSalary: { type: Number, required: true, min: 0 },
    absenceDays: { type: Number, required: true, min: 0, default: 0 },
    deductions: { type: Number, required: true, min: 0, default: 0 },
    extraDeductions: { type: Number, required: true, min: 0, default: 0 },
    bonuses: { type: Number, required: true, min: 0, default: 0 },
    adjustments: { type: [payrollAdjustmentSchema], default: [] },
    netAmount: { type: Number, required: true },
    status: {
      type: String,
      enum: PAYROLL_STATUSES,
      default: 'pending',
      index: true,
    },
    paidAt: { type: Date, default: null },
    notes: { type: String, trim: true, default: '' },
  },
  { timestamps: true },
)

payrollSchema.index({ teacherId: 1, month: 1 }, { unique: true })

export type PayrollDocument = InferSchemaType<typeof payrollSchema> & {
  _id: mongoose.Types.ObjectId
}

export const Payroll: Model<PayrollDocument> =
  mongoose.models.Payroll ??
  mongoose.model<PayrollDocument>('Payroll', payrollSchema)
