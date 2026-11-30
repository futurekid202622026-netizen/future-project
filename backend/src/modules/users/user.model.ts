import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose'
import { USER_ROLES, USER_STATUSES } from './user.constants.js'

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    phone: { type: String, trim: true, default: '' },
    passwordHash: { type: String, required: true, select: false },
    role: {
      type: String,
      enum: USER_ROLES,
      required: true,
    },
    branchId: {
      type: Schema.Types.ObjectId,
      ref: 'Branch',
      default: null,
      index: true,
    },
    status: {
      type: String,
      enum: USER_STATUSES,
      default: 'active',
    },
    permissionOverrides: {
      type: Schema.Types.Mixed,
      default: {},
    },
    hireDate: { type: Date, default: null },
    baseSalary: { type: Number, min: 0, default: 0 },
    linkedStudentIds: [
      {
        type: Schema.Types.ObjectId,
        ref: 'Student',
      },
    ],
    refreshTokenHash: { type: String, select: false, default: null },
    mustChangePassword: { type: Boolean, default: false },
  },
  { timestamps: true },
)

userSchema.index({ phone: 1 })
userSchema.index({ linkedStudentIds: 1 })

export type UserDocument = InferSchemaType<typeof userSchema> & {
  _id: mongoose.Types.ObjectId
}

export const User: Model<UserDocument> =
  mongoose.models.User ?? mongoose.model<UserDocument>('User', userSchema)
