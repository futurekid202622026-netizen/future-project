import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose'

export const MEETING_AUDIENCES = ['parents', 'teachers', 'both'] as const

const meetingSchema = new Schema(
  {
    branchId: {
      type: Schema.Types.ObjectId,
      ref: 'Branch',
      required: true,
      index: true,
    },
    title: { type: String, required: true, trim: true },
    audience: {
      type: String,
      enum: MEETING_AUDIENCES,
      default: 'both',
      index: true,
    },
    meetingUrl: { type: String, trim: true, default: '' },
    startsAt: { type: Date, required: true, index: true },
    notes: { type: String, trim: true, default: '' },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  { timestamps: true },
)

export type MeetingDocument = InferSchemaType<typeof meetingSchema> & {
  _id: mongoose.Types.ObjectId
}

export const Meeting: Model<MeetingDocument> =
  mongoose.models.Meeting ??
  mongoose.model<MeetingDocument>('Meeting', meetingSchema)
