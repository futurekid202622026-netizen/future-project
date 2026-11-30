import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose'

const auditSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    userName: { type: String, trim: true, default: '' },
    action: { type: String, required: true, index: true },
    entity: { type: String, required: true, index: true },
    entityId: { type: String, default: '' },
    meta: { type: Schema.Types.Mixed, default: {} },
    ip: { type: String, default: '' },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
)

export type AuditDocument = InferSchemaType<typeof auditSchema> & {
  _id: mongoose.Types.ObjectId
}

export const AuditLog: Model<AuditDocument> =
  mongoose.models.AuditLog ??
  mongoose.model<AuditDocument>('AuditLog', auditSchema)
