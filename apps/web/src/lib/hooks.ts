'use client'

import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { api, type Page } from './api'
import { useBranch } from './branch'
import { useMe } from './session'

/** Delays a fast-changing value (search boxes) so the API is not called on every key press. */
export function useDebounced<T>(value: T, ms = 300): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return debounced
}

type Query = Record<string, string | number | boolean | null | undefined>

/** Keep a retry tied to the same financial command; changed input starts a new one. */
export function useCommandKey() {
  const command = useRef<{ payload: string; key: string } | null>(null)
  return (value: unknown): string => {
    const payload = JSON.stringify(value)
    if (!command.current || command.current.payload !== payload)
      command.current = { payload, key: crypto.randomUUID() }
    return command.current.key
  }
}

/** A cursor-paginated list with "load more". */
export function usePagedList<T>(
  key: readonly unknown[],
  path: string,
  query: Query,
  limit = 30,
  enabled = true,
) {
  const result = useInfiniteQuery({
    queryKey: [...key, query],
    queryFn: ({ pageParam, signal }) =>
      api<Page<T>>(path, { query: { ...query, limit, cursor: pageParam }, signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled,
  })
  const items = result.data?.pages.flatMap((page) => page.items) ?? []
  const retryFailedPage = () =>
    result.isFetchNextPageError ? result.fetchNextPage() : result.refetch()
  return { ...result, items, retryFailedPage }
}

export type ClassOption = {
  id: string
  name: string
  branchId: string
  status: string
  stageId?: string | null
  stageName?: string | null
  stageStatus?: string | null
  stageAgeMin?: number | null
  stageAgeMax?: number | null
}

export function useClasses(branchId: string | null, enabled = true) {
  const me = useMe()
  const actor = [
    me.id,
    me.role,
    me.customRoleId,
    me.scopeMode,
    me.permissions,
    me.branchIds,
    me.classIds,
  ]
  return useQuery({
    queryKey: ['classes', branchId, actor],
    queryFn: ({ signal }) =>
      api<{ items: ClassOption[] }>('/classes', { query: { branchId, status: 'active' }, signal }),
    enabled,
    select: (data) => data.items,
    refetchOnReconnect: 'always',
  })
}

/** The class API returns the complete scoped list and accepts no pagination fields. */
export async function readClassOptions(
  query: { branchId?: string | null; status?: 'active' | 'inactive' },
  signal: AbortSignal,
): Promise<ClassOption[]> {
  return (await api<{ items: ClassOption[] }>('/classes', { query, signal })).items
}

/** Bulk editors require all pages of a cursor-paginated endpoint before allowing a write. */
export async function readAllPages<T>(
  path: string,
  query: Query,
  signal: AbortSignal,
): Promise<T[]> {
  const items: T[] = []
  let cursor: string | null = null
  const seen = new Set<string>()
  do {
    const page: Page<T> = await api<Page<T>>(path, {
      query: { ...query, limit: 100, cursor },
      signal,
    })
    items.push(...page.items)
    cursor = page.nextCursor
    if (cursor && seen.has(cursor)) throw new Error('Repeated pagination cursor')
    if (cursor) seen.add(cursor)
  } while (cursor)
  return items
}

/** A class's name, with its branch when several branches are listed together. */
export function useClassLabel() {
  const { branchId, branches } = useBranch()
  return (cls: Pick<ClassOption, 'name' | 'branchId'>) =>
    branchId || branches.length <= 1
      ? cls.name
      : `${cls.name} — ${branches.find((b) => b.id === cls.branchId)?.name ?? ''}`
}
