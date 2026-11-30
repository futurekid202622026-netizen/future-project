'use client'

import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  Input,
  Select,
  Stat,
  Textarea,
} from '@fk/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Star, ThumbsDown, ThumbsUp, Trash2 } from 'lucide-react'
import { RadioGroup } from 'radix-ui'
import { useState } from 'react'
import { toast } from 'sonner'
import { EvaluationPublication } from '@/components/evaluation-publication'
import { QueryState } from '@/components/query-state'
import { api, type Page } from '@/lib/api'
import { can, canWrite, useMe } from '@/lib/session'
import { errorMessage } from '@/lib/errors'
import { addDays, ATTENDANCE_LABELS, formatDate, formatMonth, thisMonth, today } from '@/lib/format'
import { usePagedList } from '@/lib/hooks'

type AttendanceRow = {
  id: string
  date: string
  status: 'present' | 'absent' | 'late'
  note: string
  checkIn: string | null
}

export function AttendanceTab({ studentId }: { studentId: string }) {
  const from = addDays(today(), -30)
  const query = useQuery({
    queryKey: ['student-attendance', studentId, from],
    queryFn: ({ signal }) =>
      api<Page<AttendanceRow>>('/attendance/students', {
        query: { studentId, from, to: today(), limit: 100 },
        signal,
      }),
  })
  return (
    <QueryState query={query}>
      {(data) => {
        const count = (status: string) => data.items.filter((row) => row.status === status).length
        const total = data.items.length
        return (
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat
                label="آخر 30 يوماً"
                value={
                  total ? `${Math.round(((count('present') + count('late')) / total) * 100)}%` : '—'
                }
                hint="نسبة الحضور"
              />
              <Stat label="حاضر" value={count('present')} tone="success" />
              <Stat label="متأخر" value={count('late')} tone="warning" />
              <Stat label="غائب" value={count('absent')} tone="danger" />
            </div>
            {total ? (
              <Card>
                <ul className="divide-y divide-border text-sm">
                  {data.items.map((row) => (
                    <li key={row.id} className="flex items-center justify-between gap-2 py-2">
                      <span>{formatDate(row.date)}</span>
                      <span className="flex items-center gap-2">
                        {row.note ? <span className="text-muted">{row.note}</span> : null}
                        <Badge
                          tone={
                            row.status === 'present'
                              ? 'success'
                              : row.status === 'late'
                                ? 'warning'
                                : 'danger'
                          }
                        >
                          {ATTENDANCE_LABELS[row.status]}
                        </Badge>
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>
            ) : (
              <EmptyState title="لا يوجد حضور مسجل في آخر 30 يوماً" />
            )}
          </div>
        )
      }}
    </QueryState>
  )
}

type Evaluation = {
  id: string
  month: string
  ageGroup: string
  overallNote: string
  averageScore: number | null
  fingerprint: string
  publishedReportId: string | null
  publishedFingerprint: string | null
  publicationRevision: string
  evaluatedByName: string | null
  criteria: { name: string; score: number; note: string }[]
}

export function EvaluationsTab({ studentId, canWrite }: { studentId: string; canWrite: boolean }) {
  const me = useMe()
  const canReadScores = me.role !== 'custom_staff' || can(me, 'students.evaluations.save')
  const [editing, setEditing] = useState<Evaluation | 'new' | null>(null)
  const query = usePagedList<Evaluation>(
    ['evaluations', studentId, canReadScores],
    '/evaluations',
    { studentId },
    24,
  )
  return (
    <div className="flex flex-col gap-4">
      {canWrite ? (
        <div className="flex justify-end">
          <Button size="sm" onClick={() => setEditing('new')}>
            <Plus className="size-4" aria-hidden />
            تقييم هذا الشهر
          </Button>
        </div>
      ) : null}
      <QueryState query={query}>
        {() =>
          query.items.length ? (
            <div className="grid gap-4 md:grid-cols-2">
              {query.items.map((evaluation) => (
                <Card key={evaluation.id}>
                  <EvaluationPublication evaluation={evaluation} studentId={studentId} />
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="font-bold">{formatMonth(evaluation.month)}</h3>
                    <Badge tone="brand">
                      <Star className="size-3" aria-hidden /> {evaluation.averageScore ?? '—'} / 5
                    </Badge>
                  </div>
                  <ul className="flex flex-col gap-2 text-sm">
                    {evaluation.criteria.map((criterion) => (
                      <li key={criterion.name}>
                        <div className="flex items-center justify-between">
                          <span>{criterion.name}</span>
                          <span className="tabular-nums text-muted">{criterion.score}/5</span>
                        </div>
                        <div className="mt-1 h-1.5 rounded-full bg-fg/8" aria-hidden>
                          <div
                            className="h-full rounded-full bg-primary"
                            style={{ width: `${(criterion.score / 5) * 100}%` }}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                  {evaluation.overallNote ? (
                    <p className="mt-3 text-sm text-muted">{evaluation.overallNote}</p>
                  ) : null}
                  <div className="mt-3 flex items-center justify-between text-xs text-muted">
                    <span>
                      {evaluation.evaluatedByName ? `بواسطة ${evaluation.evaluatedByName}` : ''}
                    </span>
                    {canWrite ? (
                      <Button size="sm" variant="ghost" onClick={() => setEditing(evaluation)}>
                        تعديل
                      </Button>
                    ) : null}
                  </div>
                </Card>
              ))}
            </div>
          ) : (
            <EmptyState title="لا توجد تقييمات بعد" />
          )
        }
      </QueryState>
      {query.hasNextPage ? (
        <Button
          variant="outline"
          loading={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          تقييمات أقدم
        </Button>
      ) : null}
      {editing && canWrite ? (
        <EvaluationDialog
          studentId={studentId}
          evaluation={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  )
}

function EvaluationDialog({
  studentId,
  evaluation,
  onClose,
}: {
  studentId: string
  evaluation: Evaluation | null
  onClose: () => void
}) {
  const client = useQueryClient()
  const [ageGroup, setAgeGroup] = useState(evaluation?.ageGroup ?? 'general')
  const [criteria, setCriteria] = useState(evaluation?.criteria ?? null)
  const [note, setNote] = useState(evaluation?.overallNote ?? '')
  const template = useQuery({
    queryKey: ['criteria', ageGroup],
    queryFn: ({ signal }) =>
      api<{ criteria: { name: string; score: number; note: string }[] }>('/evaluations/criteria', {
        query: { ageGroup },
        signal,
      }),
    enabled: !evaluation,
  })
  const rows = criteria ?? template.data?.criteria ?? []
  const month = evaluation?.month ?? thisMonth()
  const save = useMutation({
    mutationFn: () =>
      api(`/evaluations/students/${studentId}/months/${month}`, {
        method: 'PUT',
        body: {
          ageGroup,
          criteria: rows.map(({ name, score, note: n }) => ({ name, score, note: n })),
          overallNote: note,
        },
      }),
    onSuccess: async () => {
      toast.success('تم حفظ مسودة التقييم')
      await client.invalidateQueries({ queryKey: ['evaluations', studentId] })
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const setScore = (index: number, score: number) =>
    setCriteria(rows.map((row, i) => (i === index ? { ...row, score } : row)))

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`تقييم ${formatMonth(month)}`}
      wide
      footer={
        <Button loading={save.isPending} disabled={!rows.length} onClick={() => save.mutate()}>
          حفظ المسودة
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted">
          الحفظ يعدّل المسودة فقط. نشر التقرير للأسرة يتم بعد المراجعة بواسطة مدير النظام.
        </p>
        {!evaluation ? (
          <Field label="الفئة العمرية">
            {(props) => (
              <Select
                {...props}
                value={ageGroup}
                onChange={(e) => {
                  setAgeGroup(e.target.value)
                  setCriteria(null)
                }}
              >
                <option value="general">عام</option>
                <option value="2-3">2–3 سنوات</option>
                <option value="3-4">3–4 سنوات</option>
                <option value="4-5">4–5 سنوات</option>
              </Select>
            )}
          </Field>
        ) : null}
        <ul className="flex flex-col gap-3">
          {rows.map((row, index) => (
            <li
              key={row.name}
              className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
            >
              <span className="text-sm font-medium">{row.name}</span>
              <RadioGroup.Root
                className="flex gap-1"
                dir="rtl"
                aria-label={row.name}
                value={String(row.score)}
                onValueChange={(value) => setScore(index, Number(value))}
              >
                {[0, 1, 2, 3, 4, 5].map((score) => (
                  <RadioGroup.Item
                    key={score}
                    value={String(score)}
                    onFocus={() => setScore(index, score)}
                    aria-label={`الدرجة ${score} من 5`}
                    className="size-10 rounded-(--radius-control) border border-border text-sm font-medium aria-checked:border-primary aria-checked:bg-primary aria-checked:text-primary-fg"
                  >
                    {score}
                  </RadioGroup.Item>
                ))}
              </RadioGroup.Root>
            </li>
          ))}
        </ul>
        <Field label="ملاحظة عامة">
          {(props) => (
            <Textarea {...props} value={note} onChange={(e) => setNote(e.target.value)} />
          )}
        </Field>
      </div>
    </Dialog>
  )
}

type Note = {
  id: string
  type: 'positive' | 'negative'
  description: string
  occurredOn: string
  reportedByName: string | null
}

export function BehaviorTab({ studentId, canDelete }: { studentId: string; canDelete: boolean }) {
  const write = canWrite(useMe(), 'behavior')
  const client = useQueryClient()
  const [adding, setAdding] = useState(false)
  const [deleting, setDeleting] = useState<Note | null>(null)
  const [v, setV] = useState({ type: 'positive', description: '', occurredOn: today() })
  const query = usePagedList<Note>(['behavior', studentId], '/behavior', { studentId })
  const refresh = () => client.invalidateQueries({ queryKey: ['behavior', studentId] })
  const add = useMutation({
    mutationFn: () => api('/behavior', { method: 'POST', body: { studentId, ...v } }),
    onSuccess: async () => {
      setAdding(false)
      setV({ type: 'positive', description: '', occurredOn: today() })
      await refresh()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const remove = useMutation({
    mutationFn: (id: string) => api(`/behavior/${id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      setDeleting(null)
      await refresh()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end">
        <Button size="sm" disabled={!write} onClick={() => setAdding(true)}>
          <Plus className="size-4" aria-hidden />
          ملاحظة سلوك
        </Button>
      </div>
      <QueryState query={query}>
        {() =>
          query.items.length ? (
            <Card>
              <ul className="divide-y divide-border">
                {query.items.map((note) => (
                  <li key={note.id} className="flex items-start gap-3 py-3">
                    {note.type === 'positive' ? (
                      <ThumbsUp
                        className="mt-0.5 size-5 shrink-0 text-success-fg"
                        aria-label="إيجابي"
                      />
                    ) : (
                      <ThumbsDown
                        className="mt-0.5 size-5 shrink-0 text-danger-fg"
                        aria-label="سلبي"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-sm">{note.description}</p>
                      <p className="text-xs text-muted">
                        {formatDate(note.occurredOn)}{' '}
                        {note.reportedByName ? `· ${note.reportedByName}` : ''}
                      </p>
                    </div>
                    {canDelete ? (
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="حذف الملاحظة"
                        className="text-danger-fg"
                        disabled={remove.isPending}
                        onClick={() => setDeleting(note)}
                      >
                        <Trash2 className="size-4" aria-hidden />
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </Card>
          ) : (
            <EmptyState title="لا توجد ملاحظات سلوك" />
          )
        }
      </QueryState>
      {query.hasNextPage ? (
        <Button
          variant="outline"
          loading={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          ملاحظات أقدم
        </Button>
      ) : null}
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="حذف ملاحظة السلوك؟"
        description={deleting?.description}
        danger
        confirmLabel="حذف الملاحظة"
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
      <Dialog
        open={adding}
        onOpenChange={setAdding}
        title="ملاحظة سلوك"
        footer={
          <Button
            loading={add.isPending}
            disabled={v.description.trim().length < 3}
            onClick={() => add.mutate()}
          >
            حفظ
          </Button>
        }
      >
        <div className="flex flex-col gap-4">
          <Field label="النوع">
            {(props) => (
              <Select
                {...props}
                value={v.type}
                onChange={(e) => setV({ ...v, type: e.target.value })}
              >
                <option value="positive">إيجابي</option>
                <option value="negative">يحتاج متابعة</option>
              </Select>
            )}
          </Field>
          <Field label="الوصف" required>
            {(props) => (
              <Textarea
                {...props}
                value={v.description}
                onChange={(e) => setV({ ...v, description: e.target.value })}
              />
            )}
          </Field>
          <Field label="التاريخ">
            {(props) => (
              <Input
                {...props}
                type="date"
                max={today()}
                value={v.occurredOn}
                onChange={(e) => setV({ ...v, occurredOn: e.target.value })}
              />
            )}
          </Field>
        </div>
      </Dialog>
    </div>
  )
}
