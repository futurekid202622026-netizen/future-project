import type { Me } from './session'
import { useInfiniteQuery } from '@tanstack/react-query'
import { api, type Page } from './api'

/** Scopes can be withdrawn while a tab is open; every focus checks authority again. */
export function useServiceList<T>(
  key: readonly unknown[],
  path: string,
  query: Record<string, string | null>,
  enabled: boolean,
) {
  const result = useInfiniteQuery({
    queryKey: [...key, query],
    queryFn: ({ pageParam, signal }) =>
      api<Page<T>>(path, { query: { ...query, limit: 30, cursor: pageParam }, signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  })
  return { ...result, items: result.data?.pages.flatMap((page) => page.items) ?? [] }
}

/** Course catalog access also needs an explicit dated service assignment on the server. */
export function canReadServices(me: Me): boolean {
  return (
    me.role === 'super_admin' ||
    (me.role !== 'parent' &&
      me.permissions.includes('services') &&
      me.permissions.includes('services.read'))
  )
}

export function serviceActorKey(me: Me): string {
  return JSON.stringify([me.id, me.role, me.customRoleId, me.scopeMode, me.permissions])
}
