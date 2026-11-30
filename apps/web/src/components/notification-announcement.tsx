'use client'
import { notificationAnnouncementSchema, uuidSchema } from '@fk/shared'
import { Card, PageHeader, buttonClasses } from '@fk/ui'
import { useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { useMe } from '@/lib/session'
import { QueryState } from './query-state'
export function NotificationAnnouncementView({ notificationId }: { notificationId: string }) {
  const me = useMe(),
    root = me.role === 'parent' ? '/portal' : '/app'
  const query = useQuery({
    queryKey: ['notification-announcement', me.id, me.role, notificationId],
    queryFn: async ({ signal }) =>
      notificationAnnouncementSchema.parse(
        await api(`/notifications/${uuidSchema.parse(notificationId)}/announcement`, { signal }),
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
      <PageHeader title="قراءة الإعلان" />
      <Link className={buttonClasses('outline')} href={`${root}/notifications`}>
        العودة للإشعارات
      </Link>
      <div className="mt-4">
        <QueryState query={query}>
          {(data) => (
            <Card data-notification-announcement className="break-words [overflow-wrap:anywhere]">
              <h2 className="text-xl font-bold">{data.title}</h2>
              <p className="mt-2 text-sm text-muted">
                {data.branchName} · {data.targetName}
              </p>
              <p className="mt-4 whitespace-pre-wrap">{data.body}</p>
              <p className="mt-4 text-xs text-muted">{formatDateTime(data.publishedAt)}</p>
            </Card>
          )}
        </QueryState>
      </div>
    </div>
  )
}
