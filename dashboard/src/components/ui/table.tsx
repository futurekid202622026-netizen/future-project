import * as React from 'react'
import { cn } from '@/lib/utils'

export function Table({
  className,
  minWidth = '640px',
  children,
  ...props
}: React.HTMLAttributes<HTMLTableElement> & { minWidth?: string }) {
  return (
    <div className="data-table-shell overflow-x-auto rounded-2xl border border-navy/8 bg-white">
      <table
        className={cn('data-table w-full text-sm', className)}
        style={{ minWidth }}
        {...props}
      >
        {children}
      </table>
    </div>
  )
}

export function TableHeader({
  className,
  ...props
}: React.HTMLAttributes<HTMLTableSectionElement>) {
  return <thead className={cn('data-table-head', className)} {...props} />
}

export function TableBody({
  className,
  ...props
}: React.HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody className={cn('data-table-body', className)} {...props} />
}

export function TableRow({
  className,
  ...props
}: React.HTMLAttributes<HTMLTableRowElement>) {
  return <tr className={cn('data-table-row', className)} {...props} />
}

export function TableHead({
  className,
  ...props
}: React.ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      className={cn(
        'whitespace-nowrap px-4 py-3 text-right text-xs font-semibold tracking-wide text-muted',
        className,
      )}
      {...props}
    />
  )
}

export function TableCell({
  className,
  ...props
}: React.TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td
      className={cn('px-4 py-3.5 align-middle text-navy', className)}
      {...props}
    />
  )
}

export function TableEmpty({
  children = 'لا توجد بيانات للعرض.',
  colSpan = 1,
}: {
  children?: React.ReactNode
  colSpan?: number
}) {
  return (
    <TableRow className="hover:bg-transparent">
      <TableCell
        colSpan={colSpan}
        className="py-10 text-center text-muted"
      >
        {children}
      </TableCell>
    </TableRow>
  )
}

export function TableMeta({
  primary,
  secondary,
  secondaryDir,
}: {
  primary: React.ReactNode
  secondary?: React.ReactNode
  secondaryDir?: 'ltr' | 'rtl'
}) {
  return (
    <div className="min-w-0">
      <p className="font-medium text-navy">{primary}</p>
      {secondary != null && secondary !== '' && (
        <p className="mt-0.5 text-xs text-muted" dir={secondaryDir}>
          {secondary}
        </p>
      )}
    </div>
  )
}
