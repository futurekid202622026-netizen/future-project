'use client'

import { PageHeader } from '@fk/ui'
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import {
  AttendanceMonthSheetView,
  attendanceMonthSheetActorScope,
} from '@/components/attendance-month-sheet'
import { useListFilters } from '@/lib/list-context'
import { today } from '@/lib/format'
import { useMe } from '@/lib/session'

export default function AttendanceSheetPage() {
  const me = useMe()
  const [filters, update] = useListFilters({ classId: '', month: today().slice(0, 7) })
  return (
    <>
      <div className="print:hidden">
        <Link
          href="/app/attendance"
          className="mb-4 inline-flex min-h-11 items-center gap-2 text-sm text-muted hover:text-fg"
        >
          <ArrowRight className="size-4" aria-hidden />
          العودة للحضور
        </Link>
        <PageHeader
          title="كشف الحضور الشهري"
          description="اعرض الكشف هنا، ثم اختر طباعته أو تنزيله بالصيغة المناسبة."
        />
      </div>
      <AttendanceMonthSheetView
        key={JSON.stringify([attendanceMonthSheetActorScope(me), filters.classId, filters.month])}
        classId={filters.classId}
        month={filters.month}
        onMonthChange={(month) => update('month', month)}
      />
    </>
  )
}
