import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useAuth } from '@/auth/AuthContext'
import { useBranchScope } from '@/auth/BranchContext'
import { branchOptionLabel } from '@/components/brand/BrandMark'
import {
  createTransportRoute,
  deleteTransportRoute,
  listStudents,
  listTransportRoutes,
  listUsers,
  updateTransportRoute,
  type TransportKind,
  type TransportRoute,
} from '@/lib/api'
import type { AuthUser } from '@/types/auth'
import type { Student } from '@/types/nursery'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { StatusSwitch } from '@/components/ui/status-switch'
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

const KIND_LABELS: Record<TransportKind, string> = {
  to_nursery: 'ذهاب للحضانة',
  from_nursery: 'إياب من الحضانة',
  round_trip: 'ذهاب وإياب',
  trip: 'رحلة',
}

export function TransportPage() {
  const { user, hasRole } = useAuth()
  const { branches, selectedBranchId } = useBranchScope()
  const canManage = hasRole('super_admin', 'branch_manager')
  const defaultBranchId =
    selectedBranchId ?? user?.branchId ?? branches.find((b) => b.status === 'active')?.id ?? ''

  const [routes, setRoutes] = useState<TransportRoute[]>([])
  const [students, setStudents] = useState<Student[]>([])
  const [drivers, setDrivers] = useState<AuthUser[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState({
    name: '',
    busName: '',
    driverId: '',
    driverName: '',
    kind: 'round_trip' as TransportKind,
    studentIds: [] as string[],
    feeAmount: '',
    durationMonths: '1',
    notes: '',
    branchId: defaultBranchId,
    status: 'active' as 'active' | 'inactive',
  })

  const studentsForBranch = useMemo(
    () => students.filter((s) => s.branchId === form.branchId && s.status === 'active'),
    [students, form.branchId],
  )

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const [routeList, studentList, userList] = await Promise.all([
        listTransportRoutes(selectedBranchId),
        listStudents({ branchId: selectedBranchId, status: 'active', limit: 300 }).then((r) => r.students),
        listUsers({ limit: 200 }).then((r) => r.users).catch(() => [] as AuthUser[]),
      ])
      setRoutes(routeList)
      setStudents(studentList)
      setDrivers(userList.filter((u) => u.status === 'active' && (u.role === 'teacher' || u.role === 'branch_manager')))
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
    if (!editingId) setForm((f) => ({ ...f, branchId: defaultBranchId || f.branchId }))
  }, [defaultBranchId, editingId])

  function resetForm() {
    setEditingId(null)
    setForm({
      name: '',
      busName: '',
      driverId: '',
      driverName: '',
      kind: 'round_trip',
      studentIds: [],
      feeAmount: '',
      durationMonths: '1',
      notes: '',
      branchId: defaultBranchId,
      status: 'active',
    })
  }

  function startEdit(route: TransportRoute) {
    setEditingId(route.id)
    setForm({
      name: route.name,
      busName: route.busName,
      driverId: route.driverId ?? '',
      driverName: route.driverName,
      kind: route.kind,
      studentIds: route.studentIds,
      feeAmount: String(route.feeAmount || ''),
      durationMonths: String(route.durationMonths || '1'),
      notes: route.notes,
      branchId: route.branchId,
      status: route.status,
    })
  }

  function toggleStudent(id: string) {
    setForm((f) => ({
      ...f,
      studentIds: f.studentIds.includes(id)
        ? f.studentIds.filter((sid) => sid !== id)
        : [...f.studentIds, id],
    }))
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
        name: form.name.trim(),
        busName: form.busName.trim(),
        driverId: form.driverId || null,
        driverName: form.driverName.trim(),
        kind: form.kind,
        studentIds: form.studentIds,
        feeAmount: Number(form.feeAmount) || 0,
        durationMonths: Number(form.durationMonths) || 1,
        notes: form.notes.trim(),
        status: form.status,
      }
      if (editingId) await updateTransportRoute(editingId, payload)
      else await createTransportRoute(payload)
      resetForm()
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الحفظ')
    } finally {
      setSaving(false)
    }
  }

  async function onDelete(id: string) {
    if (!confirm('حذف خط السير؟')) return
    try {
      await deleteTransportRoute(id)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الحذف')
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[1.75rem] font-semibold tracking-tight sm:text-[2rem]">متابعة الحافلات</h1>
        <p className="mt-2 text-muted">
          خطوط السير، الطلبة، السائق، وقيمة ومدة الاشتراك للذهاب والإياب أو الرحلات.
        </p>
      </div>

      {canManage && (
        <Card>
          <CardHeader>
            <CardTitle>{editingId ? 'تعديل خط سير' : 'خط سير جديد'}</CardTitle>
            <CardDescription>اختر الطلبة من نفس الفرع وعيّن السائق والحافلة.</CardDescription>
          </CardHeader>
          <CardContent>
            <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => void onSubmit(e)}>
              <Input
                placeholder="اسم خط السير"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                required
              />
              <Input
                placeholder="اسم / رقم الحافلة"
                value={form.busName}
                onChange={(e) => setForm((f) => ({ ...f, busName: e.target.value }))}
              />
              {hasRole('super_admin') && (
                <select
                  className="fk-select w-full"
                  value={form.branchId}
                  onChange={(e) => setForm((f) => ({ ...f, branchId: e.target.value, studentIds: [] }))}
                  required
                >
                  <option value="">— اختر فرعاً —</option>
                  {branches.filter((b) => b.status === 'active').map((b) => (
                    <option key={b.id} value={b.id}>{branchOptionLabel(b.name, b.nameEn)}</option>
                  ))}
                </select>
              )}
              <select
                className="fk-select w-full"
                value={form.kind}
                onChange={(e) => setForm((f) => ({ ...f, kind: e.target.value as TransportKind }))}
              >
                {Object.entries(KIND_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
              <select
                className="fk-select w-full"
                value={form.driverId}
                onChange={(e) => {
                  const driver = drivers.find((d) => d.id === e.target.value)
                  setForm((f) => ({
                    ...f,
                    driverId: e.target.value,
                    driverName: driver?.name ?? f.driverName,
                  }))
                }}
              >
                <option value="">— اختر سائقاً / معلماً —</option>
                {drivers
                  .filter((d) => !d.branchId || d.branchId === form.branchId || d.role === 'super_admin')
                  .map((d) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
              </select>
              <Input
                placeholder="اسم السائق إن لم يكن مستخدماً"
                value={form.driverName}
                onChange={(e) => setForm((f) => ({ ...f, driverName: e.target.value }))}
              />
              <Input
                type="number"
                min={0}
                dir="ltr"
                placeholder="قيمة الاشتراك"
                value={form.feeAmount}
                onChange={(e) => setForm((f) => ({ ...f, feeAmount: e.target.value }))}
              />
              <Input
                type="number"
                min={0}
                dir="ltr"
                placeholder="مدة الاشتراك بالأشهر"
                value={form.durationMonths}
                onChange={(e) => setForm((f) => ({ ...f, durationMonths: e.target.value }))}
              />
              <Input
                className="sm:col-span-2"
                placeholder="ملاحظات"
                value={form.notes}
                onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              />
              <div className="sm:col-span-2 space-y-2">
                <p className="text-sm font-medium">الطلبة على هذا الخط</p>
                {studentsForBranch.length === 0 ? (
                  <p className="text-xs text-muted">لا يوجد طلبة نشطون لهذا الفرع.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {studentsForBranch.map((student) => {
                      const selected = form.studentIds.includes(student.id)
                      return (
                        <button
                          key={student.id}
                          type="button"
                          onClick={() => toggleStudent(student.id)}
                          className={
                            selected
                              ? 'rounded-full bg-pastel-blue px-3 py-1 text-xs font-medium'
                              : 'rounded-full border border-navy/15 px-3 py-1 text-xs text-muted'
                          }
                        >
                          {student.name}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
              <div className="sm:col-span-2">
                <StatusSwitch
                  checked={form.status === 'active'}
                  onCheckedChange={(next) =>
                    setForm((f) => ({ ...f, status: next ? 'active' : 'inactive' }))
                  }
                />
              </div>
              {error && (
                <p className="sm:col-span-2 rounded-xl bg-pastel-pink/70 px-4 py-3 text-sm">{error}</p>
              )}
              <div className="sm:col-span-2 flex flex-wrap gap-2">
                <Button type="submit" disabled={saving}>
                  {saving ? 'جارٍ الحفظ…' : editingId ? 'حفظ التعديل' : 'إضافة خط السير'}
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
          <CardTitle>خطوط السير</CardTitle>
        </CardHeader>
        <CardContent>
          {loading && <p className="text-sm text-muted">جارٍ التحميل…</p>}
          {!loading && routes.length === 0 && (
            <p className="text-sm text-muted">لا توجد خطوط سير.</p>
          )}
          {!loading && routes.length > 0 && (
            <Table minWidth="820px">
              <TableHeader>
                <TableRow>
                  <TableHead>الخط</TableHead>
                  <TableHead>النوع</TableHead>
                  <TableHead>السائق</TableHead>
                  <TableHead>الطلبة</TableHead>
                  <TableHead>الاشتراك</TableHead>
                  <TableHead>إجراء</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {routes.map((route) => (
                  <TableRow key={route.id}>
                    <TableCell>
                      <TableMeta primary={route.name} secondary={route.busName || undefined} />
                    </TableCell>
                    <TableCell>{KIND_LABELS[route.kind]}</TableCell>
                    <TableCell>{route.driverName || '—'}</TableCell>
                    <TableCell className="max-w-56 text-muted">
                      {route.studentNames.length ? route.studentNames.join('، ') : '—'}
                    </TableCell>
                    <TableCell dir="ltr">
                      {route.feeAmount.toLocaleString()} / {route.durationMonths} شهر
                    </TableCell>
                    <TableCell>
                      {canManage && (
                        <div className="flex flex-wrap gap-1">
                          <Button type="button" variant="ghost" size="sm" onClick={() => startEdit(route)}>
                            تعديل
                          </Button>
                          <Button type="button" variant="ghost" size="sm" onClick={() => void onDelete(route.id)}>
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
