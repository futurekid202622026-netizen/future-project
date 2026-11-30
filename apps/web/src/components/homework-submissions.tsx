'use client'

import {
  HOMEWORK_ATTACHMENT_ACCEPT,
  type NurseryHomeworkRoster,
  type NurseryHomeworkRow,
  type NurseryHomeworkSubmission,
} from '@fk/shared'
import { Alert, Badge, Button, Dialog, Field, Select, Textarea } from '@fk/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import { useState } from 'react'
import { toast } from 'sonner'
import { api, download } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { formatDateTime } from '@/lib/format'
import { requestNavigation } from '@/lib/navigation'
import { canWrite, useMe } from '@/lib/session'
import { DraftGuard } from './draft-guard'
import { QueryState } from './query-state'

type Detail = { submission: NurseryHomeworkSubmission | null }
const labels = { submitted: 'بانتظار المراجعة', returned: 'مطلوب تعديل', reviewed: 'تمت المراجعة' }
const rosterFilters = [
  ['all', 'كل الطلاب'],
  ['not_submitted', 'لم يسلّم'],
  ['submitted', labels.submitted],
  ['late', 'سلّم بعد الموعد'],
  ['returned', labels.returned],
  ['reviewed', labels.reviewed],
] as const

function Attachment({
  attachment,
  path,
}: {
  attachment: NurseryHomeworkSubmission['attachment']
  path: string
}) {
  const file = useMutation({
    mutationFn: () => download(`${path}/attachment`, 'homework-answer'),
    onError: (error) => toast.error(errorMessage(error)),
  })
  if (!attachment) return null
  if (attachment.scanStatus === 'pending') return <Badge tone="info">جاري فحص المرفق</Badge>
  if (attachment.scanStatus !== 'clean')
    return <Alert tone="warning">تعذّر قبول المرفق. يمكن لولي الأمر تسليم ملف آخر.</Alert>
  return (
    <Button variant="outline" size="sm" loading={file.isPending} onClick={() => file.mutate()}>
      تنزيل مرفق الإجابة
    </Button>
  )
}

function SubmissionStatus({ row }: { row: NurseryHomeworkRow }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Badge
        tone={
          row.status === 'reviewed' ? 'success' : row.status === 'returned' ? 'warning' : 'info'
        }
      >
        {labels[row.status]}
      </Badge>
      {row.late ? <Badge tone="warning">تسليم بعد الموعد</Badge> : null}
      <span className="text-xs text-muted">{formatDateTime(row.submittedAt)}</span>
    </div>
  )
}

export function ParentHomeworkSubmission({
  childId,
  lessonId,
  actor,
}: {
  childId: string
  lessonId: string
  actor: string
}) {
  const client = useQueryClient()
  const key = ['nursery-homework-family', actor, childId, lessonId]
  const path = `/portal/children/${childId}/lessons/${lessonId}/submission`
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api<Detail>(path, { signal }),
    gcTime: 0,
    refetchInterval: 5000,
    retry: false,
  })
  const [draft, setDraft] = useState<string | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const submission = query.data?.submission
  const answer = draft ?? submission?.answer ?? ''
  const scanStatus = submission?.attachment?.scanStatus
  const editable =
    query.isSuccess &&
    (!submission ||
      submission.status === 'returned' ||
      (submission.status === 'submitted' && (scanStatus === 'failed' || scanStatus === 'infected')))
  const save = useMutation({
    mutationFn: () => {
      const expectedRevision = submission?.revision ?? '0'
      if (file) {
        const form = new FormData()
        form.set('expectedRevision', expectedRevision)
        form.set('answer', answer)
        form.set('file', file)
        return api<Detail>(`${path}/attachment`, { method: 'POST', form })
      }
      return api<Detail>(path, {
        method: 'PUT',
        body: { expectedRevision, answer },
      })
    },
    onSuccess: (data) => {
      client.setQueryData(key, data)
      setDraft(null)
      setFile(null)
      toast.success('تم تسليم الإجابة')
    },
    onError: (error) => {
      toast.error(errorMessage(error))
      void query.refetch()
    },
  })
  const valid = editable && (!!answer.trim() || !!file) && !save.isPending
  return (
    <section className="grid gap-3 rounded-xl border border-border p-3" aria-label="إجابة الواجب">
      <h3 className="font-bold">إجابة الواجب</h3>
      <QueryState query={query}>
        {({ submission: current }) => (
          <>
            {current ? <SubmissionStatus row={current} /> : null}
            {current ? <Attachment attachment={current.attachment} path={path} /> : null}
            {current?.feedback ? (
              <Alert tone={current.status === 'returned' ? 'warning' : 'info'}>
                <p className="font-semibold">ملاحظات المعلم</p>
                <p className="break-words whitespace-pre-wrap">{current.feedback}</p>
              </Alert>
            ) : null}
            {editable ? (
              <>
                <DraftGuard
                  dirty={!!file || (draft !== null && draft !== (current?.answer ?? ''))}
                  canSave={false}
                  save={async () => {}}
                  discard={() => {
                    setDraft(null)
                    setFile(null)
                  }}
                />
                <Field label="اكتب الإجابة">
                  {(props) => (
                    <Textarea
                      {...props}
                      rows={4}
                      maxLength={5000}
                      value={answer}
                      disabled={save.isPending}
                      onChange={(e) => setDraft(e.target.value)}
                    />
                  )}
                </Field>
                <Field
                  label="رفع مرفق الإجابة"
                  hint={
                    current?.attachment
                      ? 'إعادة التسليم تستبدل المرفق السابق. ارفع الملف مرة أخرى لو محتاج تضيفه.'
                      : 'اكتب الإجابة أو ارفع صورة أو PDF حتى 15 ميجابايت.'
                  }
                >
                  {(props) => (
                    <input
                      {...props}
                      type="file"
                      accept={HOMEWORK_ATTACHMENT_ACCEPT}
                      disabled={save.isPending}
                      className="block w-full text-sm file:me-2 file:cursor-pointer file:rounded-lg file:border file:border-border file:bg-surface file:px-3 file:py-2"
                      onChange={(event) => {
                        const selected = event.target.files?.[0] ?? null
                        event.target.value = ''
                        if (selected && selected.size > 15 * 1024 * 1024) {
                          toast.error('حجم الملف أكبر من 15 ميجابايت')
                          return
                        }
                        if (selected) setFile(selected)
                      }}
                    />
                  )}
                </Field>
                {file ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="break-all text-sm">{file.name}</span>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={save.isPending}
                      onClick={() => setFile(null)}
                    >
                      إزالة المرفق
                    </Button>
                  </div>
                ) : null}
                <Button disabled={!valid} loading={save.isPending} onClick={() => save.mutate()}>
                  {current ? 'إعادة التسليم' : 'تسليم الإجابة'}
                </Button>
              </>
            ) : current?.answer ? (
              <p className="break-words whitespace-pre-wrap">{current.answer}</p>
            ) : null}
          </>
        )}
      </QueryState>
    </section>
  )
}

export function StaffHomeworkSubmissions({
  lessonId,
  title,
  actor,
  writable,
  onClose,
}: {
  lessonId: string
  title: string
  actor: string
  writable: boolean
  onClose: () => void
}) {
  const client = useQueryClient()
  const [selected, setSelected] = useState<string | null>(null)
  const [filter, setFilter] = useState('all')
  const path = `/lms/lessons/${lessonId}/submissions`
  const listKey = ['nursery-homework-roster', actor, lessonId]
  const query = useQuery({
    queryKey: listKey,
    queryFn: ({ signal }) =>
      api<NurseryHomeworkRoster>(`/lms/lessons/${lessonId}/homework-roster`, { signal }),
    gcTime: 0,
    refetchInterval: selected ? false : 5000,
    retry: false,
  })
  return (
    <Dialog
      open
      wide
      title="متابعة الواجب"
      description={title}
      onOpenChange={(open) => !open && requestNavigation(onClose)}
    >
      {selected ? (
        <>
          <Button variant="ghost" onClick={() => requestNavigation(() => setSelected(null))}>
            الرجوع لكشف الفصل
          </Button>
          <ReviewHomework
            key={selected}
            path={`${path}/${selected}`}
            actor={actor}
            writable={writable}
            onSaved={() => void client.invalidateQueries({ queryKey: listKey })}
          />
        </>
      ) : (
        <QueryState query={query}>
          {({ items, published }) => {
            if (!items.length)
              return published ? (
                <p className="py-6 text-center text-muted">مفيش طلاب نشطين في الفصل.</p>
              ) : (
                <Alert>انشر الواجب للأهل عشان تبدأ متابعة التسليم.</Alert>
              )
            const delivered = items.filter((item) => item.status !== 'not_submitted').length
            const visible = items.filter(
              (item) =>
                filter === 'all' || (filter === 'late' ? item.late : item.status === filter),
            )
            return (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  {published ? (
                    <p className="text-sm font-semibold">
                      سلّم {delivered} من {items.length} · لم يسلّم {items.length - delivered}
                    </p>
                  ) : (
                    <p className="text-sm text-muted">الواجب غير منشور. دي الإجابات المحفوظة.</p>
                  )}
                  <Field label="حالة التسليم">
                    {(props) => (
                      <Select
                        {...props}
                        value={filter}
                        onChange={(event) => setFilter(event.target.value)}
                      >
                        {rosterFilters.map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                </div>
                {visible.length ? (
                  <ul className="divide-y divide-border" aria-label="كشف الفصل للواجب">
                    {visible.map((item) => (
                      <li
                        key={item.studentId}
                        className="flex flex-wrap items-center justify-between gap-2 py-3"
                      >
                        <div className="grid min-w-0 gap-1">
                          <p className="break-words font-semibold">{item.studentName}</p>
                          {item.status === 'not_submitted' ? (
                            <Badge tone="neutral">لم يسلّم</Badge>
                          ) : (
                            <SubmissionStatus row={item} />
                          )}
                        </div>
                        {item.status !== 'not_submitted' ? (
                          <Button
                            variant="outline"
                            onClick={() => setSelected(item.studentId)}
                            aria-label={`عرض إجابة ${item.studentName}`}
                          >
                            عرض الإجابة
                          </Button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="py-6 text-center text-muted">مفيش طلاب بالحالة دي.</p>
                )}
              </>
            )
          }}
        </QueryState>
      )}
    </Dialog>
  )
}

export function HomeworkReviewPage({
  lessonId,
  studentId,
}: {
  lessonId: string
  studentId: string
}) {
  const me = useMe()
  return (
    <div className="mx-auto grid max-w-3xl gap-4">
      <Link className="text-link underline" href="/app/notifications">
        الرجوع للإشعارات
      </Link>
      <h1 className="text-xl font-bold">مراجعة إجابة الواجب</h1>
      <ReviewHomework
        path={`/lms/lessons/${lessonId}/submissions/${studentId}`}
        actor={me.id}
        writable={canWrite(me, 'lms')}
      />
    </div>
  )
}

function ReviewHomework({
  path,
  actor,
  writable,
  onSaved,
}: {
  path: string
  actor: string
  writable: boolean
  onSaved?: () => void
}) {
  const client = useQueryClient()
  const key = ['nursery-homework-review', actor, path]
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api<Detail>(path, { signal }),
    gcTime: 0,
    refetchInterval: 5000,
    retry: false,
  })
  const [feedback, setFeedback] = useState('')
  const save = useMutation({
    mutationFn: (decision: 'reviewed' | 'returned') =>
      api<Detail>(path, {
        method: 'PATCH',
        body: { expectedRevision: query.data?.submission?.revision, decision, feedback },
      }),
    onSuccess: (data) => {
      client.setQueryData(key, data)
      setFeedback('')
      onSaved?.()
      toast.success('تم حفظ الملاحظات')
    },
    onError: (error) => {
      toast.error(errorMessage(error))
      void query.refetch()
    },
  })
  return (
    <QueryState query={query}>
      {({ submission }) =>
        submission ? (
          <section className="grid gap-3" aria-label="مراجعة إجابة الواجب">
            <h3 className="font-bold">{submission.studentName}</h3>
            <SubmissionStatus row={submission} />
            {submission.answer ? (
              <p className="rounded-xl border border-border p-3 break-words whitespace-pre-wrap">
                {submission.answer}
              </p>
            ) : null}
            <Attachment attachment={submission.attachment} path={path} />
            {submission.feedback ? (
              <Alert>
                <p className="font-semibold">ملاحظات المعلم</p>
                <p className="break-words whitespace-pre-wrap">{submission.feedback}</p>
              </Alert>
            ) : null}
            {writable && submission.status === 'submitted' ? (
              <>
                <DraftGuard
                  dirty={!!feedback.trim()}
                  canSave={false}
                  save={async () => {}}
                  discard={() => setFeedback('')}
                />
                <Field label="ملاحظات للطفل وولي الأمر" required>
                  {(props) => (
                    <Textarea
                      {...props}
                      value={feedback}
                      rows={3}
                      maxLength={3000}
                      disabled={save.isPending}
                      onChange={(e) => setFeedback(e.target.value)}
                    />
                  )}
                </Field>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    disabled={!feedback.trim() || save.isPending}
                    loading={save.isPending && save.variables === 'returned'}
                    onClick={() => save.mutate('returned')}
                  >
                    إرجاع للتعديل
                  </Button>
                  <Button
                    disabled={
                      !feedback.trim() ||
                      save.isPending ||
                      (!!submission.attachment && submission.attachment.scanStatus !== 'clean')
                    }
                    loading={save.isPending && save.variables === 'reviewed'}
                    onClick={() => save.mutate('reviewed')}
                  >
                    حفظ المراجعة
                  </Button>
                </div>
              </>
            ) : null}
          </section>
        ) : (
          <p className="text-muted">الإجابة غير متاحة.</p>
        )
      }
    </QueryState>
  )
}
