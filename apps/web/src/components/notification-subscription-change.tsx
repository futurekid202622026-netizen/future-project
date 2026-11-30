'use client'
import { notificationSubscriptionChangeSchema } from '@fk/shared'
import { Alert, Card, PageHeader, buttonClasses } from '@fk/ui'
import { useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import { api } from '@/lib/api'
import { useMe } from '@/lib/session'
import { formatDate } from '@/lib/format'
import { QueryState } from './query-state'
export function NotificationSubscriptionChange({ id }: { id: string }) {
  const me = useMe()
  const query = useQuery({
    queryKey: ['notification-subscription-change', me.id, id],
    queryFn: async ({ signal }) =>
      notificationSubscriptionChangeSchema.parse(
        await api(`/notifications/${id}/subscription-change`, { signal }),
      ),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 5000,
  })
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="تغيير الاشتراك" />
      <Link
        className={buttonClasses('outline')}
        href={me.role === 'parent' ? '/portal/notifications' : '/app/notifications'}
      >
        العودة للإشعارات
      </Link>
      <QueryState query={query}>
        {(item) => (
          <Card className="mt-4 space-y-3 break-words" data-subscription-change>
            <h2 className="font-bold">{item.learnerName}</h2>
            <p>
              {item.serviceName} · {item.branchName}
            </p>
            <Alert>
              {item.scheduled ? 'إجراء مجدول من' : 'يسري من'} {formatDate(item.effectiveOn)}
            </Alert>
            <p>
              {item.action === 'transfer'
                ? `نقل من ${item.sourceGroupName} إلى ${item.groupName}`
                : item.action === 'cancel'
                  ? 'إلغاء الاشتراك'
                  : 'إنهاء الاشتراك'}
            </p>
            <p className="text-sm text-muted">
              هذا بيان لتغيير الاشتراك؛ التسوية المالية إجراء منفصل.
            </p>
          </Card>
        )}
      </QueryState>
    </div>
  )
}
