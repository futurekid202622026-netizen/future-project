import { useEffect, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useAuth } from '@/auth/AuthContext'
import { FileUploadField } from '@/components/students/FileUploadField'
import {
  createLmsLesson,
  createLmsTextbook,
  deleteLmsLesson,
  deleteLmsTextbook,
  getLmsSubject,
  listLmsLessons,
  listLmsTextbooks,
  updateLmsLesson,
  type LmsLesson,
  type LmsSubject,
  type LmsTextbook,
} from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { StatusBadge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { SecureMediaLink } from '@/components/ui/secure-media-link'

const emptyForm = {
  title: '',
  published: false,
  pdfUrl: '',
  videoUrl: '',
  homeworkText: '',
  homeworkDueAt: '',
  quizUrl: '',
  meetingUrl: '',
  textbookId: '',
  pageFrom: '',
  pageTo: '',
}

export function LmsLessonsPage() {
  const { subjectId } = useParams<{ subjectId: string }>()
  const { hasRole } = useAuth()
  const canManage = hasRole('super_admin', 'branch_manager')

  const [subject, setSubject] = useState<LmsSubject | null>(null)
  const [lessons, setLessons] = useState<LmsLesson[]>([])
  const [textbooks, setTextbooks] = useState<LmsTextbook[]>([])
  const [bookTitle, setBookTitle] = useState('')
  const [bookUrl, setBookUrl] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState(emptyForm)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)

  async function load() {
    if (!subjectId) return
    setLoading(true)
    setError(null)
    try {
      const [sub, lessonList, bookList] = await Promise.all([
        getLmsSubject(subjectId),
        listLmsLessons(subjectId),
        listLmsTextbooks(subjectId),
      ])
      setSubject(sub)
      setLessons(lessonList)
      setTextbooks(bookList)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر التحميل')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [subjectId])

  function startCreate() {
    setEditingId(null)
    setForm(emptyForm)
    setShowForm(true)
  }

  function startEdit(lesson: LmsLesson) {
    setEditingId(lesson.id)
    setForm({
      title: lesson.title,
      published: lesson.published,
      pdfUrl: lesson.pdfUrl,
      videoUrl: lesson.videoUrl,
      homeworkText: lesson.homeworkText,
      homeworkDueAt: lesson.homeworkDueAt ? lesson.homeworkDueAt.slice(0, 10) : '',
      quizUrl: lesson.quizUrl,
      meetingUrl: lesson.meetingUrl,
      textbookId: lesson.textbookId ?? '',
      pageFrom: lesson.pageFrom != null ? String(lesson.pageFrom) : '',
      pageTo: lesson.pageTo != null ? String(lesson.pageTo) : '',
    })
    setShowForm(true)
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (!subjectId || !form.title.trim()) return
    setSaving(true)
    setError(null)
    const payload = {
      title: form.title.trim(),
      published: form.published,
      pdfUrl: form.pdfUrl.trim(),
      videoUrl: form.videoUrl.trim(),
      homeworkText: form.homeworkText.trim(),
      homeworkDueAt: form.homeworkDueAt ? form.homeworkDueAt : null,
      quizUrl: form.quizUrl.trim(),
      meetingUrl: form.meetingUrl.trim(),
      textbookId: form.textbookId || null,
      pageFrom: form.pageFrom ? Number(form.pageFrom) : null,
      pageTo: form.pageTo ? Number(form.pageTo) : null,
    }
    try {
      if (editingId) {
        await updateLmsLesson(editingId, payload)
      } else {
        await createLmsLesson(subjectId, payload)
      }
      setShowForm(false)
      setEditingId(null)
      setForm(emptyForm)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الحفظ')
    } finally {
      setSaving(false)
    }
  }

  async function onTogglePublish(lesson: LmsLesson) {
    setSaving(true)
    setError(null)
    try {
      await updateLmsLesson(lesson.id, { published: !lesson.published })
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر التحديث')
    } finally {
      setSaving(false)
    }
  }

  async function onDelete(id: string) {
    if (!confirm('حذف هذا الدرس؟')) return
    setSaving(true)
    setError(null)
    try {
      await deleteLmsLesson(id)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الحذف')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-muted">
            <Link to="/lms" className="hover:underline">
              المنهج
            </Link>
            {subject?.classId ? (
              <>
                {' '}
                /{' '}
                <Link
                  to={`/lms/classes/${subject.classId}`}
                  className="hover:underline"
                >
                  {subject.className ?? 'الفصل'}
                </Link>
              </>
            ) : null}{' '}
            / الدروس
          </p>
          <h1 className="mt-1 text-[1.75rem] font-semibold tracking-tight sm:text-[2rem]">
            {subject?.name ?? 'المادة'}
          </h1>
          <p className="mt-1 text-muted">
            أضف كتباً مرجعية ثابتة، ثم محاضرات يومية بصفحات الكتاب والفيديو والواجب.
          </p>
        </div>
        {canManage && (
          <Button type="button" onClick={startCreate}>
            درس جديد
          </Button>
        )}
      </div>

      {error && (
        <p className="rounded-xl bg-pastel-pink/70 px-4 py-3 text-sm">{error}</p>
      )}

      {canManage && (
        <Card>
          <CardHeader>
            <CardTitle>الكتب المرجعية الثابتة</CardTitle>
            <CardDescription>منهج المادة كملفات ثابتة يرجع إليها المعلمون وأولياء الأمور.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form
              className="grid gap-3 sm:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault()
                if (!subjectId || !bookTitle.trim()) return
                void createLmsTextbook(subjectId, {
                  title: bookTitle.trim(),
                  fileUrl: bookUrl.trim(),
                }).then(() => {
                  setBookTitle('')
                  setBookUrl('')
                  return load()
                }).catch((err) => {
                  setError(err instanceof Error ? err.message : 'تعذر إضافة الكتاب')
                })
              }}
            >
              <Input
                placeholder="اسم الكتاب"
                value={bookTitle}
                onChange={(e) => setBookTitle(e.target.value)}
                required
              />
              <FileUploadField
                id="textbook-file"
                value={bookUrl}
                onChange={setBookUrl}
                accept="application/pdf,image/*"
                previewAlt="الكتاب المرجعي"
              />
              <div className="sm:col-span-2">
                <Button type="submit">إضافة كتاب</Button>
              </div>
            </form>
            {textbooks.length === 0 ? (
              <p className="text-sm text-muted">لا توجد كتب مرجعية بعد.</p>
            ) : (
              <ul className="space-y-2">
                {textbooks.map((book) => (
                  <li key={book.id} className="flex items-center justify-between gap-3 rounded-xl border border-navy/10 px-3 py-2">
                    <span>{book.title}</span>
                    <div className="flex gap-2">
                      {book.fileUrl ? (
                        <Button asChild variant="ghost" size="sm">
                          <SecureMediaLink path={book.fileUrl}>فتح</SecureMediaLink>
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          if (!confirm('حذف هذا الكتاب؟')) return
                          void deleteLmsTextbook(book.id).then(load)
                        }}
                      >
                        حذف
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      {showForm && canManage && (
        <Card>
          <CardHeader>
            <CardTitle>{editingId ? 'تعديل الدرس' : 'درس جديد'}</CardTitle>
            <CardDescription>
              المنشور يظهر لولي الأمر. غير المنشور يبقى للأدمن فقط.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form className="space-y-4" onSubmit={(e) => void onSubmit(e)}>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2 sm:col-span-2">
                  <label className="text-sm font-medium" htmlFor="lesson-title">
                    عنوان الدرس
                  </label>
                  <Input
                    id="lesson-title"
                    value={form.title}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, title: e.target.value }))
                    }
                    required
                  />
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <label className="text-sm font-medium">ملف PDF</label>
                  <FileUploadField
                    id="lesson-pdf"
                    value={form.pdfUrl}
                    onChange={(url) => setForm((f) => ({ ...f, pdfUrl: url }))}
                    accept="application/pdf"
                    showPreview
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium" htmlFor="video-url">
                    لينك الفيديو
                  </label>
                  <Input
                    id="video-url"
                    dir="ltr"
                    placeholder="https://..."
                    value={form.videoUrl}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, videoUrl: e.target.value }))
                    }
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium" htmlFor="due-at">
                    موعد الواجب (اختياري)
                  </label>
                  <Input
                    id="due-at"
                    type="date"
                    value={form.homeworkDueAt}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, homeworkDueAt: e.target.value }))
                    }
                  />
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <label className="text-sm font-medium" htmlFor="hw-text">
                    نص الواجب
                  </label>
                  <textarea
                    id="hw-text"
                    className="min-h-24 w-full rounded-xl border border-navy/10 bg-white px-3 py-2 text-sm shadow-sm"
                    value={form.homeworkText}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, homeworkText: e.target.value }))
                    }
                    placeholder="وصف الواجب للطالب وولي الأمر"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium" htmlFor="quiz-url">
                    لينك الاختبار / الكويز
                  </label>
                  <Input
                    id="quiz-url"
                    dir="ltr"
                    placeholder="https://..."
                    value={form.quizUrl}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, quizUrl: e.target.value }))
                    }
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium" htmlFor="meet-url">
                    لينك الميتنج
                  </label>
                  <Input
                    id="meet-url"
                    dir="ltr"
                    placeholder="https://..."
                    value={form.meetingUrl}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, meetingUrl: e.target.value }))
                    }
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium" htmlFor="lesson-book">
                    الكتاب المرجعي
                  </label>
                  <select
                    id="lesson-book"
                    className="fk-select w-full"
                    value={form.textbookId}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, textbookId: e.target.value }))
                    }
                  >
                    <option value="">— بدون كتاب —</option>
                    {textbooks.map((book) => (
                      <option key={book.id} value={book.id}>{book.title}</option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <label className="text-sm font-medium" htmlFor="page-from">من صفحة</label>
                    <Input
                      id="page-from"
                      type="number"
                      min={0}
                      dir="ltr"
                      value={form.pageFrom}
                      onChange={(e) => setForm((f) => ({ ...f, pageFrom: e.target.value }))}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium" htmlFor="page-to">إلى صفحة</label>
                    <Input
                      id="page-to"
                      type="number"
                      min={0}
                      dir="ltr"
                      value={form.pageTo}
                      onChange={(e) => setForm((f) => ({ ...f, pageTo: e.target.value }))}
                    />
                  </div>
                </div>
                <label className="flex items-center gap-2 text-sm sm:col-span-2">
                  <input
                    type="checkbox"
                    checked={form.published}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, published: e.target.checked }))
                    }
                  />
                  نشر للطلاب وأولياء الأمور
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={saving}>
                  {saving ? 'جارٍ الحفظ…' : 'حفظ'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setShowForm(false)
                    setEditingId(null)
                  }}
                >
                  إلغاء
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>الدروس</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-sm text-muted">جارٍ التحميل…</p>
          ) : lessons.length === 0 ? (
            <p className="text-sm text-muted">لا توجد دروس بعد</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>الدرس</TableHead>
                  <TableHead>المحتوى</TableHead>
                  <TableHead>الواجب</TableHead>
                  <TableHead>الحالة</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {lessons.map((lesson) => (
                  <TableRow key={lesson.id}>
                    <TableCell className="font-medium">{lesson.title}</TableCell>
                    <TableCell className="text-sm text-muted">
                      <div className="flex flex-col gap-1">
                        {lesson.pdfUrl ? (
                          <SecureMediaLink
                            path={lesson.pdfUrl}
                            className="underline"
                          >
                            PDF
                          </SecureMediaLink>
                        ) : null}
                        {lesson.videoUrl ? (
                          <a
                            href={lesson.videoUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="underline"
                            dir="ltr"
                          >
                            فيديو
                          </a>
                        ) : null}
                        {!lesson.pdfUrl && !lesson.videoUrl ? '—' : null}
                      </div>
                    </TableCell>
                    <TableCell className="max-w-xs text-sm">
                      {lesson.homeworkText ? (
                        <div>
                          <p className="line-clamp-2">{lesson.homeworkText}</p>
                          {lesson.homeworkDueAt ? (
                            <p className="mt-1 text-xs text-muted" dir="ltr">
                              حتى {lesson.homeworkDueAt.slice(0, 10)}
                            </p>
                          ) : null}
                        </div>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                    <TableCell>
                      <StatusBadge
                        status={lesson.published ? 'active' : 'inactive'}
                        label={lesson.published ? 'منشور' : 'مسودة'}
                      />
                    </TableCell>
                    <TableCell className="text-end">
                      {canManage && (
                        <div className="flex flex-wrap justify-end gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            type="button"
                            onClick={() => startEdit(lesson)}
                          >
                            تعديل
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            type="button"
                            disabled={saving}
                            onClick={() => void onTogglePublish(lesson)}
                          >
                            {lesson.published ? 'إخفاء' : 'نشر'}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            type="button"
                            disabled={saving}
                            onClick={() => void onDelete(lesson.id)}
                          >
                            حذف
                          </Button>
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
