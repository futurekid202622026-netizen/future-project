'use client'
import { notificationRegistrationSchema, uuidSchema } from '@fk/shared'
import { Badge, Card, PageHeader, buttonClasses } from '@fk/ui'
import { useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import { api } from '@/lib/api'
import { formatDate } from '@/lib/format'
import { useMe } from '@/lib/session'
import { QueryState } from './query-state'

export function NotificationRegistrationView({ notificationId }: { notificationId: string }) {
  const me = useMe(),
    root = me.role === 'parent' ? '/portal' : '/app'
  const query = useQuery({
    queryKey: ['notification-registration', me.id, me.role, notificationId],
    queryFn: async ({ signal }) =>
      notificationRegistrationSchema.parse(
        await api(`/notifications/${uuidSchema.parse(notificationId)}/registration`, { signal }),
      ),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchInterval: 5000,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  })
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="تفاصيل التسجيل" description="حالة التسجيل والمجموعة الفعلية المتاحة لك." />
      <Link className={buttonClasses('outline')} href={`${root}/notifications`}>
        العودة للإشعارات
      </Link>
      <div className="mt-4">
        <QueryState query={query}>
          {(data) => (
            <Card data-notification-registration className="break-words">
              <Badge tone={data.status === 'waiting_group' ? 'neutral' : 'info'}>
                {data.status === 'waiting_group'
                  ? 'تسجيل مؤكد بانتظار المجموعة'
                  : 'تسجيل مؤكد بمجموعة'}
              </Badge>
              <h2 className="mt-3 text-xl font-bold">{data.serviceName}</h2>
              <p className="mt-2 font-semibold">{data.learnerName}</p>
              <p className="mt-1">{data.branchName}</p>
              {data.status === 'waiting_group' ? (
                <p role="status" className="mt-4">
                  الإدارة هتحدد مجموعة الحضور. لم يخصص مقعد في مجموعة حتى الآن.
                </p>
              ) : (
                <div className="mt-4">
                  <p className="font-bold">المجموعة: {data.groupName}</p>
                  <p>{data.deliveryMode === 'online' ? 'أونلاين' : 'حضوري'}</p>
                </div>
              )}
              <dl className="mt-4 grid gap-3 sm:grid-cols-2">
                <div>
                  <dt className="text-sm text-muted">بداية الاشتراك</dt>
                  <dd>{formatDate(data.startsOn)}</dd>
                </div>
                <div>
                  <dt className="text-sm text-muted">نهاية الاشتراك</dt>
                  <dd>{data.endsOn ? formatDate(data.endsOn) : 'بدون تاريخ نهاية محدد'}</dd>
                </div>
              </dl>
            </Card>
          )}
        </QueryState>
      </div>
    </div>
  )
}
