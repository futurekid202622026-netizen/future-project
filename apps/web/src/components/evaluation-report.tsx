'use client'
import { evaluationReportSchema, notificationEvaluationSchema } from '@fk/shared'
import { Alert, Button, Card, PageHeader, buttonClasses } from '@fk/ui'
import { useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { formatDateTime, formatMonth } from '@/lib/format'
import { useMe } from '@/lib/session'
import { QueryState } from './query-state'

export function EvaluationReportView({
  id,
  notification = false,
}: {
  id: string
  notification?: boolean
}) {
  const me = useMe()
  const query = useQuery({
    queryKey: ['evaluation-report', me.id, id, notification],
    queryFn: async ({ signal }) => {
      const data = await api(
        notification ? `/notifications/${id}/evaluation` : `/portal/evaluations/${id}`,
        { signal },
      )
      return notification
        ? notificationEvaluationSchema.parse(data)
        : evaluationReportSchema.parse(data)
    },
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 5000,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  })
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="تقرير التقييم الشهري" />
      <div className="mb-4 flex flex-wrap gap-2 print:hidden">
        <Link className={buttonClasses('outline')} href="/portal/notifications">
          العودة للإشعارات
        </Link>
        <Button
          variant="outline"
          disabled={!query.isSuccess || query.isFetching}
          onClick={() =>
            void (async () => {
              const result = await query.refetch()
              if (result.isError || !result.data) {
                toast.error('التقرير لم يعد متاحًا')
                return
              }
              window.print()
            })()
          }
        >
          طباعة أو حفظ PDF
        </Button>
      </div>
      <QueryState query={query}>
        {(item) => (
          <Card data-evaluation-report className="grid gap-4 break-words">
            <h2 className="text-xl font-bold">{item.studentName}</h2>
            <p>
              {item.branchName} · {formatMonth(item.month)}
            </p>
            <p className="text-sm text-muted">نُشر في {formatDateTime(item.publishedAt)}</p>
            <Alert>متوسط التقييم: {item.averageScore} / 5</Alert>
            <ul className="grid gap-3">
              {item.criteria.map((c) => (
                <li key={c.name}>
                  <p className="font-semibold">
                    {c.name}: {c.score} / 5
                  </p>
                  {c.note ? <p className="whitespace-pre-wrap text-sm">{c.note}</p> : null}
                </li>
              ))}
            </ul>
            {item.overallNote ? <p className="whitespace-pre-wrap">{item.overallNote}</p> : null}
          </Card>
        )}
      </QueryState>
      <style jsx global>{`
        @media print {
          body * {
            visibility: hidden;
          }
          [data-evaluation-report],
          [data-evaluation-report] * {
            visibility: visible;
          }
          [data-evaluation-report] {
            position: absolute;
            top: 0;
            left: 0;
            width: 100%;
            box-shadow: none;
            border: 0;
          }
        }
      `}</style>
    </div>
  )
}
