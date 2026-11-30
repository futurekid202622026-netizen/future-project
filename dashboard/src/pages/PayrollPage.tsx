import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useAuth } from '@/auth/AuthContext'
import { useBranchScope } from '@/auth/BranchContext'
import {
  adjustPayroll,
  generatePayroll,
  listPayroll,
  listTeachers,
  markPayrollPaid,
  type Payroll,
  type Teacher,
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
import { StatusBadge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableMeta,
  TableRow,
} from '@/components/ui/table'
import { cn } from '@/lib/utils'

function currentMonth() {
  return new Date().toISOString().slice(0, 7)
}

function money(value: number) {
  return value.toLocaleString('ar-EG')
}

export function PayrollPage() {
  const { hasRole, hasPermission } = useAuth()
  const { selectedBranchId } = useBranchScope()
  const canManage = hasPermission('payroll')
  const formRef = useRef<HTMLDivElement>(null)

  const [month, setMonth] = useState(currentMonth())
  const [payrolls, setPayrolls] = useState<Payroll[]>([])
  const [teachers, setTeachers] = useState<Teacher[]>([])
  const [loading, setLoading] = useState(true)
  const [generating, setGenerating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [adjust, setAdjust] = useState({
    teacherId: '',
    type: 'bonus' as 'bonus' | 'deduction',
    amount: '',
    note: '',
  })

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const [rows, teacherResult] = await Promise.all([
        listPayroll({
          month,
          branchId: selectedBranchId,
        }),
        listTeachers({
          branchId: selectedBranchId,
          limit: 200,
        }).catch(() => ({ teachers: [] as Teacher[] })),
      ])
      setPayrolls(rows)
      setTeachers(teacherResult.teachers)
      setAdjust((form) => ({
        ...form,
        teacherId: form.teacherId || teacherResult.teachers[0]?.id || '',
      }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر التحميل')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [month, selectedBranchId])

  async function onGenerate() {
    if (!canManage) return
    if (hasRole('super_admin') && !selectedBranchId) {
      setError('اختر فرعاً من الشريط العلوي قبل توليد المرتبات')
      return
    }
    setGenerating(true)
    setError(null)
    setMessage(null)
    try {
      const rows = await generatePayroll({
        month,
        branchId: selectedBranchId ?? undefined,
      })
      setPayrolls(rows)
      setMessage(`تم توليد ${rows.length} سجل مرتب لشهر ${month}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر التوليد')
    } finally {
      setGenerating(false)
    }
  }

  function startAdjust(teacherId: string, type: 'bonus' | 'deduction') {
    setAdjust((form) => ({
      ...form,
      teacherId,
      type,
      amount: '',
      note: '',
    }))
    setMessage(null)
    setError(null)
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  async function onAdjust(event: FormEvent) {
    event.preventDefault()
    if (!canManage) return
    if (!adjust.teacherId) {
      setError('اختر معلماً')
      return
    }
    const amount = Number(adjust.amount)
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('أدخل مبلغاً أكبر من صفر')
      return
    }
    setSaving(true)
    setError(null)
    setMessage(null)
    try {
      await adjustPayroll({
        teacherId: adjust.teacherId,
        month,
        type: adjust.type,
        amount,
        note: adjust.note.trim() || undefined,
        branchId: selectedBranchId ?? undefined,
      })
      const teacherName =
        teachers.find((t) => t.id === adjust.teacherId)?.name ?? 'المعلم'
      setAdjust((form) => ({ ...form, amount: '', note: '' }))
      setMessage(
        adjust.type === 'bonus'
          ? `تمت إضافة مكافأة ${money(amount)} لـ ${teacherName}`
          : `تم خصم ${money(amount)} من ${teacherName}`,
      )
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ الخصم أو المكافأة')
    } finally {
      setSaving(false)
    }
  }

  async function onPay(id: string) {
    try {
      await markPayrollPaid(id)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسجيل الصرف')
    }
  }

  const totals = payrolls.reduce(
    (acc, p) => {
      acc.base += p.baseSalary
      acc.deductions += p.deductions
      acc.bonuses += p.bonuses
      acc.net += p.netAmount
      return acc
    },
    { base: 0, deductions: 0, bonuses: 0, net: 0 },
  )

  const selectedTeacherName =
    teachers.find((t) => t.id === adjust.teacherId)?.name ?? ''

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[1.75rem] font-semibold tracking-tight sm:text-[2rem]">
          صرف المرتبات
        </h1>
        <p className="mt-2 text-muted">
          ولّد مرتبات الشهر، ثم أضف مكافأة أو خصماً لأي معلم قبل الصرف.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>التوليد والعرض</CardTitle>
          <CardDescription>
            تأكد من تسجيل حضور المعلمين أولاً لحساب خصم الغياب بدقة.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <label className="text-xs text-muted" htmlFor="pay-month">
              الشهر
            </label>
            <Input
              id="pay-month"
              type="month"
              dir="ltr"
              className="w-auto"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
            />
          </div>
          {canManage && (
            <Button
              type="button"
              onClick={() => void onGenerate()}
              disabled={generating}
            >
              {generating ? 'جارٍ التوليد…' : 'توليد مرتبات الشهر'}
            </Button>
          )}
        </CardContent>
      </Card>

      {canManage && (
        <Card>
          <div ref={formRef}>
            <CardHeader>
            <CardTitle>
              {adjust.type === 'bonus' ? 'إضافة مكافأة' : 'إضافة خصم'}
            </CardTitle>
            <CardDescription>
              {selectedTeacherName
                ? `المعلم: ${selectedTeacherName} — شهر ${month}`
                : `يُضاف على مرتب شهر ${month}. خصم الغياب يُحسب تلقائياً.`}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
              onSubmit={(e) => void onAdjust(e)}
            >
              <div className="space-y-1 sm:col-span-2 lg:col-span-1">
                <label className="text-xs text-muted" htmlFor="adj-teacher">
                  المعلم
                </label>
                <select
                  id="adj-teacher"
                  className="fk-select w-full"
                  value={adjust.teacherId}
                  onChange={(e) =>
                    setAdjust((form) => ({ ...form, teacherId: e.target.value }))
                  }
                  required
                >
                  <option value="">— اختر معلماً —</option>
                  {teachers.map((teacher) => (
                    <option key={teacher.id} value={teacher.id}>
                      {teacher.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <p className="text-xs text-muted">النوع</p>
                <div className="flex h-11 gap-1">
                  {(
                    [
                      ['bonus', 'مكافأة'],
                      ['deduction', 'خصم'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() =>
                        setAdjust((form) => ({ ...form, type: key }))
                      }
                      className={cn(
                        'flex-1 rounded-xl text-sm font-medium transition-colors',
                        adjust.type === key
                          ? key === 'bonus'
                            ? 'bg-pastel-green text-navy'
                            : 'bg-pastel-pink text-navy'
                          : 'border border-navy/10 text-muted hover:bg-navy/5',
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-xs text-muted" htmlFor="adj-amount">
                  المبلغ
                </label>
                <Input
                  id="adj-amount"
                  type="number"
                  min={0.01}
                  step="0.01"
                  dir="ltr"
                  placeholder="0"
                  value={adjust.amount}
                  onChange={(e) =>
                    setAdjust((form) => ({ ...form, amount: e.target.value }))
                  }
                  required
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-muted" htmlFor="adj-note">
                  السبب (اختياري)
                </label>
                <Input
                  id="adj-note"
                  placeholder={
                    adjust.type === 'bonus' ? 'مثلاً: تميز هذا الشهر' : 'مثلاً: تأخير'
                  }
                  value={adjust.note}
                  onChange={(e) =>
                    setAdjust((form) => ({ ...form, note: e.target.value }))
                  }
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-4">
                <Button
                  type="submit"
                  disabled={saving}
                  className={
                    adjust.type === 'deduction'
                      ? 'bg-[#c45c6a] shadow-none hover:bg-[#b04e5c]'
                      : undefined
                  }
                >
                  {saving
                    ? 'جارٍ الحفظ…'
                    : adjust.type === 'bonus'
                      ? 'إضافة المكافأة'
                      : 'إضافة الخصم'}
                </Button>
              </div>
            </form>
          </CardContent>
          </div>
        </Card>
      )}

      {error && (
        <p className="rounded-xl bg-pastel-pink/70 px-4 py-3 text-sm">{error}</p>
      )}
      {message && (
        <p className="rounded-xl bg-pastel-green/70 px-4 py-3 text-sm">
          {message}
        </p>
      )}

      {payrolls.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-4">
          <div className="rounded-xl bg-pastel-blue/60 px-4 py-3">
            <p className="text-xs text-muted">إجمالي الأساسي</p>
            <p className="text-lg font-semibold" dir="ltr">
              {money(totals.base)}
            </p>
          </div>
          <div className="rounded-xl bg-pastel-pink/60 px-4 py-3">
            <p className="text-xs text-muted">الخصومات</p>
            <p className="text-lg font-semibold" dir="ltr">
              {money(totals.deductions)}
            </p>
          </div>
          <div className="rounded-xl bg-pastel-yellow/70 px-4 py-3">
            <p className="text-xs text-muted">المكافآت</p>
            <p className="text-lg font-semibold" dir="ltr">
              {money(totals.bonuses)}
            </p>
          </div>
          <div className="rounded-xl bg-pastel-green/60 px-4 py-3">
            <p className="text-xs text-muted">الصافي</p>
            <p className="text-lg font-semibold" dir="ltr">
              {money(totals.net)}
            </p>
          </div>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>سجل المرتبات</CardTitle>
        </CardHeader>
        <CardContent>
          {loading && <p className="text-sm text-muted">جارٍ التحميل…</p>}
          {!loading && payrolls.length === 0 && (
            <p className="text-sm text-muted">
              لا توجد سجلات. أضف خصماً أو مكافأة، أو اضغط «توليد مرتبات الشهر».
            </p>
          )}
          {!loading && payrolls.length > 0 && (
            <Table minWidth="980px">
              <TableHeader>
                <TableRow>
                  <TableHead>المعلم</TableHead>
                  <TableHead>الأساسي</TableHead>
                  <TableHead>غياب</TableHead>
                  <TableHead>خصم إضافي</TableHead>
                  <TableHead>إجمالي الخصم</TableHead>
                  <TableHead>مكافأة</TableHead>
                  <TableHead>الصافي</TableHead>
                  <TableHead>الحالة</TableHead>
                  {canManage && <TableHead>إجراء</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {payrolls.map((p) => {
                  const adjustments = p.adjustments ?? []
                  return (
                    <TableRow key={p.id}>
                      <TableCell>
                        <TableMeta
                          primary={p.teacherName ?? '—'}
                          secondary={p.branchName}
                        />
                        {adjustments.length > 0 && (
                          <ul className="mt-1.5 space-y-0.5 text-xs text-muted">
                            {adjustments.map((item) => (
                              <li key={item.id}>
                                {item.type === 'bonus' ? 'مكافأة' : 'خصم'}{' '}
                                <span dir="ltr">{money(item.amount)}</span>
                                {item.note ? ` — ${item.note}` : ''}
                              </li>
                            ))}
                          </ul>
                        )}
                      </TableCell>
                      <TableCell dir="ltr">{money(p.baseSalary)}</TableCell>
                      <TableCell>{p.absenceDays}</TableCell>
                      <TableCell dir="ltr">
                        {money(p.extraDeductions ?? 0)}
                      </TableCell>
                      <TableCell dir="ltr">{money(p.deductions)}</TableCell>
                      <TableCell dir="ltr">{money(p.bonuses)}</TableCell>
                      <TableCell dir="ltr" className="font-semibold">
                        {money(p.netAmount)}
                      </TableCell>
                      <TableCell>
                        <StatusBadge
                          status={p.status}
                          label={p.status === 'paid' ? 'مدفوع' : 'معلّق'}
                        />
                      </TableCell>
                      {canManage && (
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {p.status === 'pending' && (
                              <>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() =>
                                    startAdjust(p.teacherId, 'bonus')
                                  }
                                >
                                  مكافأة
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() =>
                                    startAdjust(p.teacherId, 'deduction')
                                  }
                                >
                                  خصم
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => void onPay(p.id)}
                                >
                                  صرف
                                </Button>
                              </>
                            )}
                          </div>
                        </TableCell>
                      )}
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
