import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { downloadStudentApplication, getStudent } from '@/lib/api'
import type { Student } from '@/types/nursery'
import { EnrollmentContractDocument } from '@/components/students/EnrollmentContractDocument'
import { StudentContractShare } from '@/components/students/StudentContractShare'
import { Button } from '@/components/ui/button'

export function StudentApplicationPage() {
  const { id } = useParams<{ id: string }>()
  const [student, setStudent] = useState<Student | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [downloading, setDownloading] = useState(false)

  useEffect(() => {
    if (!id) return
    setLoading(true)
    void getStudent(id)
      .then(setStudent)
      .catch((err) =>
        setError(err instanceof Error ? err.message : 'تعذر تحميل الاستمارة'),
      )
      .finally(() => setLoading(false))
  }, [id])

  async function onDownload() {
    if (!student) return
    setDownloading(true)
    setError(null)
    try {
      await downloadStudentApplication(student.id, student.name)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل PDF')
    } finally {
      setDownloading(false)
    }
  }

  if (loading) return <p className="text-muted">جارٍ إعداد عقد الالتحاق…</p>
  if (!student) {
    return (
      <div className="space-y-3">
        <p className="text-muted">{error ?? 'غير متاح'}</p>
        <Button asChild variant="outline">
          <Link to="/students">العودة</Link>
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3 print:hidden">
        <div>
          <p className="text-sm text-muted">
            <Link to="/students" className="hover:underline">
              الطلاب
            </Link>{' '}
            /{' '}
            <Link to={`/students/${student.id}`} className="hover:underline">
              {student.name}
            </Link>{' '}
            / عقد الالتحاق
          </p>
          <h1 className="mt-1 text-[1.75rem] font-semibold tracking-tight sm:text-[2rem]">عقد واستمارة التسجيل</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <Link to={`/students/${student.id}`}>الملف</Link>
          </Button>
          <Button type="button" variant="outline" onClick={() => window.print()}>
            طباعة
          </Button>
          <Button type="button" disabled={downloading} onClick={() => void onDownload()}>
            {downloading ? 'جارٍ التحميل…' : 'تحميل PDF'}
          </Button>
        </div>
      </div>

      <StudentContractShare student={student} />

      {error && (
        <p className="rounded-xl bg-pastel-pink/70 px-4 py-3 text-sm print:hidden">
          {error}
        </p>
      )}

      <EnrollmentContractDocument student={student} />
    </div>
  )
}
