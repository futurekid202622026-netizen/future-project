import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose'

const subjectSchema = new Schema(
  {
    classId: {
      type: Schema.Types.ObjectId,
      ref: 'ClassRoom',
      required: true,
      index: true,
    },
    branchId: {
      type: Schema.Types.ObjectId,
      ref: 'Branch',
      required: true,
      index: true,
    },
    name: { type: String, required: true, trim: true },
    order: { type: Number, required: true, default: 0 },
    status: {
      type: String,
      enum: ['active', 'inactive'],
      default: 'active',
    },
  },
  { timestamps: true },
)

subjectSchema.index({ classId: 1, name: 1 }, { unique: true })

export type SubjectDocument = InferSchemaType<typeof subjectSchema> & {
  _id: mongoose.Types.ObjectId
}

export const Subject: Model<SubjectDocument> =
  mongoose.models.Subject ??
  mongoose.model<SubjectDocument>('Subject', subjectSchema)
