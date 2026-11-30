import { Timetable } from '@/components/timetable'
import { Suspense } from 'react'
export default function TimetablePage() {
  return (
    <Suspense fallback={<p>تحميل الجدول…</p>}>
      <Timetable />
    </Suspense>
  )
}
