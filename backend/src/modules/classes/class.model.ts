import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose'

const classRoomSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    branchId: {
      type: Schema.Types.ObjectId,
      ref: 'Branch',
      required: true,
      index: true,
    },
    teacherIds: [
      {
        type: Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    capacity: { type: Number, required: true, min: 1, default: 20 },
    ageRange: {
      min: { type: Number, required: true, min: 0, default: 2 },
      max: { type: Number, required: true, min: 0, default: 5 },
    },
    status: {
      type: String,
      enum: ['active', 'inactive'],
      default: 'active',
    },
  },
  { timestamps: true },
)

classRoomSchema.index({ branchId: 1, name: 1 }, { unique: true })

export type ClassRoomDocument = InferSchemaType<typeof classRoomSchema> & {
  _id: mongoose.Types.ObjectId
}

export const ClassRoom: Model<ClassRoomDocument> =
  mongoose.models.ClassRoom ??
  mongoose.model<ClassRoomDocument>('ClassRoom', classRoomSchema)
