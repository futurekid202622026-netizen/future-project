'use client'
import { notificationAttendanceSchema } from '@fk/shared'
import { Alert, Card, PageHeader, buttonClasses } from '@fk/ui'
import { useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import { api } from '@/lib/api'
import { useMe } from '@/lib/session'
import { formatDate, formatDateTime, ATTENDANCE_LABELS } from '@/lib/format'
import { QueryState } from './query-state'
export function NotificationAttendanceView({ notificationId }: { notificationId: string }) {
  const me = useMe()
  const query = useQuery({
    queryKey: ['notification-attendance', me.id, notificationId],
    queryFn: async ({ signal }) =>
      notificationAttendanceSchema.parse(
        await api(`/notifications/${notificationId}/attendance`, { signal }),
      ),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 5000,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  })
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="تفاصيل الحضور" />
      <Link
        className={buttonClasses('outline')}
        href={me.role === 'parent' ? '/portal/notifications' : '/app/notifications'}
      >
        العودة للإشعارات
      </Link>
      <div className="mt-4">
        <QueryState query={query}>
          {(item) => (
            <Card className="grid gap-3 break-words" data-notification-attendance>
              <h2 className="text-xl font-bold">{item.studentName}</h2>
              <p>
                {item.branchName} · {item.className}
              </p>
              <p>{formatDate(item.date)}</p>
              {item.kind === 'attendance_corrected' ? (
                <Alert>تم تصحيح سجل الحضور؛ المعروض أدناه هو الوضع الحالي.</Alert>
              ) : null}
              <p>
                الحالة الحالية:{' '}
                {item.status === 'absent' && !item.absenceApproved
                  ? 'غياب مسجل قيد المراجعة'
                  : ATTENDANCE_LABELS[item.status]}
              </p>
              {item.status === 'absent' && item.absenceApproved ? (
                <Alert>تمت مراجعة الغياب واعتماده.</Alert>
              ) : null}
              {item.checkIn ? <p>وقت الوصول المسجل: {formatDateTime(item.checkIn)}</p> : null}
              {item.checkOut ? <p>وقت الانصراف المسجل: {formatDateTime(item.checkOut)}</p> : null}
            </Card>
          )}
        </QueryState>
      </div>
    </div>
  )
}
