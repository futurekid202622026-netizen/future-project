import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  getParentCurriculum,
  type ParentCurriculum,
} from '@/lib/api'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { StatusBadge } from '@/components/ui/badge'
import { SecureMediaLink } from '@/components/ui/secure-media-link'

export function ParentCurriculumPage() {
  const { studentId } = useParams<{ studentId: string }>()
  const [curriculum, setCurriculum] = useState<ParentCurriculum | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    async function load() {
      if (!studentId) return
      setLoading(true)
      setError(null)
      try {
        const data = await getParentCurriculum(studentId)
        if (!cancelled) setCurriculum(data)
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'تعذر التحميل')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [studentId])

  if (loading) {
    return <p className="text-muted">جارٍ تحميل المنهج…</p>
  }

  if (error || !curriculum) {
    return (
      <div className="space-y-4">
        <p className="text-muted">{error ?? 'غير متاح'}</p>
        <Button asChild variant="outline">
          <Link to="/parent">العودة</Link>
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm text-muted">
          <Link to="/parent" className="hover:underline">
            أبنائي
          </Link>{' '}
          / المنهج
        </p>
        <h1 className="mt-1 text-[1.75rem] font-semibold tracking-tight sm:text-[2rem]">
          {curriculum.studentName ?? 'الطالب'}
        </h1>
        <p className="mt-1 text-muted">
          {curriculum.className ?? 'بدون فصل'}
        </p>
      </div>

      {!curriculum.classId ? (
        <Card>
          <CardContent className="py-8 text-sm text-muted">
            هذا الطالب غير مسجّل في فصل بعد، فلا يوجد منهج للعرض.
          </CardContent>
        </Card>
      ) : curriculum.subjects.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-sm text-muted">
            لا توجد مواد منشورة لهذا الفصل بعد.
          </CardContent>
        </Card>
      ) : (
        curriculum.subjects.map((subject) => (
          <Card key={subject.id}>
            <CardHeader>
              <CardTitle>{subject.name}</CardTitle>
              <CardDescription>
                {subject.lessons.length} درس منشور
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {subject.textbooks && subject.textbooks.length > 0 ? (
                <div className="rounded-xl bg-pastel-yellow/40 p-3">
                  <p className="text-sm font-semibold">الكتب المرجعية</p>
                  <ul className="mt-2 space-y-1 text-sm">
                    {subject.textbooks.map((book) => (
                      <li key={book.id}>
                        {book.fileUrl ? (
                          <SecureMediaLink
                            path={book.fileUrl}
                            className="text-primary hover:underline"
                          >
                            {book.title}
                          </SecureMediaLink>
                        ) : (
                          book.title
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {subject.lessons.length === 0 ? (
                <p className="text-sm text-muted">لا توجد دروس منشورة</p>
              ) : (
                subject.lessons.map((lesson) => (
                  <Link
                    key={lesson.id}
                    to={`/parent/lessons/${lesson.id}`}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-navy/10 bg-bg/60 px-4 py-3 transition hover:border-primary/40"
                  >
                    <div>
                      <p className="font-medium text-navy">{lesson.title}</p>
                      <p className="mt-1 text-xs text-muted">
                        {[
                          lesson.textbookTitle
                            ? `كتاب: ${lesson.textbookTitle}${
                                lesson.pageFrom
                                  ? ` ص ${lesson.pageFrom}${lesson.pageTo ? `–${lesson.pageTo}` : ''}`
                                  : ''
                              }`
                            : null,
                          lesson.pdfUrl ? 'PDF' : null,
                          lesson.videoUrl ? 'فيديو' : null,
                          lesson.quizUrl ? 'اختبار' : null,
                          lesson.meetingUrl ? 'ميتنج' : null,
                        ]
                          .filter(Boolean)
                          .join(' · ') || 'محتوى الدرس'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {lesson.hasOpenHomework ? (
                        <StatusBadge status="due" label="فيه واجب" />
                      ) : null}
                      <span className="text-sm text-primary">عرض</span>
                    </div>
                  </Link>
                ))
              )}
            </CardContent>
          </Card>
        ))
      )}
    </div>
  )
}
