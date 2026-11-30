import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useAuth } from '@/auth/AuthContext'
import { useBranchScope } from '@/auth/BranchContext'
import { branchOptionLabel } from '@/components/brand/BrandMark'
import {
  createClass,
  listClasses,
  listUsers,
  updateClass,
} from '@/lib/api'
import type { AuthUser } from '@/types/auth'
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
import { StatusSwitch } from '@/components/ui/status-switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableMeta,
  TableRow,
} from '@/components/ui/table'

export function ClassesPage() {
  const { user, hasRole } = useAuth()
  const { branches, selectedBranchId } = useBranchScope()
  const [classes, setClasses] = useState<ClassRoom[]>([])
  const [teachers, setTeachers] = useState<AuthUser[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)

  const canManage = hasRole('super_admin', 'branch_manager')

  const defaultBranchId =
    selectedBranchId ??
    user?.branchId ??
    branches.find((b) => b.status === 'active')?.id ??
    ''

  const [form, setForm] = useState({
    name: '',
    branchId: defaultBranchId,
    capacity: '20',
    ageMin: '2',
    ageMax: '5',
    teacherIds: [] as string[],
    status: 'active' as ClassRoom['status'],
  })

  const teachersForBranch = useMemo(
    () => teachers.filter((t) => t.branchId === form.branchId),
    [teachers, form.branchId],
  )

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const [classList, userList] = await Promise.all([
        listClasses(selectedBranchId),
        canManage ? listUsers({ limit: 200 }).then((r) => r.users) : Promise.resolve([]),
      ])
      setClasses(classList)
      setTeachers(
        userList.filter((u) => u.role === 'teacher' && u.status === 'active'),
      )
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
      name: '',
      branchId: defaultBranchId,
      capacity: '20',
      ageMin: '2',
      ageMax: '5',
      teacherIds: [],
      status: 'active',
    })
  }

  function startEdit(c: ClassRoom) {
    setEditingId(c.id)
    setForm({
      name: c.name,
      branchId: c.branchId,
      capacity: String(c.capacity),
      ageMin: String(c.ageRange.min),
      ageMax: String(c.ageRange.max),
      teacherIds: c.teacherIds,
      status: c.status,
    })
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (!form.branchId) {
      setError('اختر فرعاً أولاً')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const payload = {
        name: form.name.trim(),
        branchId: form.branchId,
        capacity: Number(form.capacity) || 20,
        ageRange: {
          min: Number(form.ageMin) || 0,
          max: Number(form.ageMax) || 0,
        },
        teacherIds: form.teacherIds,
        status: form.status,
      }
      if (editingId) {
        await updateClass(editingId, payload)
      } else {
        await createClass(payload)
      }
      resetForm()
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الحفظ')
    } finally {
      setSaving(false)
    }
  }

  async function onToggleStatus(classroom: ClassRoom, next: boolean) {
    try {
      await updateClass(classroom.id, { status: next ? 'active' : 'inactive' })
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تغيير الحالة')
    }
  }

  function toggleTeacher(id: string) {
    setForm((f) => ({
      ...f,
      teacherIds: f.teacherIds.includes(id)
        ? f.teacherIds.filter((t) => t !== id)
        : [...f.teacherIds, id],
    }))
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[1.75rem] font-semibold tracking-tight sm:text-[2rem]">إدارة الفصول</h1>
        <p className="mt-2 text-muted">
          الفصول مرتبطة بفرع، مع سعة ونطاق عمري ومعلمين معيّنين.
          {selectedBranchId
            ? ' يتم التصفية حسب الفرع المحدد في الشريط العلوي.'
            : hasRole('super_admin')
              ? ' عرض كل الفروع — استخدم مبدّل الفرع للتصفية.'
              : ''}
        </p>
      </div>

      {canManage && (
        <Card>
          <CardHeader>
            <CardTitle>{editingId ? 'تعديل فصل' : 'فصل جديد'}</CardTitle>
            <CardDescription>
              عيّن معلمين من نفس الفرع فقط.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="grid gap-4 sm:grid-cols-2"
              onSubmit={(e) => void onSubmit(e)}
            >
              <div className="space-y-2">
                <label className="text-sm font-medium" htmlFor="c-name">
                  اسم الفصل
                </label>
                <Input
                  id="c-name"
                  value={form.name}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, name: e.target.value }))
                  }
                  required
                />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium" htmlFor="c-branch">
                  الفرع
                </label>
                <select
                  id="c-branch"
                  className="fk-select w-full"
                  value={form.branchId}
                  disabled={hasRole('branch_manager') || Boolean(editingId)}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      branchId: e.target.value,
                      teacherIds: [],
                    }))
                  }
                  required
                >
                  <option value="">— اختر فرعاً —</option>
                  {branches
                    .filter((b) => b.status === 'active')
                    .map((b) => (
                      <option key={b.id} value={b.id}>
                      {branchOptionLabel(b.name, b.nameEn)}
                      </option>
                    ))}
                </select>
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium" htmlFor="c-capacity">
                  السعة
                </label>
                <Input
                  id="c-capacity"
                  type="number"
                  min={1}
                  dir="ltr"
                  value={form.capacity}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, capacity: e.target.value }))
                  }
                  required
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <label className="text-sm font-medium" htmlFor="c-age-min">
                    العمر من
                  </label>
                  <Input
                    id="c-age-min"
                    type="number"
                    min={0}
                    dir="ltr"
                    value={form.ageMin}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, ageMin: e.target.value }))
                    }
                    required
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium" htmlFor="c-age-max">
                    العمر إلى
                  </label>
                  <Input
                    id="c-age-max"
                    type="number"
                    min={0}
                    dir="ltr"
                    value={form.ageMax}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, ageMax: e.target.value }))
                    }
                    required
                  />
                </div>
              </div>

              <div className="space-y-2 sm:col-span-2">
                <p className="text-sm font-medium">المعلمون</p>
                {teachersForBranch.length === 0 ? (
                  <p className="text-xs text-muted">
                    لا يوجد معلمون لهذا الفرع. أنشئ مستخدم معلم أولاً.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {teachersForBranch.map((t) => {
                      const selected = form.teacherIds.includes(t.id)
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => toggleTeacher(t.id)}
                          className={
                            selected
                              ? 'rounded-full bg-pastel-blue px-3 py-1 text-xs font-medium'
                              : 'rounded-full border border-navy/15 px-3 py-1 text-xs text-muted'
                          }
                        >
                          {t.name}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>

              <div className="space-y-2 sm:col-span-2">
                <p className="text-sm font-medium">حالة ظهور الفصل</p>
                <StatusSwitch
                  checked={form.status === 'active'}
                  onCheckedChange={(next) =>
                    setForm((f) => ({ ...f, status: next ? 'active' : 'inactive' }))
                  }
                />
              </div>

              {error && (
                <div className="sm:col-span-2 rounded-xl bg-pastel-pink/70 px-4 py-3 text-sm">
                  {error}
                </div>
              )}

              <div className="sm:col-span-2 flex flex-wrap gap-2">
                <Button type="submit" disabled={saving}>
                  {saving
                    ? 'جارٍ الحفظ…'
                    : editingId
                      ? 'حفظ التعديل'
                      : 'إنشاء فصل'}
                </Button>
                {editingId && (
                  <Button type="button" variant="outline" onClick={resetForm}>
                    إلغاء
                  </Button>
                )}
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>قائمة الفصول</CardTitle>
        </CardHeader>
        <CardContent>
          {loading && <p className="text-sm text-muted">جارٍ التحميل…</p>}
          {!loading && classes.length === 0 && (
            <p className="text-sm text-muted">لا توجد فصول.</p>
          )}
          {!loading && classes.length > 0 && (
            <Table minWidth="720px">
              <TableHeader>
                <TableRow>
                  <TableHead>الفصل</TableHead>
                  <TableHead>الفرع</TableHead>
                  <TableHead>العمر</TableHead>
                  <TableHead>السعة</TableHead>
                  <TableHead>المعلمون</TableHead>
                  <TableHead>الحالة</TableHead>
                  {canManage && <TableHead>إجراء</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {classes.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell>
                      <TableMeta primary={c.name} />
                    </TableCell>
                    <TableCell>{c.branchName ?? '—'}</TableCell>
                    <TableCell dir="ltr">
                      {c.ageRange.min}–{c.ageRange.max}
                    </TableCell>
                    <TableCell dir="ltr">{c.capacity}</TableCell>
                    <TableCell className="max-w-48 text-muted">
                      {c.teacherNames.length ? c.teacherNames.join('، ') : '—'}
                    </TableCell>
                    <TableCell>
                      <StatusSwitch
                        checked={c.status === 'active'}
                        disabled={!canManage}
                        onCheckedChange={(next) => void onToggleStatus(c, next)}
                      />
                    </TableCell>
                    {canManage && (
                      <TableCell>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => startEdit(c)}
                        >
                          تعديل
                        </Button>
                      </TableCell>
                    )}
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
