'use client'
import { Badge, Button, Dialog } from '@fk/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { formatMonth } from '@/lib/format'
import { useMe } from '@/lib/session'
import { QueryState } from './query-state'

type Draft = {
  id: string
  month: string
  overallNote: string
  fingerprint: string
  publishedReportId: string | null
  publishedFingerprint: string | null
  publicationRevision: string
  criteria: { name: string; score: number; note: string }[]
}

export function EvaluationPublication({
  evaluation,
  studentId,
}: {
  evaluation: Draft
  studentId: string
}) {
  const me = useMe(),
    client = useQueryClient(),
    [open, setOpen] = useState(false)
  const query = useQuery({
    queryKey: ['evaluation-review', me.id, evaluation.id],
    queryFn: ({ signal }) => api<Draft>(`/evaluations/${evaluation.id}`, { signal }),
    enabled: open && me.role === 'super_admin',
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
  const action = useMutation({
    mutationFn: (operation: 'publish' | 'withdraw') => {
      const draft = query.data
      if (!draft || query.isFetching || query.isError) throw new Error('افتح المراجعة من جديد')
      return api(`/evaluations/${evaluation.id}/${operation}`, {
        method: 'POST',
        body: {
          expectedFingerprint: draft.fingerprint,
          expectedPublishedReportId: draft.publishedReportId,
          expectedPublicationRevision: draft.publicationRevision,
        },
      })
    },
    onSuccess: async (_data, operation) => {
      setOpen(false)
      toast.success(operation === 'publish' ? 'تم نشر تقرير التقييم للأسرة' : 'تم سحب نشر التقرير')
      await client.invalidateQueries({ queryKey: ['evaluations', studentId] })
      await client.invalidateQueries({ queryKey: ['notification-inbox'] })
    },
    onError: async (error) => {
      setOpen(false)
      toast.error(errorMessage(error))
      await client.invalidateQueries({ queryKey: ['evaluations', studentId] })
    },
  })
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <Badge tone={evaluation.publishedReportId ? 'info' : 'neutral'}>
        {!evaluation.publishedReportId
          ? 'مسودة غير منشورة'
          : evaluation.fingerprint === evaluation.publishedFingerprint
            ? 'منشور للأسرة'
            : 'تعديلات لم تُنشر؛ الأسرة ترى النسخة السابقة'}
      </Badge>
      {me.role === 'super_admin' ? (
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
          مراجعة ونشر التقرير
        </Button>
      ) : null}
      <Dialog open={open} onOpenChange={setOpen} title="مراجعة تقرير التقييم" wide>
        <QueryState query={query}>
          {(draft) => (
            <div className="grid gap-4">
              <h3 className="font-bold">تقييم {formatMonth(draft.month)}</h3>
              <p className="text-sm text-muted">
                سيظهر التقرير التالي للأسرة المخولة بمتابعة التعليم. راجع الدرجات والملاحظات قبل
                النشر. تعديل المسودة لاحقًا لا يغير النسخة المنشورة.
              </p>
              <ul className="grid gap-3">
                {draft.criteria.map((c) => (
                  <li key={c.name}>
                    <p>
                      {c.name}: {c.score} / 5
                    </p>
                    {c.note ? <p className="text-sm text-muted">{c.note}</p> : null}
                  </li>
                ))}
              </ul>
              {draft.overallNote ? (
                <p className="whitespace-pre-wrap break-words">{draft.overallNote}</p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button
                  loading={action.isPending}
                  disabled={
                    query.isFetching ||
                    !draft.criteria.length ||
                    draft.fingerprint === draft.publishedFingerprint
                  }
                  onClick={() => action.mutate('publish')}
                >
                  نشر التقرير وإرسال التنبيه
                </Button>
                {draft.publishedReportId ? (
                  <Button
                    variant="outline"
                    disabled={action.isPending || query.isFetching}
                    onClick={() => action.mutate('withdraw')}
                  >
                    سحب نشر التقرير
                  </Button>
                ) : null}
              </div>
            </div>
          )}
        </QueryState>
      </Dialog>
    </div>
  )
}
