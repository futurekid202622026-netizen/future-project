import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose'

export const EXPENSE_CATEGORIES = [
  'supplies',
  'maintenance',
  'utilities',
  'rent',
  'transport',
  'other',
] as const

const expenseSchema = new Schema(
  {
    branchId: {
      type: Schema.Types.ObjectId,
      ref: 'Branch',
      required: true,
      index: true,
    },
    category: { type: String, enum: EXPENSE_CATEGORIES, required: true },
    amount: { type: Number, required: true, min: 0 },
    date: { type: Date, required: true, index: true },
    description: { type: String, trim: true, default: '' },
    attachmentUrl: { type: String, trim: true, default: '' },
  },
  { timestamps: true },
)

export type ExpenseDocument = InferSchemaType<typeof expenseSchema> & {
  _id: mongoose.Types.ObjectId
}

export const Expense: Model<ExpenseDocument> =
  mongoose.models.Expense ??
  mongoose.model<ExpenseDocument>('Expense', expenseSchema)
