import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose'

const textbookSchema = new Schema(
  {
    subjectId: {
      type: Schema.Types.ObjectId,
      ref: 'Subject',
      required: true,
      index: true,
    },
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
    title: { type: String, required: true, trim: true },
    fileUrl: { type: String, trim: true, default: '' },
    notes: { type: String, trim: true, default: '' },
  },
  { timestamps: true },
)

export type TextbookDocument = InferSchemaType<typeof textbookSchema> & {
  _id: mongoose.Types.ObjectId
}

export const Textbook: Model<TextbookDocument> =
  mongoose.models.Textbook ??
  mongoose.model<TextbookDocument>('Textbook', textbookSchema)
