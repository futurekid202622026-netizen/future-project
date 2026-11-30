export type PaginatedMeta = {
  total: number
  page: number
  limit: number
  totalPages: number
}

export type PaginatedResult<T> = PaginatedMeta & {
  items: T[]
}

export function parsePagination(query: {
  page?: unknown
  limit?: unknown
  search?: unknown
}) {
  const page = Math.max(1, Number(query.page) || 1)
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 20))
  const search =
    typeof query.search === 'string' ? query.search.trim() : ''
  return { page, limit, skip: (page - 1) * limit, search }
}

export function paginated<T>(
  items: T[],
  total: number,
  page: number,
  limit: number,
): PaginatedResult<T> {
  return {
    items,
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  }
}

export function searchFilter(
  search: string,
  fields: string[],
): Record<string, unknown> | null {
  if (!search) return null
  const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return {
    $or: fields.map((field) => ({
      [field]: { $regex: escaped, $options: 'i' },
    })),
  }
}
