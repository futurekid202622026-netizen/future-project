import { useEffect, useState, type FormEvent } from 'react'
import { useAuth } from '@/auth/AuthContext'
import { useBranchScope } from '@/auth/BranchContext'
import {
  adjustPayroll,
  listAttendance,
  listTeachers,
  markAttendance,
  updateTeacher,
  type Teacher,
} from '@/lib/api'
import type { AttendanceRecord, AttendanceStatus } from '@/types/nursery'
import { ATTENDANCE_STATUS_LABELS_AR } from '@/types/nursery'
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
import { Pagination } from '@/components/ui/pagination'
import { TableToolbar } from '@/components/ui/table-toolbar'
import {
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableMeta,
  TableRow,
} from '@/components/ui/table'
import { cn } from '@/lib/utils'

type Tab = 'list' | 'attendance'

function todayInput() {
  return new Date().toISOString().slice(0, 10)
}

function currentMonth() {
  return new Date().toISOString().slice(0, 7)
}

export function TeachersPage() {
  const { hasRole, hasPermission } = useAuth()
  const { selectedBranchId, branches } = useBranchScope()
  const canEdit = hasRole('super_admin', 'branch_manager')
  const canPayroll = hasPermission('payroll')
  const showActions = canEdit || canPayroll

  const [tab, setTab] = useState<Tab>('list')
  const [teachers, setTeachers] = useState<Teacher[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [totalPages, setTotalPages] = useState(1)
  const [editing, setEditing] = useState<Teacher | null>(null)
  const [form, setForm] = useState({
    name: '',
    phone: '',
    hireDate: '',
    baseSalary: '0',
    status: 'active' as 'active' | 'inactive',
  })
  const [saving, setSaving] = useState(false)
  const [adjusting, setAdjusting] = useState<{
    teacher: Teacher
    type: 'bonus' | 'deduction'
  } | null>(null)
  const [adjustForm, setAdjustForm] = useState({
    month: currentMonth(),
    amount: '',
    note: '',
  })
  const [adjustSaving, setAdjustSaving] = useState(false)
  const [adjustMessage, setAdjustMessage] = useState<string | null>(null)

  const [attDate, setAttDate] = useState(todayInput())
  const [attRows, setAttRows] = useState<
    Array<{ teacher: Teacher; status: AttendanceStatus; note: string }>
  >([])
  const [attSaving, setAttSaving] = useState(false)

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300)
    return () => window.clearTimeout(timer)
  }, [search])

  useEffect(() => {
    setPage(1)
  }, [selectedBranchId, debouncedSearch])

  async function loadTeachers() {
    setLoading(true)
    setError(null)
    try {
      const result = await listTeachers({
        branchId: selectedBranchId,
        page,
        limit: 15,
        search: debouncedSearch || undefined,
      })
      setTeachers(result.teachers)
      setTotal(result.total)
      setTotalPages(result.totalPages)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر التحميل')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (tab !== 'list') return
    void loadTeachers()
  }, [selectedBranchId, page, debouncedSearch, tab])

  useEffect(() => {
    if (tab !== 'attendance') return
    void (async () => {
      setLoading(true)
      try {
        const [listResult, records] = await Promise.all([
          listTeachers({ branchId: selectedBranchId, limit: 200 }),
          listAttendance({
            branchId: selectedBranchId,
            date: attDate,
            personType: 'teacher',
          }),
        ])
        const list = listResult.teachers
        const byId = new Map(
          records.map((r: AttendanceRecord) => [r.teacherId, r]),
        )
        setTeachers(list)
        setAttRows(
          list
            .filter((t) => t.status === 'active')
            .map((t) => ({
              teacher: t,
              status: (byId.get(t.id)?.status as AttendanceStatus) ?? 'present',
              note: byId.get(t.id)?.note ?? '',
            })),
        )
      } catch (err) {
        setError(err instanceof Error ? err.message : 'تعذر تحميل الحضور')
      } finally {
        setLoading(false)
      }
    })()
  }, [tab, attDate, selectedBranchId])

  function startEdit(t: Teacher) {
    setAdjusting(null)
    setAdjustMessage(null)
    setEditing(t)
    setForm({
      name: t.name,
      phone: t.phone,
      hireDate: t.hireDate ? t.hireDate.slice(0, 10) : '',
      baseSalary: String(t.baseSalary ?? 0),
      status: t.status,
    })
  }

  function startAdjust(teacher: Teacher, type: 'bonus' | 'deduction') {
    setEditing(null)
    setError(null)
    setAdjustMessage(null)
    setAdjusting({ teacher, type })
    setAdjustForm({
      month: currentMonth(),
      amount: '',
      note: '',
    })
  }

  async function onAdjustSave(e: FormEvent) {
    e.preventDefault()
    if (!adjusting) return
    const amount = Number(adjustForm.amount)
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('أدخل مبلغاً أكبر من صفر')
      return
    }
    setAdjustSaving(true)
    setError(null)
    setAdjustMessage(null)
    try {
      await adjustPayroll({
        teacherId: adjusting.teacher.id,
        month: adjustForm.month,
        type: adjusting.type,
        amount,
        note: adjustForm.note.trim() || undefined,
        branchId: selectedBranchId ?? adjusting.teacher.branchId ?? undefined,
      })
      setAdjustMessage(
        adjusting.type === 'bonus'
          ? `تمت إضافة مكافأة ${amount.toLocaleString('ar-EG')} لـ ${adjusting.teacher.name}`
          : `تم خصم ${amount.toLocaleString('ar-EG')} من ${adjusting.teacher.name}`,
      )
      setAdjustForm((form) => ({ ...form, amount: '', note: '' }))
      setAdjusting(null)
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'تعذر حفظ الخصم أو المكافأة',
      )
    } finally {
      setAdjustSaving(false)
    }
  }

  async function onSave(e: FormEvent) {
    e.preventDefault()
    if (!editing) return
    setSaving(true)
    setError(null)
    try {
      await updateTeacher(editing.id, {
        name: form.name.trim(),
        phone: form.phone.trim(),
        hireDate: form.hireDate || null,
        baseSalary: Number(form.baseSalary) || 0,
        status: form.status,
      })
      setEditing(null)
      await loadTeachers()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الحفظ')
    } finally {
      setSaving(false)
    }
  }

  async function saveAttendance() {
    setAttSaving(true)
    setError(null)
    try {
      for (const row of attRows) {
        await markAttendance({
          personType: 'teacher',
          teacherId: row.teacher.id,
          date: attDate,
          status: row.status,
          note: row.note,
        })
      }
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ حضور المعلمين')
    } finally {
      setAttSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[1.75rem] font-semibold tracking-tight sm:text-[2rem]">إدارة المعلمين</h1>
        <p className="mt-2 text-muted">
          الملفات، الراتب الأساسي، المكافآت والخصومات، وحضور المعلمين.
          {!selectedBranchId && hasRole('super_admin')
            ? ' استخدم مبدّل الفرع للتصفية.'
            : ''}
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {(
          [
            ['list', 'المعلمون'],
            ['attendance', 'حضور المعلمين'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={cn(
              'rounded-full px-4 py-2 text-sm font-medium',
              tab === key
                ? 'bg-pastel-blue text-navy'
                : 'bg-surface text-muted hover:bg-pastel-yellow/50',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {error && (
        <p className="rounded-xl bg-pastel-pink/70 px-4 py-3 text-sm">{error}</p>
      )}
      {adjustMessage && (
        <p className="rounded-xl bg-pastel-green/70 px-4 py-3 text-sm">
          {adjustMessage}
        </p>
      )}

      {tab === 'list' && (
        <>
          {editing && canEdit && (
            <Card>
              <CardHeader>
                <CardTitle>تعديل معلم</CardTitle>
                <CardDescription>{editing.email}</CardDescription>
              </CardHeader>
              <CardContent>
                <form
                  className="grid gap-4 sm:grid-cols-2"
                  onSubmit={(e) => void onSave(e)}
                >
                  <div className="space-y-2">
                    <label className="text-sm font-medium">الاسم</label>
                    <Input
                      value={form.name}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, name: e.target.value }))
                      }
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">الهاتف</label>
                    <Input
                      dir="ltr"
                      value={form.phone}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, phone: e.target.value }))
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">تاريخ التعيين</label>
                    <Input
                      type="date"
                      dir="ltr"
                      value={form.hireDate}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, hireDate: e.target.value }))
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">الراتب الأساسي</label>
                    <Input
                      type="number"
                      min={0}
                      dir="ltr"
                      value={form.baseSalary}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, baseSalary: e.target.value }))
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">الحالة</label>
                    <select
                      className="fk-select w-full"
                      value={form.status}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          status: e.target.value as 'active' | 'inactive',
                        }))
                      }
                    >
                      <option value="active">نشط</option>
                      <option value="inactive">معطّل</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2 flex gap-2">
                    <Button type="submit" disabled={saving}>
                      {saving ? 'جارٍ الحفظ…' : 'حفظ'}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setEditing(null)}
                    >
                      إلغاء
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}

          {adjusting && canPayroll && (
            <Card>
              <CardHeader>
                <CardTitle>
                  {adjusting.type === 'bonus' ? 'مكافأة للمعلم' : 'خصم من المعلم'}
                </CardTitle>
                <CardDescription>
                  {adjusting.teacher.name} — يُضاف على مرتب الشهر المحدد ويظهر في صفحة المرتبات.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form
                  className="grid gap-4 sm:grid-cols-2"
                  onSubmit={(e) => void onAdjustSave(e)}
                >
                  <div className="space-y-2">
                    <label className="text-sm font-medium">الشهر</label>
                    <Input
                      type="month"
                      dir="ltr"
                      value={adjustForm.month}
                      onChange={(e) =>
                        setAdjustForm((f) => ({ ...f, month: e.target.value }))
                      }
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">المبلغ</label>
                    <Input
                      type="number"
                      min={0.01}
                      step="0.01"
                      dir="ltr"
                      value={adjustForm.amount}
                      onChange={(e) =>
                        setAdjustForm((f) => ({ ...f, amount: e.target.value }))
                      }
                      required
                    />
                  </div>
                  <div className="space-y-2 sm:col-span-2">
                    <label className="text-sm font-medium">السبب (اختياري)</label>
                    <Input
                      placeholder={
                        adjusting.type === 'bonus'
                          ? 'مثلاً: تميز هذا الشهر'
                          : 'مثلاً: تأخير أو جزاء'
                      }
                      value={adjustForm.note}
                      onChange={(e) =>
                        setAdjustForm((f) => ({ ...f, note: e.target.value }))
                      }
                    />
                  </div>
                  <div className="sm:col-span-2 flex gap-2">
                    <Button
                      type="submit"
                      disabled={adjustSaving}
                      className={
                        adjusting.type === 'deduction'
                          ? 'bg-[#c45c6a] shadow-none hover:bg-[#b04e5c]'
                          : undefined
                      }
                    >
                      {adjustSaving
                        ? 'جارٍ الحفظ…'
                        : adjusting.type === 'bonus'
                          ? 'إضافة المكافأة'
                          : 'إضافة الخصم'}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setAdjusting(null)}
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
              <CardTitle>قائمة المعلمين</CardTitle>
              <CardDescription>
                أنشئ حساب معلم من صفحة المستخدمين ثم حدّث الراتب هنا.
                {branches.length === 0 ? '' : ''}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <TableToolbar
                search={search}
                onSearchChange={setSearch}
                placeholder="بحث بالاسم أو البريد أو الهاتف"
              />
              {loading && <p className="text-sm text-muted">جارٍ التحميل…</p>}
              {!loading && (
                <Table minWidth="760px">
                  <TableHeader>
                    <TableRow>
                      <TableHead>الاسم</TableHead>
                      <TableHead>الفرع</TableHead>
                      <TableHead>الفصول</TableHead>
                      <TableHead>الراتب</TableHead>
                      <TableHead>الحالة</TableHead>
                      {showActions && <TableHead>إجراء</TableHead>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {teachers.length === 0 ? (
                      <TableEmpty colSpan={showActions ? 6 : 5}>
                        لا يوجد معلمون مطابقون.
                      </TableEmpty>
                    ) : (
                      teachers.map((t) => (
                        <TableRow key={t.id}>
                          <TableCell>
                            <TableMeta
                              primary={t.name}
                              secondary={t.phone || t.email}
                              secondaryDir="ltr"
                            />
                          </TableCell>
                          <TableCell>{t.branchName ?? '—'}</TableCell>
                          <TableCell className="max-w-48 text-muted">
                            {t.classNames.length ? t.classNames.join('، ') : '—'}
                          </TableCell>
                          <TableCell dir="ltr">
                            {t.baseSalary.toLocaleString()}
                          </TableCell>
                          <TableCell>
                            <StatusBadge
                              status={t.status}
                              label={t.status === 'active' ? 'نشط' : 'معطّل'}
                            />
                          </TableCell>
                          {showActions && (
                            <TableCell>
                              <div className="flex flex-wrap gap-1">
                                {canEdit && (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => startEdit(t)}
                                  >
                                    تعديل
                                  </Button>
                                )}
                                {canPayroll && t.status === 'active' && (
                                  <>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => startAdjust(t, 'bonus')}
                                    >
                                      مكافأة
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => startAdjust(t, 'deduction')}
                                    >
                                      خصم
                                    </Button>
                                  </>
                                )}
                              </div>
                            </TableCell>
                          )}
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              )}
              <Pagination
                page={page}
                totalPages={totalPages}
                total={total}
                onPageChange={setPage}
                className="mt-4"
              />
            </CardContent>
          </Card>
        </>
      )}

      {tab === 'attendance' && (
        <Card>
          <CardHeader className="gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <CardTitle>حضور المعلمين</CardTitle>
              <CardDescription>
                يسجّل الغياب ليستخدم لاحقاً في خصم المرتب
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div className="space-y-1">
                <label className="text-xs text-muted" htmlFor="t-att-date">
                  التاريخ
                </label>
                <Input
                  id="t-att-date"
                  type="date"
                  dir="ltr"
                  className="w-auto"
                  value={attDate}
                  onChange={(e) => setAttDate(e.target.value)}
                />
              </div>
              {canEdit && (
                <Button
                  type="button"
                  onClick={() => void saveAttendance()}
                  disabled={attSaving || attRows.length === 0}
                >
                  {attSaving ? 'جارٍ الحفظ…' : 'حفظ الحضور'}
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent>
            {loading && <p className="text-sm text-muted">جارٍ التحميل…</p>}
            {!loading && attRows.length === 0 && (
              <p className="text-sm text-muted">لا يوجد معلمون نشطون.</p>
            )}
            {!loading && attRows.length > 0 && (
              <Table minWidth="600px">
                <TableHeader>
                  <TableRow>
                    <TableHead>المعلم</TableHead>
                    <TableHead>الحالة</TableHead>
                    <TableHead>ملاحظة</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {attRows.map((row) => (
                    <TableRow key={row.teacher.id}>
                      <TableCell>
                        <TableMeta primary={row.teacher.name} />
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {(
                            Object.keys(
                              ATTENDANCE_STATUS_LABELS_AR,
                            ) as AttendanceStatus[]
                          ).map((status) => (
                            <button
                              key={status}
                              type="button"
                              disabled={!canEdit}
                              onClick={() =>
                                setAttRows((rows) =>
                                  rows.map((r) =>
                                    r.teacher.id === row.teacher.id
                                      ? { ...r, status }
                                      : r,
                                  ),
                                )
                              }
                              className={cn(
                                'rounded-full px-3 py-1 text-xs font-medium transition-colors',
                                row.status === status
                                  ? status === 'present'
                                    ? 'bg-pastel-green'
                                    : status === 'absent'
                                      ? 'bg-pastel-pink'
                                      : 'bg-pastel-yellow'
                                  : 'border border-navy/10 text-muted hover:bg-navy/5',
                              )}
                            >
                              {ATTENDANCE_STATUS_LABELS_AR[status]}
                            </button>
                          ))}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Input
                          disabled={!canEdit}
                          value={row.note}
                          onChange={(e) =>
                            setAttRows((rows) =>
                              rows.map((r) =>
                                r.teacher.id === row.teacher.id
                                  ? { ...r, note: e.target.value }
                                  : r,
                              ),
                            )
                          }
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
