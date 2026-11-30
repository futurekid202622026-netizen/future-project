'use client'

import { Alert, Button, Spinner } from '@fk/ui'
import type { UseQueryResult } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { ApiError } from '@/lib/api'
import { errorMessage } from '@/lib/errors'

/** Cached reads may survive a transient failure, never a permission failure. */
export function canShowStaleQueryData<T>(query: UseQueryResult<T>) {
  return (
    query.data !== undefined &&
    ((query.isPaused && !query.isError) ||
      (query.isError &&
        (query.error instanceof TypeError ||
          (query.error instanceof ApiError && query.error.status >= 500))))
  )
}

/** Loading / error / content for one query, with a retry button on errors. */
export function QueryState<T>({
  query,
  children,
  loading,
  keepDataOnError = false,
  onRetry,
}: {
  query: UseQueryResult<T>
  children: (data: T) => ReactNode
  loading?: ReactNode
  /** Read-only displays may retain their last successful transient-error result. */
  keepDataOnError?: boolean
  /** Infinite lists can retry the failed cursor instead of refreshing every page. */
  onRetry?: () => unknown
}) {
  if (query.isError || query.isPaused) {
    const showData = keepDataOnError && canShowStaleQueryData(query)
    return (
      <>
        <Alert tone="danger" className="flex flex-wrap items-center justify-between gap-3">
          <span>
            {query.isPaused ? 'تعذر الاتصال بالخادم. تحقق من الإنترنت' : errorMessage(query.error)}
            {showData ? ' · المعروض هو آخر بيانات تم تحميلها، وقد يكون قديماً.' : null}
          </span>
          <Button
            size="sm"
            variant="outline"
            loading={query.isFetching}
            onClick={() => void (onRetry ? onRetry() : query.refetch())}
          >
            إعادة المحاولة
          </Button>
        </Alert>
        {showData ? children(query.data!) : null}
      </>
    )
  }
  if (query.isPending) return <>{loading ?? <Spinner />}</>
  return <>{children(query.data)}</>
}
