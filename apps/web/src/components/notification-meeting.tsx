'use client'

import { notificationMeetingSchema, uuidSchema } from '@fk/shared'
import { Badge, Card, PageHeader, buttonClasses } from '@fk/ui'
import { useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { useMe } from '@/lib/session'
import { QueryState } from './query-state'

export function NotificationMeetingView({ notificationId }: { notificationId: string }) {
  const me = useMe()
  const query = useQuery({
    queryKey: ['notification-meeting', me.id, me.role, notificationId],
    queryFn: async ({ signal }) =>
      notificationMeetingSchema.parse(
        await api(`/notifications/${uuidSchema.parse(notificationId)}/meeting`, { signal }),
      ),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchInterval: 5000,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  })
  const root = me.role === 'parent' ? '/portal' : '/app'
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="تفاصيل الاجتماع"
        description="تظهر التفاصيل الحالية حسب صلاحيتك. فتح التنبيه لا يؤكد الحضور."
      />
      <Link className={buttonClasses('outline')} href={`${root}/notifications`}>
        العودة للإشعارات
      </Link>
      <div className="mt-4">
        <QueryState query={query}>
          {(data) => (
            <Card className="break-words" data-notification-meeting>
              <Badge tone={data.status === 'cancelled' ? 'neutral' : 'info'}>
                {data.status === 'cancelled' ? 'ملغى' : 'مجدول'}
              </Badge>
              <h2 className="mt-3 text-xl font-bold">{data.title}</h2>
              <p className="mt-2">{data.branchName}</p>
              <p className="mt-2">
                {data.status === 'cancelled' ? 'الموعد الملغى:' : 'الموعد:'}{' '}
                {formatDateTime(data.startsAt)}
              </p>
              {data.status === 'cancelled' ? (
                <p className="mt-4 font-semibold" role="status">
                  تم إلغاء هذا الاجتماع. لا يلزم الحضور في الموعد الموضح.
                </p>
              ) : (
                <>
                  {data.notes ? <p className="mt-4 whitespace-pre-line">{data.notes}</p> : null}
                  {data.meetingUrl ? (
                    <a
                      className={`${buttonClasses('primary')} mt-4`}
                      href={data.meetingUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      الانضمام للاجتماع
                    </a>
                  ) : (
                    <p className="mt-4 text-sm text-muted">
                      لم يضف رابط للاجتماع. راجع الإدارة لمعرفة مكانه.
                    </p>
                  )}
                </>
              )}
            </Card>
          )}
        </QueryState>
      </div>
    </div>
  )
}
