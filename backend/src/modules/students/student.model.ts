import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose'

export const STUDENT_STATUSES = ['active', 'inactive', 'withdrawn'] as const
export const GUARDIAN_RELATIONS = [
  'father',
  'mother',
  'guardian',
  'other',
] as const
export const STUDENT_GENDERS = ['boy', 'girl'] as const
export const DELIVERY_METHODS = ['nursery', 'guardian'] as const
export const FEE_CYCLES = ['monthly', 'annual'] as const
export const ENROLLMENT_PAYMENT_METHODS = ['cash', 'wallet'] as const
export const NURSERY_SHIFTS = ['morning', 'evening', 'both'] as const

const parentSchema = new Schema(
  {
    name: { type: String, trim: true, default: '' },
    qualification: { type: String, trim: true, default: '' },
    job: { type: String, trim: true, default: '' },
    phone: { type: String, trim: true, default: '' },
    idFrontUrl: { type: String, trim: true, default: '' },
    idBackUrl: { type: String, trim: true, default: '' },
  },
  { _id: false },
)

const pickupSchema = new Schema(
  {
    method: {
      type: String,
      enum: [...DELIVERY_METHODS, ''],
      default: '',
    },
    authorizedName: { type: String, trim: true, default: '' },
    authorizedRelation: { type: String, trim: true, default: '' },
  },
  { _id: false },
)

const healthSchema = new Schema(
  {
    diseases: { type: String, trim: true, default: '' },
    allergies: { type: String, trim: true, default: '' },
    otherNotes: { type: String, trim: true, default: '' },
  },
  { _id: false },
)

const studentSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    dob: { type: Date, required: true },
    gender: {
      type: String,
      enum: [...STUDENT_GENDERS, ''],
      default: '',
    },
    address: { type: String, trim: true, default: '' },
    photoUrl: { type: String, trim: true, default: '' },
    branchId: {
      type: Schema.Types.ObjectId,
      ref: 'Branch',
      required: true,
      index: true,
    },
    classId: {
      type: Schema.Types.ObjectId,
      ref: 'ClassRoom',
      default: null,
      index: true,
    },
    father: { type: parentSchema, default: () => ({}) },
    mother: { type: parentSchema, default: () => ({}) },
    pickup: { type: pickupSchema, default: () => ({}) },
    health: { type: healthSchema, default: () => ({}) },
    guardianName: { type: String, required: true, trim: true },
    guardianPhone: { type: String, required: true, trim: true },
    guardianRelation: {
      type: String,
      enum: GUARDIAN_RELATIONS,
      default: 'guardian',
    },
    medicalNotes: { type: String, trim: true, default: '' },
    enrollmentDate: { type: Date, required: true, default: Date.now },
    applicationConsentAt: { type: Date, default: null },
    feeCycle: {
      type: String,
      enum: [...FEE_CYCLES, ''],
      default: '',
    },
    nurseryShift: {
      type: String,
      enum: [...NURSERY_SHIFTS, ''],
      default: '',
    },
    monthlyFee: { type: Number, min: 0, default: 0 },
    annualFee: { type: Number, min: 0, default: 0 },
    birthCertificateReceived: { type: Boolean, default: false },
    birthCertificateUrl: { type: String, trim: true, default: '' },
    receivedUniform: { type: Boolean, default: false },
    receivedBooks: { type: Boolean, default: false },
    enrollmentPaymentMethod: {
      type: String,
      enum: [...ENROLLMENT_PAYMENT_METHODS, ''],
      default: '',
    },
    paymentReceiptUrl: { type: String, trim: true, default: '' },
    status: {
      type: String,
      enum: STUDENT_STATUSES,
      default: 'active',
      index: true,
    },
    feePlanId: {
      type: Schema.Types.ObjectId,
      default: null,
    },
  },
  { timestamps: true },
)

studentSchema.index({ branchId: 1, name: 1 })

export type StudentDocument = InferSchemaType<typeof studentSchema> & {
  _id: mongoose.Types.ObjectId
}

export const Student: Model<StudentDocument> =
  mongoose.models.Student ??
  mongoose.model<StudentDocument>('Student', studentSchema)
