'use client'

import { HOMEWORK_ATTACHMENT_ACCEPT } from '@fk/shared'
import {
  Badge,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  Textarea,
} from '@fk/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BookOpen, ExternalLink, FileText, Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { FileUploadButton } from '@/components/file-upload'
import { DraftGuard } from '@/components/draft-guard'
import { StaffHomeworkSubmissions } from '@/components/homework-submissions'
import { canShowStaleQueryData, QueryState } from '@/components/query-state'
import { api } from '@/lib/api'
import { useBranch } from '@/lib/branch'
import { errorMessage } from '@/lib/errors'
import { formatDateTime } from '@/lib/format'
import { useClasses, useClassLabel } from '@/lib/hooks'
import { canWrite, useMe } from '@/lib/session'
import { requestNavigation } from '@/lib/navigation'

type Subject = {
  id: string
  classId: string
  branchId: string
  name: string
  sortOrder: number
  lessonCount: number
  publishedCount: number
}
type Lesson = {
  id: string
  subjectId: string
  title: string
  sortOrder: number
  published: boolean
  pdfFileId: string | null
  videoUrl: string | null
  quizUrl: string | null
  meetingUrl: string | null
  homeworkText: string
  homeworkDueAt: string | null
}

export default function LmsPage() {
  const me = useMe()
  const { branchId } = useBranch()
  const classes = useClasses(branchId)
  const classLabel = useClassLabel()
  const [classId, setClassId] = useState('')
  const [subjectId, setSubjectId] = useState('')
  const [dialog, setDialog] = useState<
    | null
    | { kind: 'subject'; subject: Subject | null; scope: string }
    | { kind: 'lesson'; lesson: Lesson | null; scope: string; homework?: boolean }
    | { kind: 'submissions'; lesson: Lesson; scope: string }
    | { kind: 'delete'; subject: Subject; scope: string }
  >(null)
  const client = useQueryClient()
  const selected = classes.data?.some((cls) => cls.id === classId)
    ? classId
    : classes.data?.[0]?.id || ''
  const subjects = useQuery({
    queryKey: ['subjects', selected],
    queryFn: ({ signal }) =>
      api<{ items: Subject[] }>(`/lms/classes/${selected}/subjects`, { signal }),
    enabled: Boolean(selected),
    select: (d) => d.items,
  })
  const readableSubjects =
    subjects.isSuccess || canShowStaleQueryData(subjects) ? subjects.data : undefined
  const subject = readableSubjects?.find((s) => s.id === subjectId) ?? readableSubjects?.[0]
  const lessons = useQuery({
    queryKey: ['lessons', subject?.id],
    queryFn: ({ signal }) =>
      api<{ items: Lesson[] }>(`/lms/subjects/${subject!.id}/lessons`, { signal }),
    enabled: Boolean(subject),
    select: (d) => d.items,
  })
  const manage = me.role === 'super_admin' || me.role === 'branch_manager'
  const actor = JSON.stringify([me.id, me.role, me.permissions, me.branchIds, me.classIds])
  const subjectsReadBlocked = subjects.isError || subjects.isPaused
  const lessonsReadBlocked = subjectsReadBlocked || lessons.isError || lessons.isPaused
  const subjectsBlocked = subjectsReadBlocked || !canWrite(me, 'lms')
  const lessonsBlocked = lessonsReadBlocked || !canWrite(me, 'lms')
  const removeSubject = useMutation({
    mutationFn: (id: string) => api(`/lms/subjects/${id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      setDialog(null)
      setSubjectId('')
      await client.invalidateQueries({ queryKey: ['subjects', selected] })
    },
    onError: (err) => toast.error(errorMessage(err)),
  })

  if (classes.isPending || classes.isError || classes.isPaused)
    return <QueryState query={classes}>{() => null}</QueryState>
  return (
    <>
      <PageHeader
        title="المنهج والدروس"
        description="الدروس والواجبات المنشورة تظهر لأولياء أمور أطفال الفصل المخولين."
      />
      {!classes.data?.length ? (
        <EmptyState title="لا توجد فصول متاحة لك" />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
          <div className="flex flex-col gap-3">
            <Field label="الفصل">
              {(props) => (
                <Select
                  {...props}
                  value={selected}
                  onChange={(e) => {
                    const id = e.target.value
                    requestNavigation(() => {
                      setClassId(id)
                      setSubjectId('')
                      setDialog(null)
                    })
                  }}
                >
                  {classes.data.map((cls) => (
                    <option key={cls.id} value={cls.id}>
                      {classLabel(cls)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Card className="p-2 sm:p-2">
              <div className="flex items-center justify-between px-2 py-1">
                <h2 className="text-sm font-bold">المواد</h2>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={subjectsBlocked}
                  onClick={() => setDialog({ kind: 'subject', subject: null, scope: selected })}
                >
                  <Plus className="size-4" aria-hidden />
                  مادة
                </Button>
              </div>
              <QueryState query={subjects} keepDataOnError>
                {(data) =>
                  data.length ? (
                    <ul className="flex flex-col">
                      {data.map((s) => (
                        <li key={s.id}>
                          <button
                            type="button"
                            aria-current={subject?.id === s.id ? 'true' : undefined}
                            onClick={() =>
                              requestNavigation(() => {
                                setSubjectId(s.id)
                                setDialog(null)
                              })
                            }
                            className="flex min-h-11 w-full items-center justify-between rounded-(--radius-control) px-3 text-start text-sm hover:bg-fg/5 aria-[current=true]:bg-primary/12 aria-[current=true]:font-medium"
                          >
                            {s.name}
                            <span className="text-xs text-muted">
                              {s.publishedCount}/{s.lessonCount}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : !subjectsReadBlocked ? (
                    <p className="px-2 py-3 text-sm text-muted">لا توجد مواد بعد.</p>
                  ) : null
                }
              </QueryState>
            </Card>
          </div>
          <div className="flex flex-col gap-3">
            {subject ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-lg font-bold">{subject.name}</h2>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={subjectsBlocked}
                      onClick={() => setDialog({ kind: 'subject', subject, scope: selected })}
                    >
                      <Pencil className="size-4" aria-hidden />
                      تعديل المادة
                    </Button>
                    {manage ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-danger-fg"
                        disabled={subjectsBlocked}
                        aria-label={`حذف مادة ${subject.name}`}
                        onClick={() => setDialog({ kind: 'delete', subject, scope: selected })}
                      >
                        <Trash2 className="size-4" aria-hidden />
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={lessonsBlocked}
                      onClick={() => setDialog({ kind: 'lesson', lesson: null, scope: selected })}
                    >
                      <Plus className="size-4" aria-hidden />
                      درس جديد
                    </Button>
                    <Button
                      size="sm"
                      disabled={lessonsBlocked}
                      onClick={() =>
                        setDialog({ kind: 'lesson', lesson: null, scope: selected, homework: true })
                      }
                    >
                      <Plus className="size-4" aria-hidden />
                      واجب جديد
                    </Button>
                  </div>
                </div>
                <QueryState query={lessons} keepDataOnError>
                  {(data) =>
                    data.length ? (
                      <ul className="flex flex-col gap-2">
                        {data.map((lesson) => (
                          <li key={lesson.id}>
                            <Card className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-4">
                              <div className="min-w-0">
                                <p className="font-medium">{lesson.title}</p>
                                <div className="mt-1 flex flex-wrap gap-2 text-xs text-muted">
                                  {lesson.pdfFileId ? (
                                    <span className="inline-flex items-center gap-1">
                                      <FileText className="size-3.5" aria-hidden /> مرفق
                                    </span>
                                  ) : null}
                                  {lesson.videoUrl ? (
                                    <span className="inline-flex items-center gap-1">
                                      <ExternalLink className="size-3.5" aria-hidden /> فيديو
                                    </span>
                                  ) : null}
                                  {lesson.homeworkText.trim() ? (
                                    <span>
                                      واجب
                                      {lesson.homeworkDueAt
                                        ? ` · التسليم ${formatDateTime(lesson.homeworkDueAt)}`
                                        : ''}
                                    </span>
                                  ) : null}
                                </div>
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <Badge tone={lesson.published ? 'success' : 'neutral'}>
                                  {lesson.published ? 'منشور' : 'مسودة'}
                                </Badge>
                                {lesson.homeworkText.trim() ? (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={lessonsBlocked}
                                    onClick={() =>
                                      setDialog({
                                        kind: 'lesson',
                                        lesson,
                                        scope: selected,
                                        homework: true,
                                      })
                                    }
                                  >
                                    تعديل الواجب
                                  </Button>
                                ) : null}
                                {lesson.homeworkText.trim() ? (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    disabled={lessonsReadBlocked}
                                    onClick={() =>
                                      setDialog({ kind: 'submissions', lesson, scope: selected })
                                    }
                                  >
                                    متابعة الواجب
                                  </Button>
                                ) : null}
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={lessonsBlocked}
                                  onClick={() =>
                                    setDialog({ kind: 'lesson', lesson, scope: selected })
                                  }
                                >
                                  تعديل
                                </Button>
                              </div>
                            </Card>
                          </li>
                        ))}
                      </ul>
                    ) : !lessonsReadBlocked ? (
                      <EmptyState
                        icon={<BookOpen className="size-10" />}
                        title="لا توجد دروس في هذه المادة بعد"
                      />
                    ) : null
                  }
                </QueryState>
              </>
            ) : !subjects.isPending && !subjectsReadBlocked ? (
              <EmptyState
                icon={<BookOpen className="size-10" />}
                title={canWrite(me, 'lms') ? 'أضف مادة لتبدأ' : 'لا توجد مواد في هذا الفصل بعد'}
              />
            ) : null}
          </div>
        </div>
      )}
      {dialog?.kind === 'subject' && dialog.scope === selected ? (
        <SubjectDialog
          classId={selected}
          subject={dialog.subject}
          blocked={subjectsBlocked}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'lesson' && dialog.scope === selected && subject ? (
        <LessonDialog
          subject={subject}
          lesson={dialog.lesson}
          homework={dialog.homework}
          canDelete={manage}
          blocked={lessonsBlocked}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'delete' && dialog.scope === selected && !subjectsBlocked ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setDialog(null)}
          title={`حذف مادة ${dialog.subject.name}؟`}
          description="تُحذف معها كل دروسها وكتبها من العرض."
          confirmLabel="حذف"
          danger
          loading={removeSubject.isPending}
          onConfirm={() => removeSubject.mutate(dialog.subject.id)}
        />
      ) : null}
      {dialog?.kind === 'submissions' && dialog.scope === selected && !lessonsReadBlocked ? (
        <StaffHomeworkSubmissions
          key={`${actor}:${dialog.lesson.id}`}
          lessonId={dialog.lesson.id}
          title={dialog.lesson.title}
          actor={actor}
          writable={canWrite(me, 'lms')}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </>
  )
}

function SubjectDialog({
  classId,
  subject,
  blocked,
  onClose,
}: {
  classId: string
  subject: Subject | null
  blocked: boolean
  onClose: () => void
}) {
  const client = useQueryClient()
  const [name, setName] = useState(subject?.name ?? '')
  const save = useMutation({
    mutationFn: () =>
      subject
        ? api(`/lms/subjects/${subject.id}`, { method: 'PATCH', body: { name } })
        : api(`/lms/classes/${classId}/subjects`, { method: 'POST', body: { name } }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['subjects', classId] })
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && requestNavigation(onClose)}
      title={subject ? 'تعديل المادة' : 'مادة جديدة'}
      footer={
        <Button
          loading={save.isPending}
          disabled={!name.trim() || blocked}
          onClick={() => save.mutate()}
        >
          حفظ
        </Button>
      }
    >
      <DraftGuard
        dirty={name !== (subject?.name ?? '')}
        canSave={Boolean(name.trim()) && !save.isPending && !blocked}
        save={() => save.mutateAsync()}
        discard={() => setName(subject?.name ?? '')}
      />
      <Field label="اسم المادة" required>
        {(props) => (
          <Input {...props} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        )}
      </Field>
    </Dialog>
  )
}

const urlOk = (value: string) => value === '' || /^https:\/\/\S+$/.test(value)

function localDateTimeInput(value: string | null | undefined) {
  if (!value) return ''
  const date = new Date(value)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

function LessonDialog({
  subject,
  lesson,
  homework = false,
  canDelete,
  blocked,
  onClose,
}: {
  subject: Subject
  lesson: Lesson | null
  homework?: boolean
  canDelete: boolean
  blocked: boolean
  onClose: () => void
}) {
  const client = useQueryClient()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [v, setV] = useState({
    title: lesson?.title ?? '',
    published: lesson?.published ?? false,
    videoUrl: lesson?.videoUrl ?? '',
    quizUrl: lesson?.quizUrl ?? '',
    meetingUrl: lesson?.meetingUrl ?? '',
    homeworkText: lesson?.homeworkText ?? '',
    homeworkDueAt: localDateTimeInput(lesson?.homeworkDueAt),
    pdfFileId: lesson?.pdfFileId ?? null,
  })
  const [baseline] = useState(v)
  const [uploading, setUploading] = useState(false)
  const dueChanged = v.homeworkDueAt !== baseline.homeworkDueAt
  const dueDate = v.homeworkDueAt ? new Date(v.homeworkDueAt) : null
  const dueValid =
    !dueChanged ||
    !dueDate ||
    (Number.isFinite(dueDate.getTime()) &&
      localDateTimeInput(dueDate.toISOString()) === v.homeworkDueAt)
  const refresh = async () => {
    await client.invalidateQueries({ queryKey: ['lessons', subject.id] })
    await client.invalidateQueries({ queryKey: ['subjects', subject.classId] })
  }
  const save = useMutation({
    mutationFn: (published: boolean) => {
      const body = {
        title: v.title,
        published,
        homeworkText: v.homeworkText,
        ...(!lesson || v.pdfFileId !== baseline.pdfFileId ? { pdfFileId: v.pdfFileId } : {}),
        // Omit an untouched deadline so the existing instant and seconds survive edits.
        ...(!lesson || dueChanged ? { homeworkDueAt: dueDate?.toISOString() ?? null } : {}),
        ...(!homework
          ? {
              videoUrl: v.videoUrl || null,
              quizUrl: v.quizUrl || null,
              meetingUrl: v.meetingUrl || null,
            }
          : {}),
      }
      return lesson
        ? api(`/lms/lessons/${lesson.id}`, { method: 'PATCH', body })
        : api(`/lms/subjects/${subject.id}/lessons`, { method: 'POST', body })
    },
    onSuccess: async (_, published) => {
      toast.success(
        homework
          ? published
            ? lesson?.published
              ? 'تم حفظ تعديلات الواجب'
              : 'تم نشر الواجب للأهل'
            : 'تم حفظ مسودة الواجب'
          : 'تم الحفظ',
      )
      await refresh()
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const remove = useMutation({
    mutationFn: () => api(`/lms/lessons/${lesson!.id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await refresh()
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const valid = Boolean(
    v.title.trim() &&
    dueValid &&
    (homework
      ? v.homeworkText.trim()
      : urlOk(v.videoUrl) && urlOk(v.quizUrl) && urlOk(v.meetingUrl)),
  )
  const cannotSave = !valid || uploading || remove.isPending || blocked || save.isPending
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && requestNavigation(onClose)}
      title={
        homework ? (lesson ? 'تعديل الواجب' : 'واجب جديد') : lesson ? 'تعديل الدرس' : 'درس جديد'
      }
      description={homework ? `${subject.name} · الواجب يظهر للأهل المخولين عند النشر.` : undefined}
      wide={!homework}
      footer={
        <>
          {!homework && lesson && canDelete ? (
            <Button
              variant="ghost"
              className="me-auto text-danger-fg"
              loading={remove.isPending}
              disabled={save.isPending || blocked}
              onClick={() => setConfirmDelete(true)}
            >
              حذف الدرس
            </Button>
          ) : null}
          {homework && !lesson?.published ? (
            <>
              <Button
                variant="outline"
                loading={save.isPending && save.variables === false}
                disabled={cannotSave}
                onClick={() => save.mutate(false)}
              >
                حفظ مسودة
              </Button>
              <Button
                loading={save.isPending && save.variables === true}
                disabled={cannotSave}
                onClick={() => save.mutate(true)}
              >
                نشر للأهل
              </Button>
            </>
          ) : (
            <Button
              loading={save.isPending}
              disabled={cannotSave}
              onClick={() => save.mutate(v.published)}
            >
              {homework ? 'حفظ التعديلات' : 'حفظ'}
            </Button>
          )}
        </>
      }
    >
      <DraftGuard
        dirty={uploading || JSON.stringify(v) !== JSON.stringify(baseline)}
        canSave={!cannotSave}
        save={() => save.mutateAsync(v.published)}
        discard={() => setV(baseline)}
      />
      <ConfirmDialog
        open={confirmDelete && !blocked}
        onOpenChange={setConfirmDelete}
        title={`حذف درس ${lesson?.title}؟`}
        description="سيُزال الدرس من المنهج ومن عرض أولياء الأمور."
        confirmLabel="حذف الدرس"
        danger
        loading={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
      <div className={`grid gap-4 ${homework ? '' : 'sm:grid-cols-2'}`}>
        <Field
          label={homework ? 'عنوان الواجب' : 'عنوان الدرس'}
          required
          className="sm:col-span-full"
        >
          {(props) => (
            <Input
              {...props}
              value={v.title}
              maxLength={200}
              onChange={(e) => setV({ ...v, title: e.target.value })}
            />
          )}
        </Field>
        {!homework ? (
          <>
            {(
              [
                ['videoUrl', 'رابط الفيديو'],
                ['quizUrl', 'رابط الاختبار'],
                ['meetingUrl', 'رابط الحصة المباشرة'],
              ] as const
            ).map(([key, label]) => (
              <Field
                key={key}
                label={label}
                error={urlOk(v[key]) ? undefined : 'يجب أن يبدأ بـ https://'}
              >
                {(props) => (
                  <Input
                    {...props}
                    dir="ltr"
                    className="text-start"
                    placeholder="https://"
                    value={v[key]}
                    onChange={(e) => setV({ ...v, [key]: e.target.value })}
                  />
                )}
              </Field>
            ))}
          </>
        ) : null}
        <Field
          label={homework ? 'المطلوب من الطفل' : 'الواجب'}
          required={homework}
          className="sm:col-span-full"
        >
          {(props) => (
            <Textarea
              {...props}
              value={v.homeworkText}
              maxLength={5000}
              rows={homework ? 4 : undefined}
              onChange={(e) => setV({ ...v, homeworkText: e.target.value })}
            />
          )}
        </Field>
        <div className="grid gap-2 sm:col-span-full">
          <span className="text-sm font-medium">{homework ? 'مرفق الواجب' : 'مرفق الدرس'}</span>
          <div className="flex flex-wrap items-center gap-2">
            <FileUploadButton
              purpose="lms_lesson"
              branchId={subject.branchId}
              accept={HOMEWORK_ATTACHMENT_ACCEPT}
              label={v.pdfFileId ? 'استبدال الملف' : 'رفع ملف'}
              onUploaded={(file) => setV((cur) => ({ ...cur, pdfFileId: file.id }))}
              onUploadingChange={setUploading}
            />
            {v.pdfFileId ? (
              <>
                <Badge tone="info">تم إرفاق ملف</Badge>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={uploading}
                  onClick={() => setV((cur) => ({ ...cur, pdfFileId: null }))}
                >
                  إزالة المرفق
                </Button>
              </>
            ) : null}
          </div>
          <p className="text-xs text-muted">
            اختياري · صورة أو PDF حتى 15 ميجابايت. يتاح بعد الفحص.
          </p>
        </div>
        <Field
          label="موعد تسليم الواجب"
          hint={`اختياري · بتوقيت جهازك (${Intl.DateTimeFormat().resolvedOptions().timeZone})`}
          error={dueValid ? undefined : 'اختار تاريخ وساعة صالحين.'}
        >
          {(props) => (
            <Input
              {...props}
              type="datetime-local"
              className="min-w-0"
              value={v.homeworkDueAt}
              onChange={(e) => setV({ ...v, homeworkDueAt: e.target.value })}
            />
          )}
        </Field>
        {!homework ? (
          <Checkbox
            label="منشور لأولياء الأمور"
            checked={v.published}
            onChange={(e) => setV({ ...v, published: e.target.checked })}
          />
        ) : null}
      </div>
    </Dialog>
  )
}
