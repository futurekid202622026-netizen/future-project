import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ExternalLink, FileText, Video } from 'lucide-react'
import { getParentLesson, type LmsLesson } from '@/lib/api'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { SecureMediaLink } from '@/components/ui/secure-media-link'

export function ParentLessonPage() {
  const { id } = useParams<{ id: string }>()
  const [lesson, setLesson] = useState<LmsLesson | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    async function load() {
      if (!id) return
      setLoading(true)
      setError(null)
      try {
        const data = await getParentLesson(id)
        if (!cancelled) setLesson(data)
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
  }, [id])

  if (loading) {
    return <p className="text-muted">جارٍ تحميل الدرس…</p>
  }

  if (error || !lesson) {
    return (
      <div className="space-y-4">
        <p className="text-muted">{error ?? 'الدرس غير موجود'}</p>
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
          / الدرس
        </p>
        <h1 className="mt-1 text-[1.75rem] font-semibold tracking-tight sm:text-[2rem]">
          {lesson.title}
        </h1>
        {lesson.subjectName ? (
          <p className="mt-1 text-muted">{lesson.subjectName}</p>
        ) : null}
        {lesson.textbookTitle ? (
          <p className="mt-1 text-sm text-muted">
            {lesson.textbookTitle}
            {lesson.pageFrom
              ? ` · صفحات ${lesson.pageFrom}${lesson.pageTo ? `–${lesson.pageTo}` : ''}`
              : ''}
          </p>
        ) : null}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>محتوى الدرس</CardTitle>
            <CardDescription>ملفات وروابط التعلم</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {lesson.pdfUrl ? (
              <SecureMediaLink
                path={lesson.pdfUrl}
                className="flex items-center gap-3 rounded-xl border border-navy/10 px-4 py-3 hover:bg-bg"
              >
                <FileText className="size-5 text-primary" />
                <span className="font-medium">فتح ملف PDF</span>
                <ExternalLink className="ms-auto size-4 text-muted" />
              </SecureMediaLink>
            ) : null}
            {lesson.videoUrl ? (
              <a
                href={lesson.videoUrl}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-3 rounded-xl border border-navy/10 px-4 py-3 hover:bg-bg"
              >
                <Video className="size-5 text-primary" />
                <span className="font-medium">مشاهدة الفيديو</span>
                <ExternalLink className="ms-auto size-4 text-muted" />
              </a>
            ) : null}
            {!lesson.pdfUrl && !lesson.videoUrl ? (
              <p className="text-sm text-muted">لا يوجد ملف أو فيديو لهذا الدرس</p>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>الواجب والأدوات</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {lesson.homeworkText ? (
              <div className="rounded-xl bg-pastel-yellow/50 px-4 py-3">
                <p className="text-sm font-semibold text-navy">الواجب</p>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-7">
                  {lesson.homeworkText}
                </p>
                {lesson.homeworkDueAt ? (
                  <p className="mt-2 text-xs text-muted" dir="ltr">
                    الموعد: {lesson.homeworkDueAt.slice(0, 10)}
                  </p>
                ) : null}
                {lesson.hasOpenHomework ? (
                  <p className="mt-2 text-xs font-semibold text-primary">
                    واجب مفتوح حالياً
                  </p>
                ) : (
                  <p className="mt-2 text-xs text-muted">انتهى موعد الواجب</p>
                )}
              </div>
            ) : (
              <p className="text-sm text-muted">لا يوجد واجب على هذا الدرس</p>
            )}

            <div className="flex flex-wrap gap-2">
              {lesson.quizUrl ? (
                <Button asChild>
                  <a href={lesson.quizUrl} target="_blank" rel="noreferrer">
                    فتح الاختبار
                  </a>
                </Button>
              ) : null}
              {lesson.meetingUrl ? (
                <Button asChild variant="secondary">
                  <a href={lesson.meetingUrl} target="_blank" rel="noreferrer">
                    دخول الميتنج
                  </a>
                </Button>
              ) : null}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
