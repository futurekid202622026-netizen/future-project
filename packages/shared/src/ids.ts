import { z } from 'zod'

/** Any RFC 9562 UUID (v7 for new rows). Malformed ids are rejected with 400 at the edge (F2). */
export const uuidSchema = z.uuid({ message: 'Invalid id' })

export const idParamsSchema = z.object({ id: uuidSchema }).strict()
export type IdParams = z.infer<typeof idParamsSchema>
