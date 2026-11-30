import { useEffect, useState, type FormEvent } from 'react'
import { useAuth } from '@/auth/AuthContext'
import { useBranchScope } from '@/auth/BranchContext'
import { branchOptionLabel } from '@/components/brand/BrandMark'
import {
  createMeeting,
  deleteMeeting,
  listMeetings,
  updateMeeting,
  type Meeting,
  type MeetingAudience,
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableMeta,
  TableRow,
} from '@/components/ui/table'

const AUDIENCE_LABELS: Record<MeetingAudience, string> = {
  parents: 'أولياء الأمور',
  teachers: 'المعلمات',
  both: 'أولياء الأمور والمعلمات',
}

function toDateTimeLocal(iso: string) {
  const date = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function MeetingsPage() {
  const { hasRole } = useAuth()
  const { branches, selectedBranchId } = useBranchScope()
  const canManage = hasRole('super_admin', 'branch_manager')
  const defaultBranchId =
    selectedBranchId ?? branches.find((b) => b.status === 'active')?.id ?? ''

  const [meetings, setMeetings] = useState<Meeting[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState({
    title: '',
    audience: 'both' as MeetingAudience,
    meetingUrl: '',
    startsAt: '',
    notes: '',
    branchId: defaultBranchId,
  })

  async function load() {
    setLoading(true)
    setError(null)
    try {
      setMeetings(await listMeetings(selectedBranchId))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر التحميل')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [selectedBranchId])

  useEffect(() => {
    if (!editingId) {
      setForm((f) => ({ ...f, branchId: defaultBranchId || f.branchId }))
    }
  }, [defaultBranchId, editingId])

  function resetForm() {
    setEditingId(null)
    setForm({
      title: '',
      audience: 'both',
      meetingUrl: '',
      startsAt: '',
      notes: '',
      branchId: defaultBranchId,
    })
  }

  function startEdit(meeting: Meeting) {
    setEditingId(meeting.id)
    setForm({
      title: meeting.title,
      audience: meeting.audience,
      meetingUrl: meeting.meetingUrl,
      startsAt: toDateTimeLocal(meeting.startsAt),
      notes: meeting.notes,
      branchId: meeting.branchId,
    })
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (!form.branchId) {
      setError('اختر فرعاً')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const payload = {
        branchId: form.branchId,
        title: form.title.trim(),
        audience: form.audience,
        meetingUrl: form.meetingUrl.trim(),
        startsAt: new Date(form.startsAt).toISOString(),
        notes: form.notes.trim(),
      }
      if (editingId) {
        await updateMeeting(editingId, payload)
      } else {
        await createMeeting(payload)
      }
      resetForm()
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الحفظ')
    } finally {
      setSaving(false)
    }
  }

  async function onDelete(id: string) {
    if (!confirm('حذف هذا الاجتماع؟')) return
    try {
      await deleteMeeting(id)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الحذف')
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[1.75rem] font-semibold tracking-tight sm:text-[2rem]">
          الاجتماعات
        </h1>
        <p className="mt-2 text-muted">
          لينكات اجتماعات أولياء الأمور أو المعلمات لكل فرع على حدة.
        </p>
      </div>

      {canManage && (
        <Card>
          <CardHeader>
            <CardTitle>{editingId ? 'تعديل اجتماع' : 'اجتماع جديد'}</CardTitle>
            <CardDescription>
              يظهر الاجتماع لأولياء الأمور أو المعلمات حسب الاختيار.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => void onSubmit(e)}>
              <div className="space-y-2 sm:col-span-2">
                <label className="text-sm font-medium" htmlFor="m-title">العنوان</label>
                <Input
                  id="m-title"
                  value={form.title}
                  onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                  required
                />
              </div>
              {hasRole('super_admin') && (
                <div className="space-y-2">
                  <label className="text-sm font-medium" htmlFor="m-branch">الفرع</label>
                  <select
                    id="m-branch"
                    className="fk-select w-full"
                    value={form.branchId}
                    onChange={(e) => setForm((f) => ({ ...f, branchId: e.target.value }))}
                    required
                  >
                    <option value="">— اختر فرعاً —</option>
                    {branches.filter((b) => b.status === 'active').map((b) => (
                      <option key={b.id} value={b.id}>
                        {branchOptionLabel(b.name, b.nameEn)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="space-y-2">
                <label className="text-sm font-medium" htmlFor="m-audience">المدعوون</label>
                <select
                  id="m-audience"
                  className="fk-select w-full"
                  value={form.audience}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, audience: e.target.value as MeetingAudience }))
                  }
                >
                  {Object.entries(AUDIENCE_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium" htmlFor="m-when">الموعد</label>
                <Input
                  id="m-when"
                  type="datetime-local"
                  dir="ltr"
                  value={form.startsAt}
                  onChange={(e) => setForm((f) => ({ ...f, startsAt: e.target.value }))}
                  required
                />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium" htmlFor="m-url">لينك الاجتماع</label>
                <Input
                  id="m-url"
                  dir="ltr"
                  placeholder="https://meet.google.com/..."
                  value={form.meetingUrl}
                  onChange={(e) => setForm((f) => ({ ...f, meetingUrl: e.target.value }))}
                />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <label className="text-sm font-medium" htmlFor="m-notes">ملاحظات</label>
                <Input
                  id="m-notes"
                  value={form.notes}
                  onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                />
              </div>
              {error && (
                <p className="sm:col-span-2 rounded-xl bg-pastel-pink/70 px-4 py-3 text-sm">{error}</p>
              )}
              <div className="sm:col-span-2 flex flex-wrap gap-2">
                <Button type="submit" disabled={saving}>
                  {saving ? 'جارٍ الحفظ…' : editingId ? 'حفظ التعديل' : 'إنشاء اجتماع'}
                </Button>
                {editingId && (
                  <Button type="button" variant="outline" onClick={resetForm}>إلغاء</Button>
                )}
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>الاجتماعات القادمة والسابقة</CardTitle>
        </CardHeader>
        <CardContent>
          {loading && <p className="text-sm text-muted">جارٍ التحميل…</p>}
          {!loading && meetings.length === 0 && (
            <p className="text-sm text-muted">لا توجد اجتماعات.</p>
          )}
          {!loading && meetings.length > 0 && (
            <Table minWidth="720px">
              <TableHeader>
                <TableRow>
                  <TableHead>الاجتماع</TableHead>
                  <TableHead>الفرع</TableHead>
                  <TableHead>المدعوون</TableHead>
                  <TableHead>الموعد</TableHead>
                  <TableHead>إجراء</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {meetings.map((meeting) => (
                  <TableRow key={meeting.id}>
                    <TableCell>
                      <TableMeta primary={meeting.title} secondary={meeting.notes || undefined} />
                    </TableCell>
                    <TableCell>{meeting.branchName ?? '—'}</TableCell>
                    <TableCell>{AUDIENCE_LABELS[meeting.audience]}</TableCell>
                    <TableCell dir="ltr">
                      {new Date(meeting.startsAt).toLocaleString('ar-EG')}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {meeting.meetingUrl ? (
                          <Button asChild variant="ghost" size="sm">
                            <a href={meeting.meetingUrl} target="_blank" rel="noreferrer">دخول</a>
                          </Button>
                        ) : null}
                        {canManage && (
                          <>
                            <Button type="button" variant="ghost" size="sm" onClick={() => startEdit(meeting)}>
                              تعديل
                            </Button>
                            <Button type="button" variant="ghost" size="sm" onClick={() => void onDelete(meeting.id)}>
                              حذف
                            </Button>
                          </>
                        )}
                      </div>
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
