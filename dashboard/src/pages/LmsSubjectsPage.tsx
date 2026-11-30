import { useEffect, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useAuth } from '@/auth/AuthContext'
import {
  createLmsSubject,
  deleteLmsSubject,
  listClasses,
  listLmsSubjects,
  updateLmsSubject,
  type LmsSubject,
} from '@/lib/api'
import type { ClassRoom } from '@/types/nursery'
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

export function LmsSubjectsPage() {
  const { classId } = useParams<{ classId: string }>()
  const { hasRole } = useAuth()
  const canManage = hasRole('super_admin', 'branch_manager')

  const [classroom, setClassroom] = useState<ClassRoom | null>(null)
  const [subjects, setSubjects] = useState<LmsSubject[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [name, setName] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')

  async function load() {
    if (!classId) return
    setLoading(true)
    setError(null)
    try {
      const [classes, subjectList] = await Promise.all([
        listClasses(),
        listLmsSubjects(classId),
      ])
      setClassroom(classes.find((c) => c.id === classId) ?? null)
      setSubjects(subjectList)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر التحميل')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [classId])

  async function onCreate(e: FormEvent) {
    e.preventDefault()
    if (!classId || !name.trim()) return
    setSaving(true)
    setError(null)
    try {
      await createLmsSubject(classId, { name: name.trim() })
      setName('')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الحفظ')
    } finally {
      setSaving(false)
    }
  }

  async function onSaveEdit(id: string) {
    if (!editName.trim()) return
    setSaving(true)
    setError(null)
    try {
      await updateLmsSubject(id, { name: editName.trim() })
      setEditingId(null)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الحفظ')
    } finally {
      setSaving(false)
    }
  }

  async function onToggleStatus(subject: LmsSubject) {
    setSaving(true)
    setError(null)
    try {
      await updateLmsSubject(subject.id, {
        status: subject.status === 'active' ? 'inactive' : 'active',
      })
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر التحديث')
    } finally {
      setSaving(false)
    }
  }

  async function onDelete(id: string) {
    if (!confirm('حذف المادة وكل دروسها؟')) return
    setSaving(true)
    setError(null)
    try {
      await deleteLmsSubject(id)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الحذف')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm text-muted">
          <Link to="/lms" className="hover:underline">
            المنهج
          </Link>{' '}
          / المواد
        </p>
        <h1 className="mt-1 text-[1.75rem] font-semibold tracking-tight sm:text-[2rem]">
          {classroom?.name ?? 'الفصل'}
        </h1>
        <p className="mt-1 text-muted">أضف المواد ثم افتح كل مادة لإدارة الدروس</p>
      </div>

      {error && (
        <p className="rounded-xl bg-pastel-pink/70 px-4 py-3 text-sm">{error}</p>
      )}

      {canManage && (
        <Card>
          <CardHeader>
            <CardTitle>إضافة مادة</CardTitle>
            <CardDescription>مثال: لغة عربية، حساب، إنجليزي</CardDescription>
          </CardHeader>
          <CardContent>
            <form className="flex flex-wrap gap-3" onSubmit={(e) => void onCreate(e)}>
              <Input
                className="max-w-xs"
                placeholder="اسم المادة"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
              <Button type="submit" disabled={saving}>
                إضافة
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>المواد</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-sm text-muted">جارٍ التحميل…</p>
          ) : subjects.length === 0 ? (
            <p className="text-sm text-muted">لا توجد مواد بعد</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>المادة</TableHead>
                  <TableHead>الدروس</TableHead>
                  <TableHead>الحالة</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {subjects.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell>
                      {editingId === s.id ? (
                        <div className="flex flex-wrap gap-2">
                          <Input
                            className="max-w-xs"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                          />
                          <Button
                            size="sm"
                            type="button"
                            disabled={saving}
                            onClick={() => void onSaveEdit(s.id)}
                          >
                            حفظ
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            type="button"
                            onClick={() => setEditingId(null)}
                          >
                            إلغاء
                          </Button>
                        </div>
                      ) : (
                        <span className="font-medium">{s.name}</span>
                      )}
                    </TableCell>
                    <TableCell>{s.lessonCount}</TableCell>
                    <TableCell>
                      <StatusBadge
                        status={s.status === 'active' ? 'active' : 'inactive'}
                        label={s.status === 'active' ? 'نشطة' : 'موقوفة'}
                      />
                    </TableCell>
                    <TableCell className="text-end">
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button asChild size="sm">
                          <Link to={`/lms/subjects/${s.id}`}>الدروس</Link>
                        </Button>
                        {canManage && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              type="button"
                              onClick={() => {
                                setEditingId(s.id)
                                setEditName(s.name)
                              }}
                            >
                              تعديل
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              type="button"
                              disabled={saving}
                              onClick={() => void onToggleStatus(s)}
                            >
                              {s.status === 'active' ? 'إيقاف' : 'تفعيل'}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              type="button"
                              disabled={saving}
                              onClick={() => void onDelete(s.id)}
                            >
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
