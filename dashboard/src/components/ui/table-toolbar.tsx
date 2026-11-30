import type { ReactNode } from 'react'
import { Search } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

type TableToolbarProps = {
  search: string
  onSearchChange: (value: string) => void
  placeholder?: string
  children?: ReactNode
  className?: string
}

export function TableToolbar({
  search,
  onSearchChange,
  placeholder = 'بحث…',
  children,
  className,
}: TableToolbarProps) {
  return (
    <div
      className={cn(
        'mb-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between',
        className,
      )}
    >
      <label className="relative block min-w-[220px] flex-1 lg:max-w-xl">
        <Search
          className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted"
          aria-hidden
        />
        <Input
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder={placeholder}
          className="pr-10"
        />
      </label>
      {children ? <div className="flex flex-wrap gap-2">{children}</div> : null}
    </div>
  )
}
