'use client'
import { canOperation } from '@fk/shared'
import { Alert, Button, Card, Dialog } from '@fk/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { today } from '@/lib/format'
import { useMe } from '@/lib/session'
import { QueryState } from './query-state'
export function AttendanceAbsenceApproval({
  classId,
  date,
  dirty,
  blocked,
  timezone,
}: {
  classId: string
  date: string
  dirty: boolean
  blocked: boolean
  timezone: string
}) {
  const me = useMe(),
    client = useQueryClient(),
    [open, setOpen] = useState(false)
  const allowed = canOperation(me.role, me.permissions, 'attendance.approve')
  const currentDay = date === today(timezone)
  const query = useQuery({
    queryKey: ['attendance-absence-review', me.id, classId, date],
    queryFn: ({ signal }) =>
      api<{
        fingerprint: string
        missingCount: number
        total: number
        absent: { studentId: string; studentName: string; approved: boolean }[]
      }>(`/attendance/classes/${classId}/days/${date}/absence-review`, { signal }),
    enabled: open && allowed && currentDay && !blocked && !dirty,
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: 'always',
  })
  const approve = useMutation({
    mutationFn: () =>
      api(`/attendance/classes/${classId}/days/${date}/approve-absence`, {
        method: 'POST',
        body: { expectedFingerprint: query.data!.fingerprint },
      }),
    onSuccess: () => {
      toast.success('تم اعتماد الغياب وتجهيز التنبيهات للمخولين')
      setOpen(false)
      void client.invalidateQueries({ queryKey: ['roster', classId, date] })
      void client.invalidateQueries({ queryKey: ['notification-inbox'] })
    },
    onError: (error) => {
      toast.error(errorMessage(error))
      setOpen(false)
    },
  })
  if (!allowed) return null
  return (
    <Card className="grid gap-3">
      <p className="font-semibold">مراجعة الغياب قبل تنبيه الأهل</p>
      <p className="text-sm text-muted">
        لن يُعتبر الطفل غير المسجل غائبًا. احفظ حالة كل الأطفال، ثم راجع الغياب واعتمده لإرسال
        التنبيهات.
      </p>
      <Button
        variant="outline"
        disabled={blocked || dirty || !currentDay || approve.isPending}
        onClick={() => setOpen(true)}
      >
        مراجعة واعتماد الغياب
      </Button>
      {dirty ? <p className="text-sm text-muted">احفظ التغييرات أولًا.</p> : null}
      {!currentDay ? (
        <p className="text-sm text-muted">اعتماد الغياب وإرسال تنبيهاته متاح ليوم اليوم فقط.</p>
      ) : null}
      <Dialog
        open={open && allowed && !blocked && !dirty}
        onOpenChange={(v) => {
          if (!approve.isPending) setOpen(v)
        }}
        title="مراجعة الغياب"
      >
        <QueryState query={query}>
          {(data) => (
            <div className="grid gap-3">
              <p>
                عدد الأطفال: {data.total} · الغياب المسجل: {data.absent.length}
              </p>
              {data.missingCount ? (
                <Alert tone="danger">
                  يوجد {data.missingCount} طفل لم تسجل حالته. أكمل الكشف واحفظه قبل الاعتماد.
                </Alert>
              ) : null}
              {data.absent.length ? (
                <ul className="list-inside list-disc">
                  {data.absent.map((row) => (
                    <li key={row.studentId}>
                      {row.studentName}
                      {row.approved ? ' — معتمد سابقًا' : ''}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>لا يوجد غياب مسجل للاعتماد.</p>
              )}
              <Button
                disabled={
                  !!data.missingCount ||
                  !data.total ||
                  !data.absent.some((r) => !r.approved) ||
                  query.isFetching ||
                  query.isError
                }
                loading={approve.isPending}
                onClick={() => approve.mutate()}
              >
                تأكيد الغياب وإرسال التنبيهات
              </Button>
            </div>
          )}
        </QueryState>
      </Dialog>
    </Card>
  )
}
