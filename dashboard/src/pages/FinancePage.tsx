import { useEffect, useState, type FormEvent } from 'react'
import { useAuth } from '@/auth/AuthContext'
import { useBranchScope } from '@/auth/BranchContext'
import {
  createExpense,
  createPayment,
  deleteExpense,
  deletePayment,
  fetchFinanceSummary,
  listExpenses,
  listPayments,
  listStudents,
  markPaymentPaid,
  updateExpense,
  updatePayment,
  type Expense,
  type FinanceSummary,
  type Payment,
} from '@/lib/api'
import type { Student } from '@/types/nursery'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { StatusBadge } from '@/components/ui/badge'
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
import { TableToolbar } from '@/components/ui/table-toolbar'
import { Pagination } from '@/components/ui/pagination'

type Tab = 'overview' | 'payments' | 'expenses'
const today = () => new Date().toISOString().slice(0, 10)

const FEE_TYPES = ['رسوم دراسية', 'كانتين', 'زي موحّد', 'كتب', 'أخرى'] as const
const CANTEEN_FEE_TYPE = 'كانتين'

const EXPENSE_LABELS: Record<Expense['category'], string> = {
  supplies: 'مستلزمات',
  maintenance: 'صيانة',
  utilities: 'مرافق',
  rent: 'إيجار',
  transport: 'نقل',
  other: 'أخرى',
}

const PAYMENT_STATUS_LABELS: Record<Payment['status'], string> = {
  paid: 'مدفوع',
  overdue: 'متأخر',
  due: 'مستحق',
}

export function FinancePage() {
  const { hasRole } = useAuth()
  const { selectedBranchId } = useBranchScope()
  const [tab, setTab] = useState<Tab>('overview')
  const [summary, setSummary] = useState<FinanceSummary | null>(null)
  const [payments, setPayments] = useState<Payment[]>([])
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [students, setStudents] = useState<Student[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [paymentPage, setPaymentPage] = useState(1)
  const [expensePage, setExpensePage] = useState(1)
  const [paymentSearch, setPaymentSearch] = useState('')
  const [expenseSearch, setExpenseSearch] = useState('')
  const [debouncedPaymentSearch, setDebouncedPaymentSearch] = useState('')
  const [debouncedExpenseSearch, setDebouncedExpenseSearch] = useState('')
  const [paymentTotal, setPaymentTotal] = useState(0)
  const [paymentTotalPages, setPaymentTotalPages] = useState(1)
  const [expenseTotal, setExpenseTotal] = useState(0)
  const [expenseTotalPages, setExpenseTotalPages] = useState(1)
  const [paymentForm, setPaymentForm] = useState({
    studentId: '',
    feeType: 'رسوم دراسية',
    amount: '',
    dueDate: today(),
    status: 'due' as 'due' | 'paid',
    method: 'cash' as Payment['method'],
    note: '',
  })
  const [expenseForm, setExpenseForm] = useState({
    category: 'supplies' as Expense['category'],
    amount: '',
    date: today(),
    description: '',
  })
  const [editingPaymentId, setEditingPaymentId] = useState<string | null>(null)
  const [editingExpenseId, setEditingExpenseId] = useState<string | null>(null)

  useEffect(() => {
    const timer = window.setTimeout(
      () => setDebouncedPaymentSearch(paymentSearch.trim()),
      300,
    )
    return () => window.clearTimeout(timer)
  }, [paymentSearch])

  useEffect(() => {
    const timer = window.setTimeout(
      () => setDebouncedExpenseSearch(expenseSearch.trim()),
      300,
    )
    return () => window.clearTimeout(timer)
  }, [expenseSearch])

  useEffect(() => {
    setPaymentPage(1)
  }, [selectedBranchId, debouncedPaymentSearch])

  useEffect(() => {
    setExpensePage(1)
  }, [selectedBranchId, debouncedExpenseSearch])

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const [nextSummary, nextPayments, nextExpenses, nextStudents] =
        await Promise.all([
          fetchFinanceSummary({ branchId: selectedBranchId }),
          listPayments({
            branchId: selectedBranchId,
            page: paymentPage,
            limit: 15,
            search: debouncedPaymentSearch || undefined,
          }),
          listExpenses({
            branchId: selectedBranchId,
            page: expensePage,
            limit: 15,
            search: debouncedExpenseSearch || undefined,
          }),
          listStudents({
            branchId: selectedBranchId,
            status: 'active',
            limit: 200,
          }).catch(() => ({ students: [] as Student[] })),
        ])
      setSummary(nextSummary)
      setPayments(nextPayments.payments)
      setPaymentTotal(nextPayments.total)
      setPaymentTotalPages(nextPayments.totalPages)
      setExpenses(nextExpenses.expenses)
      setExpenseTotal(nextExpenses.total)
      setExpenseTotalPages(nextExpenses.totalPages)
      setStudents(nextStudents.students)
      setPaymentForm((form) => ({
        ...form,
        studentId:
          form.feeType === CANTEEN_FEE_TYPE
            ? form.studentId
            : form.studentId || nextStudents.students[0]?.id || '',
      }))
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'تعذر تحميل البيانات المالية',
      )
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [
    selectedBranchId,
    paymentPage,
    expensePage,
    debouncedPaymentSearch,
    debouncedExpenseSearch,
  ])

  async function addPayment(event: FormEvent) {
    event.preventDefault()
    const isCanteen = paymentForm.feeType === CANTEEN_FEE_TYPE
    if (!isCanteen && !paymentForm.studentId) {
      setError('اختر طالباً أولاً')
      return
    }
    if (isCanteen && !paymentForm.studentId && !selectedBranchId && hasRole('super_admin')) {
      setError('اختر فرعاً من الشريط العلوي لتسجيل واردات الكانتين')
      return
    }
    try {
      const payload = {
        studentId: paymentForm.studentId || null,
        branchId: selectedBranchId ?? undefined,
        feeType: paymentForm.feeType,
        amount: Number(paymentForm.amount),
        dueDate: paymentForm.dueDate,
        status: paymentForm.status,
        method: paymentForm.method,
        note: paymentForm.note,
      }
      if (editingPaymentId) {
        await updatePayment(editingPaymentId, payload)
        setEditingPaymentId(null)
      } else {
        await createPayment(payload)
      }
      setPaymentForm((form) => ({
        ...form,
        amount: '',
        note: '',
        studentId: form.feeType === CANTEEN_FEE_TYPE ? '' : form.studentId,
        status: form.feeType === CANTEEN_FEE_TYPE ? 'paid' : 'due',
      }))
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إضافة الدفعة')
    }
  }

  async function addExpense(event: FormEvent) {
    event.preventDefault()
    if (!selectedBranchId && hasRole('super_admin')) {
      setError('اختر فرعاً من الشريط العلوي')
      return
    }
    try {
      const payload = {
        branchId: selectedBranchId ?? undefined,
        category: expenseForm.category,
        amount: Number(expenseForm.amount),
        date: expenseForm.date,
        description: expenseForm.description,
      }
      if (editingExpenseId) {
        await updateExpense(editingExpenseId, payload)
        setEditingExpenseId(null)
      } else {
        await createExpense(payload)
      }
      setExpenseForm((form) => ({ ...form, amount: '', description: '' }))
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إضافة المصروف')
    }
  }

  const cards = summary
    ? [
        ['إجمالي الواردات', summary.revenue, 'bg-pastel-green/60'],
        ['واردات الكانتين', summary.canteenRevenue ?? 0, 'bg-pastel-yellow/70'],
        ['المصروفات', summary.expenses, 'bg-pastel-pink/60'],
        ['المرتبات المصروفة', summary.payroll, 'bg-pastel-yellow/50'],
        ['الصافي', summary.net, 'bg-pastel-blue/60'],
      ]
    : []

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[1.75rem] font-semibold tracking-tight sm:text-[2rem]">الشؤون المالية</h1>
        <p className="mt-2 text-muted">
          الواردات تشمل الرسوم والكانتين، والمصروفات والمرتبات حسب الفرع.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {(
          [
            ['overview', 'الملخص'],
            ['payments', 'الواردات'],
            ['expenses', 'المصروفات'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`rounded-full px-4 py-2 text-sm font-medium ${
              tab === key ? 'bg-pastel-blue text-navy' : 'bg-surface text-muted'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {error && (
        <p className="rounded-xl bg-pastel-pink/70 px-4 py-3 text-sm">{error}</p>
      )}
      {loading && <p className="text-sm text-muted">جارٍ التحميل…</p>}

      {tab === 'overview' && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {cards.map(([label, value, color]) => (
              <div key={String(label)} className={`rounded-xl px-4 py-3 ${color}`}>
                <p className="text-xs text-muted">{label}</p>
                <p className="text-xl font-semibold" dir="ltr">
                  {Number(value).toLocaleString()}
                </p>
              </div>
            ))}
          </div>
          {summary && (
            <Card>
              <CardHeader>
                <CardTitle>المستحقات المتأخرة</CardTitle>
                <CardDescription>
                  مبالغ غير محصلة للمتابعة مع أولياء الأمور
                </CardDescription>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-semibold" dir="ltr">
                  {summary.outstanding.toLocaleString()}
                </p>
              </CardContent>
            </Card>
          )}
        </>
      )}

      {tab === 'payments' && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>تسجيل وارد</CardTitle>
              <CardDescription>
                الرسوم على الطالب، والكانتين وارد مستقل أو مربوط بطالب.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form
                className="grid gap-4 sm:grid-cols-2"
                onSubmit={(e) => void addPayment(e)}
              >
                <select
                  className="fk-select"
                  value={paymentForm.feeType}
                  onChange={(e) =>
                    setPaymentForm((f) => ({
                      ...f,
                      feeType: e.target.value,
                      status:
                        e.target.value === CANTEEN_FEE_TYPE ? 'paid' : f.status,
                      studentId:
                        e.target.value === CANTEEN_FEE_TYPE ? '' : f.studentId,
                    }))
                  }
                >
                  {FEE_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </select>
                <select
                  className="fk-select"
                  value={paymentForm.studentId}
                  onChange={(e) =>
                    setPaymentForm((f) => ({
                      ...f,
                      studentId: e.target.value,
                    }))
                  }
                  required={paymentForm.feeType !== CANTEEN_FEE_TYPE}
                >
                  <option value="">
                    {paymentForm.feeType === CANTEEN_FEE_TYPE
                      ? '— بدون طالب (مبيعات الكانتين) —'
                      : '— اختر طالباً —'}
                  </option>
                  {students.map((student) => (
                    <option key={student.id} value={student.id}>
                      {student.name}
                    </option>
                  ))}
                </select>
                <Input
                  type="number"
                  min={1}
                  dir="ltr"
                  placeholder="المبلغ"
                  value={paymentForm.amount}
                  onChange={(e) =>
                    setPaymentForm((f) => ({ ...f, amount: e.target.value }))
                  }
                  required
                />
                <Input
                  type="date"
                  dir="ltr"
                  value={paymentForm.dueDate}
                  onChange={(e) =>
                    setPaymentForm((f) => ({ ...f, dueDate: e.target.value }))
                  }
                  required
                />
                <select
                  className="fk-select"
                  value={paymentForm.status}
                  onChange={(e) =>
                    setPaymentForm((f) => ({
                      ...f,
                      status: e.target.value as 'due' | 'paid',
                    }))
                  }
                >
                  <option value="due">مستحق</option>
                  <option value="paid">مدفوع</option>
                </select>
                <select
                  className="fk-select"
                  value={paymentForm.method}
                  onChange={(e) =>
                    setPaymentForm((f) => ({
                      ...f,
                      method: e.target.value as Payment['method'],
                    }))
                  }
                >
                  <option value="cash">نقدي</option>
                  <option value="card">بطاقة</option>
                  <option value="transfer">تحويل</option>
                  <option value="other">أخرى</option>
                </select>
                <Input
                  className="sm:col-span-2"
                  placeholder="ملاحظة (اختياري)"
                  value={paymentForm.note}
                  onChange={(e) =>
                    setPaymentForm((f) => ({ ...f, note: e.target.value }))
                  }
                />
                <div className="sm:col-span-2">
                  <Button type="submit">
                    {editingPaymentId ? 'حفظ تعديل الوارد' : 'إضافة وارد'}
                  </Button>
                  {editingPaymentId && (
                    <Button
                      type="button"
                      variant="outline"
                      className="ms-2"
                      onClick={() => setEditingPaymentId(null)}
                    >
                      إلغاء
                    </Button>
                  )}
                </div>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>سجل الواردات</CardTitle>
            </CardHeader>
            <CardContent>
              <TableToolbar
                search={paymentSearch}
                onSearchChange={setPaymentSearch}
                placeholder="بحث بالطالب أو نوع الوارد"
              />
              <Table minWidth="760px">
                <TableHeader>
                  <TableRow>
                    <TableHead>المصدر</TableHead>
                    <TableHead>النوع</TableHead>
                    <TableHead>المبلغ</TableHead>
                    <TableHead>الاستحقاق</TableHead>
                    <TableHead>الحالة</TableHead>
                    <TableHead>إجراء</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {payments.length === 0 ? (
                    <TableEmpty colSpan={6}>لا توجد واردات مسجّلة.</TableEmpty>
                  ) : (
                    payments.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell>
                          <TableMeta
                            primary={p.studentName || '—'}
                            secondary={p.guardianPhone || undefined}
                            secondaryDir="ltr"
                          />
                        </TableCell>
                        <TableCell>{p.feeType}</TableCell>
                        <TableCell dir="ltr" className="font-semibold">
                          {p.amount.toLocaleString()}
                        </TableCell>
                        <TableCell dir="ltr">{p.dueDate.slice(0, 10)}</TableCell>
                        <TableCell>
                          <StatusBadge
                            status={p.status}
                            label={PAYMENT_STATUS_LABELS[p.status]}
                          />
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {p.status !== 'paid' && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => void markPaymentPaid(p.id).then(load)}
                              >
                                تسجيل الدفع
                              </Button>
                            )}
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setEditingPaymentId(p.id)
                                setPaymentForm({
                                  studentId: p.studentId ?? '',
                                  feeType: p.feeType,
                                  amount: String(p.amount),
                                  dueDate: p.dueDate.slice(0, 10),
                                  status: p.status === 'paid' ? 'paid' : 'due',
                                  method: p.method,
                                  note: p.note,
                                })
                              }}
                            >
                              تعديل
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                if (!confirm('حذف هذا الوارد؟')) return
                                void deletePayment(p.id).then(load)
                              }}
                            >
                              حذف
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
              <Pagination
                page={paymentPage}
                totalPages={paymentTotalPages}
                total={paymentTotal}
                onPageChange={setPaymentPage}
              />
            </CardContent>
          </Card>
        </>
      )}

      {tab === 'expenses' && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>إضافة مصروف</CardTitle>
            </CardHeader>
            <CardContent>
              <form
                className="grid gap-4 sm:grid-cols-2"
                onSubmit={(e) => void addExpense(e)}
              >
                <select
                  className="fk-select"
                  value={expenseForm.category}
                  onChange={(e) =>
                    setExpenseForm((f) => ({
                      ...f,
                      category: e.target.value as Expense['category'],
                    }))
                  }
                >
                  {Object.entries(EXPENSE_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
                <Input
                  type="number"
                  min={1}
                  dir="ltr"
                  placeholder="المبلغ"
                  value={expenseForm.amount}
                  onChange={(e) =>
                    setExpenseForm((f) => ({ ...f, amount: e.target.value }))
                  }
                  required
                />
                <Input
                  type="date"
                  dir="ltr"
                  value={expenseForm.date}
                  onChange={(e) =>
                    setExpenseForm((f) => ({ ...f, date: e.target.value }))
                  }
                  required
                />
                <Input
                  placeholder="الوصف"
                  value={expenseForm.description}
                  onChange={(e) =>
                    setExpenseForm((f) => ({
                      ...f,
                      description: e.target.value,
                    }))
                  }
                />
                <div className="sm:col-span-2">
                  <Button type="submit">
                    {editingExpenseId ? 'حفظ تعديل المصروف' : 'إضافة مصروف'}
                  </Button>
                  {editingExpenseId && (
                    <Button
                      type="button"
                      variant="outline"
                      className="ms-2"
                      onClick={() => setEditingExpenseId(null)}
                    >
                      إلغاء
                    </Button>
                  )}
                </div>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>سجل المصروفات</CardTitle>
            </CardHeader>
            <CardContent>
              <TableToolbar
                search={expenseSearch}
                onSearchChange={setExpenseSearch}
                placeholder="بحث بالوصف"
              />
              <Table minWidth="680px">
                <TableHeader>
                  <TableRow>
                    <TableHead>الفئة</TableHead>
                    <TableHead>الوصف</TableHead>
                    <TableHead>التاريخ</TableHead>
                    <TableHead>المبلغ</TableHead>
                    <TableHead>إجراء</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {expenses.length === 0 ? (
                    <TableEmpty colSpan={5}>لا توجد مصروفات.</TableEmpty>
                  ) : (
                    expenses.map((expense) => (
                      <TableRow key={expense.id}>
                        <TableCell>
                          {EXPENSE_LABELS[expense.category]}
                        </TableCell>
                        <TableCell className="max-w-56 truncate text-muted">
                          {expense.description || '—'}
                        </TableCell>
                        <TableCell dir="ltr">
                          {expense.date.slice(0, 10)}
                        </TableCell>
                        <TableCell dir="ltr" className="font-semibold">
                          {expense.amount.toLocaleString()}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setEditingExpenseId(expense.id)
                                setExpenseForm({
                                  category: expense.category,
                                  amount: String(expense.amount),
                                  date: expense.date.slice(0, 10),
                                  description: expense.description,
                                })
                              }}
                            >
                              تعديل
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                void deleteExpense(expense.id).then(load)
                              }
                            >
                              حذف
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
              <Pagination
                page={expensePage}
                totalPages={expenseTotalPages}
                total={expenseTotal}
                onPageChange={setExpensePage}
              />
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
