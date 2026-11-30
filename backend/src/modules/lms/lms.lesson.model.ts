import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose'

const lessonSchema = new Schema(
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
    order: { type: Number, required: true, default: 0 },
    published: { type: Boolean, default: false, index: true },
    pdfUrl: { type: String, trim: true, default: '' },
    videoUrl: { type: String, trim: true, default: '' },
    homeworkText: { type: String, trim: true, default: '' },
    homeworkDueAt: { type: Date, default: null },
    quizUrl: { type: String, trim: true, default: '' },
    meetingUrl: { type: String, trim: true, default: '' },
    textbookId: {
      type: Schema.Types.ObjectId,
      ref: 'Textbook',
      default: null,
    },
    pageFrom: { type: Number, min: 0, default: null },
    pageTo: { type: Number, min: 0, default: null },
  },
  { timestamps: true },
)

lessonSchema.index({ subjectId: 1, order: 1 })

export type LessonDocument = InferSchemaType<typeof lessonSchema> & {
  _id: mongoose.Types.ObjectId
}

export const Lesson: Model<LessonDocument> =
  mongoose.models.Lesson ??
  mongoose.model<LessonDocument>('Lesson', lessonSchema)
