import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose'

export const BEHAVIOR_TYPES = ['positive', 'negative'] as const

const behaviorSchema = new Schema(
  {
    studentId: {
      type: Schema.Types.ObjectId,
      ref: 'Student',
      required: true,
      index: true,
    },
    branchId: {
      type: Schema.Types.ObjectId,
      ref: 'Branch',
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: BEHAVIOR_TYPES,
      required: true,
      index: true,
    },
    description: { type: String, required: true, trim: true },
    reportedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    date: { type: Date, required: true, default: Date.now, index: true },
  },
  { timestamps: true },
)

export type BehaviorDocument = InferSchemaType<typeof behaviorSchema> & {
  _id: mongoose.Types.ObjectId
}

export const Behavior: Model<BehaviorDocument> =
  mongoose.models.Behavior ??
  mongoose.model<BehaviorDocument>('Behavior', behaviorSchema)
