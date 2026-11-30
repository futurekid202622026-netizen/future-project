import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown, ClipboardPen } from 'lucide-react'
import { useAuth } from '@/auth/AuthContext'
import { useBranchScope } from '@/auth/BranchContext'
import {
  createStudent,
  listClasses,
  listStudents,
  withdrawStudent,
} from '@/lib/api'
import type { ClassRoom } from '@/types/nursery'
import type { Student, StudentStatus } from '@/types/nursery'
import { STUDENT_STATUS_LABELS_AR } from '@/types/nursery'
import {
  applicationSelectClass,
  emptyApplicationValues,
  StudentApplicationForm,
  type StudentApplicationValues,
} from '@/components/students/StudentApplicationForm'
import { StudentReportShare } from '@/components/reports/StudentReportShare'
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

function toDateInput(iso: string) {
  return iso.slice(0, 10)
}

export function StudentsPage() {
  const { user, hasRole } = useAuth()
  const { branches, selectedBranchId } = useBranchScope()
  const canManage = hasRole('super_admin', 'branch_manager')

  const [students, setStudents] = useState<Student[]>([])
  const [classes, setClasses] = useState<ClassRoom[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [formOpen, setFormOpen] = useState(true)
  const [savedMessage, setSavedMessage] = useState<string | null>(null)
  const [statusFilter, setStatusFilter] = useState<StudentStatus | 'all'>('active')
  const [classFilter, setClassFilter] = useState('')
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [total, setTotal] = useState(0)

  const defaultBranchId =
    selectedBranchId ??
    user?.branchId ??
    branches.find((b) => b.status === 'active')?.id ??
    ''

  const [form, setForm] = useState<
    StudentApplicationValues & {
      branchId: string
      classId: string
      enrollmentDate: string
    }
  >({
    ...emptyApplicationValues(),
    branchId: defaultBranchId,
    classId: '',
    enrollmentDate: new Date().toISOString().slice(0, 10),
  })

  const classesForForm = useMemo(
    () => classes.filter((c) => c.branchId === form.branchId && c.status === 'active'),
    [classes, form.branchId],
  )

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300)
    return () => window.clearTimeout(timer)
  }, [search])

  useEffect(() => {
    setPage(1)
  }, [selectedBranchId, statusFilter, classFilter, debouncedSearch])

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const [studentResult, classList] = await Promise.all([
        listStudents({
          branchId: selectedBranchId,
          classId: classFilter || null,
          status: statusFilter === 'all' ? null : statusFilter,
          page,
          limit: 15,
          search: debouncedSearch || undefined,
        }),
        listClasses(selectedBranchId),
      ])
      setStudents(studentResult.students)
      setTotal(studentResult.total)
      setTotalPages(studentResult.totalPages)
      setClasses(classList.filter((c) => c.status === 'active'))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر التحميل')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [selectedBranchId, statusFilter, classFilter, debouncedSearch, page])

  useEffect(() => {
    setForm((f) => ({ ...f, branchId: defaultBranchId || f.branchId }))
  }, [defaultBranchId])

  async function onCreate(e: FormEvent) {
    e.preventDefault()
    if (!form.branchId) {
      setError('اختر فرعاً')
      return
    }
    if (!form.father.phone.trim() && !form.mother.phone.trim()) {
      setError('أدخل رقم هاتف الأب أو الأم')
      return
    }
    if (!form.applicationConsent) {
      setError('يجب الموافقة على تعليمات التسجيل')
      return
    }
    setSaving(true)
    setError(null)
    try {
      await createStudent({
        name: form.name.trim(),
        dob: form.dob,
        gender: form.gender,
        address: form.address.trim(),
        photoUrl: form.photoUrl.trim(),
        branchId: form.branchId,
        classId: form.classId || null,
        father: {
          ...form.father,
          name: form.father.name.trim(),
          phone: form.father.phone.trim(),
        },
        mother: {
          ...form.mother,
          name: form.mother.name.trim(),
          phone: form.mother.phone.trim(),
        },
        pickup: {
          ...form.pickup,
          authorizedName: form.pickup.authorizedName.trim(),
          authorizedRelation: form.pickup.authorizedRelation.trim(),
        },
        health: {
          diseases: form.health.diseases.trim(),
          allergies: form.health.allergies.trim(),
          otherNotes: form.health.otherNotes.trim(),
        },
        enrollmentDate: form.enrollmentDate,
        applicationConsent: true,
        feeCycle: form.feeCycle,
        nurseryShift: form.nurseryShift,
        monthlyFee: Number(form.monthlyFee) || 0,
        annualFee: Number(form.annualFee) || 0,
        birthCertificateReceived: form.birthCertificateReceived,
        birthCertificateUrl: form.birthCertificateUrl,
        receivedUniform: form.receivedUniform,
        receivedBooks: form.receivedBooks,
        enrollmentPaymentMethod: form.enrollmentPaymentMethod,
        paymentReceiptUrl: form.paymentReceiptUrl,
      })
      setForm({
        ...emptyApplicationValues(),
        branchId: defaultBranchId,
        classId: '',
        enrollmentDate: new Date().toISOString().slice(0, 10),
      })
      setSavedMessage('تم تسجيل الطالب بنجاح')
      window.setTimeout(() => setSavedMessage(null), 4000)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الحفظ')
    } finally {
      setSaving(false)
    }
  }

  async function onWithdraw(id: string) {
    if (!confirm('تسجيل انسحاب هذا الطالب؟')) return
    try {
      await withdrawStudent(id, 'withdrawn')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر التحديث')
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[1.75rem] font-semibold tracking-tight sm:text-[2rem]">إدارة الطلاب</h1>
        <p className="mt-2 text-muted">
          ملفات الطلاب، بيانات أولياء الأمور، وتعيين الفصل.
        </p>
      </div>

      {canManage && (
        <Card className="overflow-hidden border-navy/10">
          <CardHeader className="bg-linear-to-l from-pastel-yellow/80 via-white to-pastel-blue/50">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 flex size-10 items-center justify-center rounded-2xl bg-white text-navy shadow-sm">
                  <ClipboardPen className="size-5" aria-hidden />
                </span>
                <div>
                  <CardTitle>استمارة تسجيل طالب</CardTitle>
                  <CardDescription className="mt-1">
                    عبّئ بيانات الطفل وولي الأمر والمستندات، ثم احفظ لإنشاء الملف وعقد الالتحاق.
                  </CardDescription>
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setFormOpen((open) => !open)}
              >
                <ChevronDown
                  className={`size-4 transition ${formOpen ? 'rotate-180' : ''}`}
                  aria-hidden
                />
                {formOpen ? 'إخفاء الاستمارة' : 'إظهار الاستمارة'}
              </Button>
            </div>
          </CardHeader>
          {formOpen && (
            <CardContent className="pt-6">
              {savedMessage && (
                <p className="mb-4 rounded-xl bg-pastel-green/80 px-4 py-3 text-sm">
                  {savedMessage}
                </p>
              )}
              {error && (
                <p className="mb-4 rounded-xl bg-pastel-pink/70 px-4 py-3 text-sm">
                  {error}
                </p>
              )}
              <form className="space-y-5" onSubmit={(e) => void onCreate(e)}>
                <StudentApplicationForm
                  idPrefix="s"
                  values={form}
                  onChange={(next) =>
                    setForm((f) => ({
                      ...f,
                      ...next,
                    }))
                  }
                  extraFields={
                    <div className="grid gap-4 sm:grid-cols-3">
                      <div className="space-y-2">
                        <label className="block space-y-0.5" htmlFor="s-branch">
                          <span className="text-sm font-medium">الفرع</span>
                          <span className="block text-[11px] text-muted" dir="ltr">
                            Branch
                          </span>
                        </label>
                        <select
                          id="s-branch"
                          className={applicationSelectClass}
                          value={form.branchId}
                          disabled={hasRole('branch_manager')}
                          onChange={(e) =>
                            setForm((f) => ({
                              ...f,
                              branchId: e.target.value,
                              classId: '',
                            }))
                          }
                          required
                        >
                          <option value="">— اختر فرعاً —</option>
                          {branches
                            .filter((b) => b.status === 'active')
                            .map((b) => (
                              <option key={b.id} value={b.id}>
                                {b.name}
                              </option>
                            ))}
                        </select>
                      </div>
                      <div className="space-y-2">
                        <label className="block space-y-0.5" htmlFor="s-class">
                          <span className="text-sm font-medium">الفصل</span>
                          <span className="block text-[11px] text-muted" dir="ltr">
                            Class
                          </span>
                        </label>
                        <select
                          id="s-class"
                          className={applicationSelectClass}
                          value={form.classId}
                          onChange={(e) =>
                            setForm((f) => ({ ...f, classId: e.target.value }))
                          }
                        >
                          <option value="">— بدون فصل —</option>
                          {classesForForm.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="space-y-2">
                        <label className="block space-y-0.5" htmlFor="s-enroll">
                          <span className="text-sm font-medium">تاريخ التسجيل</span>
                          <span className="block text-[11px] text-muted" dir="ltr">
                            Enrollment date
                          </span>
                        </label>
                        <Input
                          id="s-enroll"
                          type="date"
                          dir="ltr"
                          value={form.enrollmentDate}
                          onChange={(e) =>
                            setForm((f) => ({
                              ...f,
                              enrollmentDate: e.target.value,
                            }))
                          }
                          required
                        />
                      </div>
                    </div>
                  }
                />
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-pastel-yellow/60 px-4 py-3">
                  <p className="text-sm text-muted">
                    بعد الحفظ يمكن فتح عقد الالتحاق وتحميله PDF من ملف الطالب.
                  </p>
                  <Button type="submit" disabled={saving} size="lg">
                    {saving ? 'جارٍ الحفظ…' : 'تسجيل الطالب'}
                  </Button>
                </div>
              </form>
            </CardContent>
          )}
        </Card>
      )}

      <Card>
        <CardHeader className="gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <CardTitle>قائمة الطلاب</CardTitle>
            <CardDescription>اضغط على الاسم لفتح الملف</CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <TableToolbar
            search={search}
            onSearchChange={setSearch}
            placeholder="بحث بالاسم أو ولي الأمر أو الهاتف"
          >
            <select
              className="fk-select"
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as StudentStatus | 'all')
              }
            >
              <option value="all">كل الحالات</option>
              <option value="active">نشط</option>
              <option value="inactive">غير نشط</option>
              <option value="withdrawn">منسحب</option>
            </select>
            <select
              className="fk-select"
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value)}
            >
              <option value="">كل الفصول</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </TableToolbar>
          {error && (
            <p className="mb-4 rounded-xl bg-pastel-pink/70 px-4 py-3 text-sm">
              {error}
            </p>
          )}
          {loading && <p className="text-sm text-muted">جارٍ التحميل…</p>}
          {!loading && (
            <Table minWidth="980px">
              <TableHeader>
                <TableRow>
                  <TableHead>الطالب</TableHead>
                  <TableHead>الفرع</TableHead>
                  <TableHead>الفصل</TableHead>
                  <TableHead>ولي الأمر</TableHead>
                  <TableHead>الحالة</TableHead>
                  <TableHead>إجراء</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {students.length === 0 ? (
                  <TableEmpty colSpan={6}>
                    لا يوجد طلاب مطابقون للبحث.
                  </TableEmpty>
                ) : (
                  students.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell>
                        <Link
                          to={`/students/${s.id}`}
                          className="font-medium text-navy underline-offset-2 hover:underline"
                        >
                          {s.name}
                        </Link>
                        <p className="mt-0.5 text-xs text-muted" dir="ltr">
                          {toDateInput(s.dob)}
                        </p>
                      </TableCell>
                      <TableCell>{s.branchName ?? '—'}</TableCell>
                      <TableCell>{s.className ?? '—'}</TableCell>
                      <TableCell>
                        <TableMeta
                          primary={s.guardianName}
                          secondary={s.guardianPhone}
                          secondaryDir="ltr"
                        />
                      </TableCell>
                      <TableCell>
                        <StatusBadge
                          status={s.status}
                          label={STUDENT_STATUS_LABELS_AR[s.status]}
                        />
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col items-start gap-2">
                          <div className="flex flex-wrap gap-1">
                            <Button asChild variant="ghost" size="sm">
                              <Link to={`/students/${s.id}`}>ملف</Link>
                            </Button>
                            {canManage && (
                              <Button asChild variant="ghost" size="sm">
                                <Link to={`/students/${s.id}/application`}>عقد</Link>
                              </Button>
                            )}
                            {canManage && s.status === 'active' && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => void onWithdraw(s.id)}
                              >
                                انسحاب
                              </Button>
                            )}
                          </div>
                          <StudentReportShare studentId={s.id} student={s} compact />
                        </div>
                      </TableCell>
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
    </div>
  )
}
