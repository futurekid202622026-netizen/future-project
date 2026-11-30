import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose'

const branchSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    nameEn: { type: String, trim: true, default: '' },
    address: { type: String, required: true, trim: true, default: '' },
    phone: { type: String, trim: true, default: '' },
    managerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    capacity: { type: Number, required: true, min: 1, default: 50 },
    status: {
      type: String,
      enum: ['active', 'inactive'],
      default: 'active',
    },
  },
  { timestamps: true },
)

export type BranchDocument = InferSchemaType<typeof branchSchema> & {
  _id: mongoose.Types.ObjectId
}

export const Branch: Model<BranchDocument> =
  mongoose.models.Branch ??
  mongoose.model<BranchDocument>('Branch', branchSchema)
