import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose'

export const ATTENDANCE_STATUSES = ['present', 'absent', 'late'] as const
export const PERSON_TYPES = ['student', 'teacher'] as const

const attendanceSchema = new Schema(
  {
    personType: {
      type: String,
      enum: PERSON_TYPES,
      required: true,
      index: true,
    },
    studentId: {
      type: Schema.Types.ObjectId,
      ref: 'Student',
      default: null,
      index: true,
    },
    teacherId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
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
    date: { type: Date, required: true, index: true },
    status: {
      type: String,
      enum: ATTENDANCE_STATUSES,
      required: true,
    },
    checkIn: { type: Date, default: null },
    checkOut: { type: Date, default: null },
    note: { type: String, trim: true, default: '' },
    markedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  { timestamps: true },
)

attendanceSchema.index(
  { personType: 1, studentId: 1, date: 1 },
  {
    unique: true,
    partialFilterExpression: { personType: 'student', studentId: { $type: 'objectId' } },
  },
)

attendanceSchema.index(
  { personType: 1, teacherId: 1, date: 1 },
  {
    unique: true,
    partialFilterExpression: { personType: 'teacher', teacherId: { $type: 'objectId' } },
  },
)

export type AttendanceDocument = InferSchemaType<typeof attendanceSchema> & {
  _id: mongoose.Types.ObjectId
}

export const Attendance: Model<AttendanceDocument> =
  mongoose.models.Attendance ??
  mongoose.model<AttendanceDocument>('Attendance', attendanceSchema)
