import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose'

export const PAYMENT_STATUSES = ['due', 'paid', 'overdue'] as const
export const PAYMENT_METHODS = ['cash', 'card', 'transfer', 'other'] as const

const paymentSchema = new Schema(
  {
    studentId: {
      type: Schema.Types.ObjectId,
      ref: 'Student',
      default: null,
      index: true,
    },
    branchId: {
      type: Schema.Types.ObjectId,
      ref: 'Branch',
      required: true,
      index: true,
    },
    feeType: { type: String, trim: true, default: 'رسوم دراسية' },
    amount: { type: Number, required: true, min: 0 },
    dueDate: { type: Date, required: true, index: true },
    paidDate: { type: Date, default: null },
    status: { type: String, enum: PAYMENT_STATUSES, default: 'due', index: true },
    method: { type: String, enum: PAYMENT_METHODS, default: 'cash' },
    note: { type: String, trim: true, default: '' },
  },
  { timestamps: true },
)

export type PaymentDocument = InferSchemaType<typeof paymentSchema> & {
  _id: mongoose.Types.ObjectId
}

export const Payment: Model<PaymentDocument> =
  mongoose.models.Payment ??
  mongoose.model<PaymentDocument>('Payment', paymentSchema)
