'use client'

import {
  Alert,
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  PageHeader,
  Spinner,
  Stat,
  TabPanel,
  Tabs,
} from '@fk/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowRight,
  BookOpen,
  ExternalLink,
  FileText,
  Star,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react'
import Link from 'next/link'
import { useParams, useSearchParams } from 'next/navigation'
import { uuidSchema } from '@fk/shared'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { QueryState } from '@/components/query-state'
import { ParentHomeworkSubmission } from '@/components/homework-submissions'
import { api } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { age, ATTENDANCE_LABELS, formatDate, formatDateTime, formatMonth } from '@/lib/format'
import { requestNavigation } from '@/lib/navigation'
import { PORTAL_CHILD_FEATURES, portalActorKey, type PortalChild } from '@/lib/portal-rights'
import { useMe } from '@/lib/session'

export default function PortalChildPage() {
  const params = useSearchParams()
  const lesson = uuidSchema.safeParse(params.get('lesson'))
  return (
    <PortalChildDetails
      key={params.toString()}
      initialLessons={params.get('tab') === 'lessons'}
      initialLessonId={lesson.success ? lesson.data : null}
    />
  )
}
function PortalChildDetails({
  initialLessons,
  initialLessonId,
}: {
  initialLessons: boolean
  initialLessonId: string | null
}) {
  const { id } = useParams<{ id: string }>()
  const actor = portalActorKey(useMe())
  const client = useQueryClient()
  const [tab, setTab] = useState(initialLessons ? 'lessons' : 'attendance')
  const child = useQuery({
    queryKey: ['portal-child', actor, id],
    queryFn: ({ signal }) => api<PortalChild>(`/portal/children/${id}`, { signal }),
    staleTime: 0,
    refetchInterval: 5000,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  })
  const education = !child.isError && !child.isPaused && child.data?.capabilities.education === true
  const attendance =
    !child.isError && !child.isPaused && child.data?.capabilities.attendance === true
  useEffect(() => {
    let active = true
    if (
      !education ||
      !attendance ||
      !child.data?.capabilities.meetings ||
      !child.data?.capabilities.pickup
    ) {
      const queryKey = ['portal-children', actor]
      void client.cancelQueries({ queryKey }).then(() => {
        if (active) client.removeQueries({ queryKey })
      })
    }
    for (const [allowed, keys] of [
      [education, PORTAL_CHILD_FEATURES.education],
      [attendance, PORTAL_CHILD_FEATURES.attendance],
    ] as const) {
      if (!allowed) {
        for (const key of keys) {
          const queryKey = [key, actor, id]
          void client.cancelQueries({ queryKey }).then(() => {
            if (active) client.removeQueries({ queryKey })
          })
        }
      }
    }
    return () => {
      active = false
    }
  }, [
    actor,
    attendance,
    child.data?.capabilities.meetings,
    child.data?.capabilities.pickup,
    client,
    education,
    id,
  ])
  if (child.isError || child.isPaused) {
    return (
      <Alert tone="danger">
        {child.isPaused ? 'تعذر الاتصال بالخادم. تحقق من الإنترنت' : errorMessage(child.error)}{' '}
        <Link href="/portal" className="underline">
          الرجوع
        </Link>
      </Alert>
    )
  }
  if (child.isPending) return <Spinner />
  const c = child.data
  const tabs = [
    ...(attendance ? [{ value: 'attendance', label: 'الحضور' }] : []),
    ...(education
      ? [
          { value: 'evaluations', label: 'التقييمات' },
          { value: 'behavior', label: 'السلوك' },
          { value: 'lessons', label: 'الدروس' },
          { value: 'info', label: 'بيانات' },
        ]
      : []),
  ]
  const activeTab = tabs.some((item) => item.value === tab) ? tab : (tabs[0]?.value ?? '')
  return (
    <>
      <Link
        href="/portal"
        className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-fg"
      >
        <ArrowRight className="size-4" aria-hidden />
        أطفالي
      </Link>
      <PageHeader
        title={c.name}
        description={[
          education && c.dob ? age(c.dob) : null,
          c.className ?? 'بدون فصل',
          c.branchName,
        ]
          .filter(Boolean)
          .join(' · ')}
      />
      {c.capabilities.pickup ? (
        <Alert tone="success" className="mb-4">
          مسموح لك باستلام هذا الطفل وفق الحقوق السارية.{' '}
          <Link className="underline" href={`/portal/children/${id}/pickup`}>
            كارت ولي الأمر وتفويض الاستلام
          </Link>
        </Alert>
      ) : null}
      {tabs.length ? (
        <Tabs value={activeTab} onValueChange={setTab} items={tabs}>
          {attendance ? (
            <TabPanel value="attendance">
              <Attendance id={id} actor={actor} />
            </TabPanel>
          ) : null}
          {education ? (
            <>
              <TabPanel value="evaluations">
                <Evaluations id={id} actor={actor} />
              </TabPanel>
              <TabPanel value="behavior">
                <Behavior id={id} actor={actor} />
              </TabPanel>
              <TabPanel value="lessons">
                <Lessons
                  id={id}
                  actor={actor}
                  initialLessonId={initialLessonId}
                  canSubmit={c.capabilities.submitWork}
                />
              </TabPanel>
              <TabPanel value="info">
                <Card>
                  <dl className="grid gap-3 text-sm sm:grid-cols-2">
                    <div>
                      <dt className="text-muted">تاريخ الميلاد</dt>
                      <dd>{formatDate(c.dob)}</dd>
                    </div>
                    <div>
                      <dt className="text-muted">تاريخ الالتحاق</dt>
                      <dd>{formatDate(c.enrollmentDate)}</dd>
                    </div>
                  </dl>
                  <h2 className="mt-4 mb-2 font-bold">المسموح لهم بالاستلام (غير أولياء الأمور)</h2>
                  {c.pickups?.length ? (
                    <ul className="text-sm">
                      {c.pickups.map((p, index) => (
                        <li key={`${index}-${p.name}`}>
                          {p.name} {p.relation ? `(${p.relation})` : ''}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-muted">لا أحد.</p>
                  )}
                  <p className="mt-4 text-xs text-muted">
                    لتعديل أي بيانات تواصل مع إدارة الحضانة.
                  </p>
                </Card>
              </TabPanel>
            </>
          ) : null}
        </Tabs>
      ) : (
        <Card>
          <p className="text-sm text-muted">
            لا توجد أقسام متابعة متاحة ضمن حقوقك الحالية. تواصل مع إدارة الحضانة لتعديلها.
          </p>
        </Card>
      )}
    </>
  )
}

function Attendance({ id, actor }: { id: string; actor: string }) {
  const query = useQuery({
    queryKey: ['portal-attendance', actor, id],
    queryFn: ({ signal }) =>
      api<{
        summary: { present: number; absent: number; late: number; total: number }
        days: { date: string; status: string; note: string }[]
      }>(`/portal/children/${id}/attendance`, { signal }),
  })
  return (
    <QueryState query={query}>
      {(data) => (
        <div className="flex flex-col gap-4">
          <p className="text-sm text-muted">آخر 30 يوماً</p>
          <div className="grid grid-cols-3 gap-3">
            <Stat label="حاضر" value={data.summary.present} tone="success" />
            <Stat label="متأخر" value={data.summary.late} tone="warning" />
            <Stat label="غائب" value={data.summary.absent} tone="danger" />
          </div>
          {data.days.length ? (
            <Card className="p-0 sm:p-0">
              <ul className="divide-y divide-border text-sm">
                {data.days.map((day) => (
                  <li key={day.date} className="flex items-center justify-between px-4 py-2">
                    <span>{formatDate(day.date)}</span>
                    <span className="flex items-center gap-2">
                      {day.note ? <span className="text-muted">{day.note}</span> : null}
                      <Badge
                        tone={
                          day.status === 'present'
                            ? 'success'
                            : day.status === 'late'
                              ? 'warning'
                              : 'danger'
                        }
                      >
                        {ATTENDANCE_LABELS[day.status]}
                      </Badge>
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : (
            <EmptyState title="لا يوجد حضور مسجل" />
          )}
        </div>
      )}
    </QueryState>
  )
}

function Evaluations({ id, actor }: { id: string; actor: string }) {
  const query = useQuery({
    queryKey: ['portal-evaluations', actor, id],
    refetchInterval: 5000,
    retry: false,
    gcTime: 0,
    queryFn: ({ signal }) =>
      api<{
        items: {
          id: string
          month: string
          overallNote: string
          averageScore: string | number | null
          criteria: { name: string; score: number }[]
        }[]
      }>(`/portal/children/${id}/evaluations`, { signal }),
  })
  return (
    <QueryState query={query}>
      {(data) =>
        data.items.length ? (
          <div className="grid gap-4 md:grid-cols-2">
            {data.items.map((e) => (
              <Card key={e.id}>
                <Link href={`/portal/evaluations/${e.id}`} className="text-link underline">
                  فتح تقرير التقييم والطباعة
                </Link>
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="font-bold">{formatMonth(e.month)}</h3>
                  <Badge tone="brand">
                    <Star className="size-3" aria-hidden /> {e.averageScore ?? '—'} / 5
                  </Badge>
                </div>
                <ul className="flex flex-col gap-2 text-sm">
                  {e.criteria.map((c) => (
                    <li key={c.name}>
                      <div className="flex justify-between">
                        <span>{c.name}</span>
                        <span className="text-muted">{c.score}/5</span>
                      </div>
                      <div className="mt-1 h-1.5 rounded-full bg-fg/8" aria-hidden>
                        <div
                          className="h-full rounded-full bg-primary"
                          style={{ width: `${(c.score / 5) * 100}%` }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
                {e.overallNote ? <p className="mt-3 text-sm">{e.overallNote}</p> : null}
              </Card>
            ))}
          </div>
        ) : (
          <EmptyState title="لا توجد تقييمات بعد" />
        )
      }
    </QueryState>
  )
}

function Behavior({ id, actor }: { id: string; actor: string }) {
  const query = useQuery({
    queryKey: ['portal-behavior', actor, id],
    queryFn: ({ signal }) =>
      api<{ items: { id: string; type: string; description: string; occurredOn: string }[] }>(
        `/portal/children/${id}/behavior`,
        { signal },
      ),
  })
  return (
    <QueryState query={query}>
      {(data) =>
        data.items.length ? (
          <Card>
            <ul className="divide-y divide-border">
              {data.items.map((note) => (
                <li key={note.id} className="flex items-start gap-3 py-3">
                  {note.type === 'positive' ? (
                    <ThumbsUp
                      className="mt-0.5 size-5 shrink-0 text-success-fg"
                      aria-label="إيجابي"
                    />
                  ) : (
                    <ThumbsDown
                      className="mt-0.5 size-5 shrink-0 text-warning-fg"
                      aria-label="يحتاج متابعة"
                    />
                  )}
                  <div>
                    <p className="text-sm">{note.description}</p>
                    <p className="text-xs text-muted">{formatDate(note.occurredOn)}</p>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        ) : (
          <EmptyState title="لا توجد ملاحظات" />
        )
      }
    </QueryState>
  )
}

type LessonSummary = {
  id: string
  title: string
  homeworkText: string
  homeworkDueAt: string | null
  hasPdf: boolean
  videoUrl: string | null
}
type LessonDetail = {
  id: string
  title: string
  homeworkText: string
  homeworkDueAt: string | null
  pdfFileId: string | null
  videoUrl: string | null
  quizUrl: string | null
  meetingUrl: string | null
  textbookTitle: string | null
  pageFrom: number | null
  pageTo: number | null
}

function Lessons({
  id,
  actor,
  initialLessonId,
  canSubmit,
}: {
  id: string
  actor: string
  initialLessonId: string | null
  canSubmit: boolean
}) {
  const [open, setOpen] = useState<string | null>(initialLessonId)
  const query = useQuery({
    queryKey: ['portal-curriculum', actor, id],
    refetchInterval: 5000,
    queryFn: ({ signal }) =>
      api<{ items: { id: string; name: string; lessons: LessonSummary[] }[] }>(
        `/portal/children/${id}/curriculum`,
        { signal },
      ),
  })
  return (
    <>
      {open &&
      query.isSuccess &&
      query.data.items.some((subject) => subject.lessons.some((lesson) => lesson.id === open)) ? (
        <LessonDialog
          key={open}
          childId={id}
          actor={actor}
          lessonId={open}
          canSubmit={canSubmit}
          onClose={() => setOpen(null)}
        />
      ) : null}
      <QueryState query={query}>
        {(data) =>
          data.items.length ? (
            <div className="flex flex-col gap-4">
              {data.items.map((subject) => (
                <Card key={subject.id}>
                  <h3 className="mb-2 font-bold">{subject.name}</h3>
                  {subject.lessons.length ? (
                    <ul className="divide-y divide-border">
                      {subject.lessons.map((lesson) => (
                        <li key={lesson.id}>
                          <button
                            type="button"
                            onClick={() => setOpen(lesson.id)}
                            className="flex min-h-12 w-full items-center justify-between gap-2 py-2 text-start hover:text-link"
                          >
                            <span>{lesson.title}</span>
                            {lesson.homeworkText ? <Badge tone="info">واجب</Badge> : null}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-muted">لا توجد دروس منشورة بعد.</p>
                  )}
                </Card>
              ))}
            </div>
          ) : (
            <EmptyState icon={<BookOpen className="size-10" />} title="لا توجد دروس منشورة بعد" />
          )
        }
      </QueryState>
    </>
  )
}

function LessonDialog({
  lessonId,
  childId,
  actor,
  canSubmit,
  onClose,
}: {
  lessonId: string
  childId: string
  actor: string
  canSubmit: boolean
  onClose: () => void
}) {
  const lesson = useQuery({
    queryKey: ['portal-lesson', actor, childId, lessonId],
    refetchInterval: 5000,
    queryFn: ({ signal }) => api<LessonDetail>(`/portal/lessons/${lessonId}`, { signal }),
  })
  const [opening, setOpening] = useState(false)
  const active = useRef(true)
  const fileRequest = useRef<AbortController | null>(null)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
      fileRequest.current?.abort()
    }
  }, [])
  const l = lesson.isError ? undefined : lesson.data
  return (
    <Dialog
      open
      onOpenChange={(value) => !value && requestNavigation(onClose)}
      title={l?.title ?? 'الدرس'}
    >
      {!l ? (
        <QueryState query={lesson}>{() => null}</QueryState>
      ) : (
        <div className="flex flex-col gap-3 text-sm">
          {l.textbookTitle ? (
            <p>
              الكتاب: {l.textbookTitle}
              {l.pageFrom != null
                ? ` · صفحات ${l.pageFrom}${l.pageTo != null ? `–${l.pageTo}` : ''}`
                : ''}
            </p>
          ) : null}
          {l.homeworkText ? (
            <Alert tone="info">
              <p className="font-medium">الواجب</p>
              <p className="whitespace-pre-line">{l.homeworkText}</p>
              {l.homeworkDueAt ? (
                <p className="mt-1 text-xs text-muted">
                  التسليم: {formatDateTime(l.homeworkDueAt)}
                </p>
              ) : null}
            </Alert>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {l.pdfFileId ? (
              <Button
                variant="outline"
                loading={opening}
                onClick={async () => {
                  setOpening(true)
                  const controller = new AbortController()
                  fileRequest.current = controller
                  try {
                    const link = await api<{ url: string }>(`/files/${l.pdfFileId}/url`, {
                      signal: controller.signal,
                    })
                    if (active.current && !controller.signal.aborted)
                      window.open(link.url, '_blank', 'noopener')
                  } catch (err) {
                    if (active.current && !controller.signal.aborted) toast.error(errorMessage(err))
                  } finally {
                    if (active.current) setOpening(false)
                  }
                }}
              >
                <FileText className="size-4" aria-hidden />
                {l.homeworkText.trim() ? 'فتح مرفق الواجب' : 'فتح مرفق الدرس'}
              </Button>
            ) : null}
            {(
              [
                [l.videoUrl, 'الفيديو'],
                [l.quizUrl, 'الاختبار'],
                [l.meetingUrl, 'الحصة المباشرة'],
              ] as const
            ).map(([url, label]) =>
              url ? (
                <a
                  key={label}
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center gap-1 rounded-(--radius-control) border border-border px-3"
                >
                  <ExternalLink className="size-4" aria-hidden />
                  {label}
                </a>
              ) : null,
            )}
          </div>
          {l.homeworkText.trim() && canSubmit ? (
            <ParentHomeworkSubmission childId={childId} lessonId={lessonId} actor={actor} />
          ) : null}
        </div>
      )}
    </Dialog>
  )
}
