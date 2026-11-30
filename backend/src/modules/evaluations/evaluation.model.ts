import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose'

const criterionSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    score: { type: Number, required: true, min: 0, max: 5 },
    note: { type: String, trim: true, default: '' },
  },
  { _id: false },
)

const evaluationSchema = new Schema(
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
    period: { type: String, required: true, trim: true }, // e.g. 2026-08
    ageGroup: { type: String, trim: true, default: 'general' },
    criteria: { type: [criterionSchema], default: [] },
    overallNote: { type: String, trim: true, default: '' },
    evaluatedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  { timestamps: true },
)

evaluationSchema.index({ studentId: 1, period: 1 }, { unique: true })

export type EvaluationDocument = InferSchemaType<typeof evaluationSchema> & {
  _id: mongoose.Types.ObjectId
}

export const Evaluation: Model<EvaluationDocument> =
  mongoose.models.Evaluation ??
  mongoose.model<EvaluationDocument>('Evaluation', evaluationSchema)

/** Default developmental criteria by age group (years) */
export const DEFAULT_CRITERIA_BY_AGE: Record<string, string[]> = {
  '2-3': [
    'التواصل اللغوي',
    'المهارات الحركية الكبرى',
    'المهارات الحركية الدقيقة',
    'التفاعل الاجتماعي',
    'الاستقلالية',
  ],
  '3-4': [
    'اللغة والتعبير',
    'الإدراك والتركيز',
    'المهارات الحركية',
    'التعاون مع الأقران',
    'الإبداع والخيال',
  ],
  '4-5': [
    'القراءة المبكرة',
    'العد والحساب البسيط',
    'المهارات الحركية',
    'السلوك والانضباط',
    'العمل الجماعي',
  ],
  general: [
    'التطور المعرفي',
    'التطور الاجتماعي',
    'التطور الحركي',
    'اللغة والتواصل',
    'الاستقلالية',
  ],
}
