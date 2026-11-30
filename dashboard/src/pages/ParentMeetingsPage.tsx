import { useEffect, useState } from 'react'
import { listParentMeetings, type Meeting } from '@/lib/api'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'

const AUDIENCE_LABELS: Record<Meeting['audience'], string> = {
  parents: 'أولياء الأمور',
  teachers: 'المعلمات',
  both: 'أولياء الأمور والمعلمات',
}

export function ParentMeetingsPage() {
  const [meetings, setMeetings] = useState<Meeting[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void listParentMeetings()
      .then(setMeetings)
      .catch((err) => setError(err instanceof Error ? err.message : 'تعذر التحميل'))
      .finally(() => setLoading(false))
  }, [])

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[1.75rem] font-semibold tracking-tight sm:text-[2rem]">
          الاجتماعات
        </h1>
        <p className="mt-2 text-muted">اجتماعات فرع أبنائك مع لينك الدخول.</p>
      </div>
      {loading && <p className="text-muted">جارٍ التحميل…</p>}
      {error && <p className="rounded-xl bg-pastel-pink/70 px-4 py-3 text-sm">{error}</p>}
      {!loading && meetings.length === 0 && (
        <Card>
          <CardContent className="py-8 text-sm text-muted">لا توجد اجتماعات حالياً.</CardContent>
        </Card>
      )}
      {meetings.map((meeting) => (
        <Card key={meeting.id}>
          <CardHeader>
            <CardTitle>{meeting.title}</CardTitle>
            <CardDescription>
              {meeting.branchName ?? '—'} · {AUDIENCE_LABELS[meeting.audience]} ·{' '}
              {new Date(meeting.startsAt).toLocaleString('ar-EG')}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {meeting.notes ? <p className="text-sm">{meeting.notes}</p> : null}
            {meeting.meetingUrl ? (
              <Button asChild>
                <a href={meeting.meetingUrl} target="_blank" rel="noreferrer">
                  دخول الاجتماع
                </a>
              </Button>
            ) : (
              <p className="text-sm text-muted">لم يُضف لينك بعد.</p>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  )
}
