import { z } from 'zod'

export const MAX_PAGE_SIZE = 100
export const DEFAULT_PAGE_SIZE = 20

/** Keyset pagination: `cursor` is an opaque token returned by the previous page. */
export const cursorPageQuerySchema = z.object({
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
})
export type CursorPageQuery = z.infer<typeof cursorPageQuerySchema>

export type CursorPage<T> = {
  items: T[]
  nextCursor: string | null
}
