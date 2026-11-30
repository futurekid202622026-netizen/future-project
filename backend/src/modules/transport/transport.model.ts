import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose'

export const TRANSPORT_KINDS = [
  'to_nursery',
  'from_nursery',
  'round_trip',
  'trip',
] as const

const transportRouteSchema = new Schema(
  {
    branchId: {
      type: Schema.Types.ObjectId,
      ref: 'Branch',
      required: true,
      index: true,
    },
    name: { type: String, required: true, trim: true },
    busName: { type: String, trim: true, default: '' },
    driverId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    driverName: { type: String, trim: true, default: '' },
    kind: {
      type: String,
      enum: TRANSPORT_KINDS,
      default: 'round_trip',
    },
    studentIds: [
      {
        type: Schema.Types.ObjectId,
        ref: 'Student',
      },
    ],
    feeAmount: { type: Number, min: 0, default: 0 },
    durationMonths: { type: Number, min: 0, default: 1 },
    notes: { type: String, trim: true, default: '' },
    status: {
      type: String,
      enum: ['active', 'inactive'],
      default: 'active',
    },
  },
  { timestamps: true },
)

export type TransportRouteDocument = InferSchemaType<typeof transportRouteSchema> & {
  _id: mongoose.Types.ObjectId
}

export const TransportRoute: Model<TransportRouteDocument> =
  mongoose.models.TransportRoute ??
  mongoose.model<TransportRouteDocument>('TransportRoute', transportRouteSchema)
