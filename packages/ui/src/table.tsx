'use client'

import { useSyncExternalStore, type ReactNode } from 'react'
import { cn } from './cn'

export type Column<T> = {
  key: string
  header: ReactNode
  cell: (row: T) => ReactNode
  /** Less prominent in compact layouts; values remain available on every viewport. */
  secondary?: boolean
  className?: string
}

const subscribe = (listener: () => void) => {
  const media = window.matchMedia('(min-width: 768px)')
  media.addEventListener('change', listener)
  return () => media.removeEventListener('change', listener)
}
const isDesktop = () => window.matchMedia('(min-width: 768px)').matches

/**
 * Responsive list: a table from `md` up, stacked cards on phones (no sideways
 * scrolling). The first column is the card title.
 */
export function DataTable<T>({
  rows,
  columns,
  rowKey,
  onRowClick,
  caption,
}: {
  rows: readonly T[]
  columns: Column<T>[]
  rowKey: (row: T) => string
  onRowClick?: (row: T) => void
  caption: string
}) {
  const [first, ...rest] = columns
  const desktop = useSyncExternalStore(subscribe, isDesktop, () => false)
  return (
    <>
      {desktop ? (
        <div className="overflow-x-auto rounded-(--radius-card) border border-border bg-surface">
          <table className="w-full text-sm">
            <caption className="sr-only">{caption}</caption>
            <thead className="bg-fg/4 text-muted">
              <tr>
                {columns.map((column) => (
                  <th
                    key={column.key}
                    scope="col"
                    className={cn('px-4 py-3 text-start font-medium', column.className)}
                  >
                    {column.header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={rowKey(row)}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  tabIndex={onRowClick ? 0 : undefined}
                  onKeyDown={
                    onRowClick
                      ? (event) => {
                          if (
                            event.target === event.currentTarget &&
                            (event.key === 'Enter' || event.key === ' ')
                          ) {
                            event.preventDefault()
                            onRowClick(row)
                          }
                        }
                      : undefined
                  }
                  className={cn(
                    'border-t border-border',
                    onRowClick && 'cursor-pointer hover:bg-fg/3',
                  )}
                >
                  {columns.map((column) => (
                    <td key={column.key} className={cn('px-4 py-3 align-middle', column.className)}>
                      {column.cell(row)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="flex flex-col gap-2" aria-label={caption}>
          {rows.map((row) => {
            const body = (
              <>
                <div className="min-w-0 wrap-break-word font-medium">{first?.cell(row)}</div>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
                  {rest.map((column) => (
                    <div key={column.key} className="min-w-0">
                      <dt className="text-xs text-muted">{column.header}</dt>
                      <dd className="wrap-break-word whitespace-normal">{column.cell(row)}</dd>
                    </div>
                  ))}
                </dl>
              </>
            )
            return (
              <li key={rowKey(row)}>
                {onRowClick ? (
                  <button
                    type="button"
                    onClick={() => onRowClick(row)}
                    className="w-full rounded-(--radius-card) border border-border bg-surface p-4 text-start active:bg-fg/3"
                  >
                    {body}
                  </button>
                ) : (
                  <div className="rounded-(--radius-card) border border-border bg-surface p-4">
                    {body}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}
