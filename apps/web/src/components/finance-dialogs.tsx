'use client'

import { Alert, Button, Dialog, Field, Input, Select, Textarea } from '@fk/ui'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { addDays, FEE_TYPE_LABELS, money, today, toMinor } from '@/lib/format'
import { useCommandKey } from '@/lib/hooks'

const amountOk = (value: string) => /^\d+(\.\d{1,2})?$/.test(value.trim()) && Number(value) > 0

function useFinanceRefresh() {
  const client = useQueryClient()
  return async () => {
    for (const key of [
      'invoices',
      'payments',
      'expenses',
      'statement',
      'finance-summary',
      'dashboard',
      'report-finance',
    ]) {
      await client.invalidateQueries({ queryKey: [key] })
    }
  }
}

/** Records money received. For a child, it settles the oldest open invoices of that kind first. */
export function PaymentDialog({
  studentId,
  studentName,
  branchId,
  onClose,
}: {
  studentId?: string
  studentName?: string
  branchId?: string | null
  onClose: () => void
}) {
  const refresh = useFinanceRefresh()
  const commandKey = useCommandKey()
  const [v, setV] = useState({
    incomeType: studentId ? 'tuition' : 'canteen',
    amount: '',
    method: 'cash',
    reference: '',
    note: '',
  })
  const save = useMutation({
    mutationFn: () =>
      api<{ allocatedMinor: number; amountMinor: number }>('/finance/payments', {
        method: 'POST',
        idempotencyKey: commandKey({ studentId, branchId, ...v }),
        body: {
          studentId,
          branchId: studentId ? undefined : branchId,
          incomeType: v.incomeType,
          amountMinor: toMinor(v.amount),
          method: v.method,
          reference: v.reference,
          note: v.note,
        },
      }),
    onSuccess: async (payment) => {
      const credit = payment.amountMinor - payment.allocatedMinor
      toast.success(credit > 0 ? `تم التسجيل. ${money(credit)} رصيد دائن للطفل` : 'تم تسجيل الدفعة')
      await refresh()
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="تسجيل دفعة"
      description={studentName ? `للطفل: ${studentName}` : 'إيراد بدون طفل (كانتين أو غيره)'}
      footer={
        <Button
          loading={save.isPending}
          disabled={!amountOk(v.amount) || (!studentId && !branchId)}
          onClick={() => save.mutate()}
        >
          تسجيل
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {!studentId && !branchId ? (
          <Alert tone="warning" className="sm:col-span-2">
            اختر الفرع من أعلى الصفحة أولاً.
          </Alert>
        ) : null}
        <Field label="النوع">
          {(props) => (
            <Select
              {...props}
              value={v.incomeType}
              onChange={(e) => setV({ ...v, incomeType: e.target.value })}
            >
              {(studentId
                ? ['tuition', 'uniform', 'books', 'transport', 'other']
                : ['canteen', 'other']
              ).map((type) => (
                <option key={type} value={type}>
                  {FEE_TYPE_LABELS[type]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="المبلغ (ج.م)" required>
          {(props) => (
            <Input
              {...props}
              inputMode="decimal"
              dir="ltr"
              className="text-start"
              value={v.amount}
              onChange={(e) => setV({ ...v, amount: e.target.value })}
              autoFocus
            />
          )}
        </Field>
        <Field label="طريقة الدفع">
          {(props) => (
            <Select
              {...props}
              value={v.method}
              onChange={(e) => setV({ ...v, method: e.target.value })}
            >
              <option value="cash">نقدي</option>
              <option value="transfer">تحويل</option>
              <option value="card">بطاقة</option>
              <option value="other">أخرى</option>
            </Select>
          )}
        </Field>
        <Field label="رقم الإيصال / المرجع">
          {(props) => (
            <Input
              {...props}
              value={v.reference}
              onChange={(e) => setV({ ...v, reference: e.target.value })}
            />
          )}
        </Field>
        <Field label="ملاحظة" className="sm:col-span-2">
          {(props) => (
            <Textarea
              {...props}
              rows={2}
              value={v.note}
              onChange={(e) => setV({ ...v, note: e.target.value })}
            />
          )}
        </Field>
      </div>
    </Dialog>
  )
}

export function InvoiceDialog({
  studentId,
  studentName,
  onClose,
}: {
  studentId: string
  studentName: string
  onClose: () => void
}) {
  const refresh = useFinanceRefresh()
  const [v, setV] = useState({
    feeType: 'tuition',
    amount: '',
    description: '',
    dueOn: addDays(today(), 7),
  })
  const save = useMutation({
    mutationFn: () =>
      api('/finance/invoices', {
        method: 'POST',
        body: {
          studentId,
          feeType: v.feeType,
          amountMinor: toMinor(v.amount),
          description: v.description,
          dueOn: v.dueOn,
        },
      }),
    onSuccess: async () => {
      toast.success('أُنشئت الفاتورة')
      await refresh()
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="فاتورة جديدة"
      description={`للطفل: ${studentName}`}
      footer={
        <Button
          loading={save.isPending}
          disabled={!amountOk(v.amount) || !v.dueOn}
          onClick={() => save.mutate()}
        >
          إنشاء
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="النوع">
          {(props) => (
            <Select
              {...props}
              value={v.feeType}
              onChange={(e) => setV({ ...v, feeType: e.target.value })}
            >
              {['tuition', 'uniform', 'books', 'transport', 'other'].map((type) => (
                <option key={type} value={type}>
                  {FEE_TYPE_LABELS[type]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="المبلغ (ج.م)" required>
          {(props) => (
            <Input
              {...props}
              inputMode="decimal"
              dir="ltr"
              className="text-start"
              value={v.amount}
              onChange={(e) => setV({ ...v, amount: e.target.value })}
            />
          )}
        </Field>
        <Field label="تاريخ الاستحقاق" required>
          {(props) => (
            <Input
              {...props}
              type="date"
              value={v.dueOn}
              onChange={(e) => setV({ ...v, dueOn: e.target.value })}
            />
          )}
        </Field>
        <Field label="الوصف">
          {(props) => (
            <Input
              {...props}
              value={v.description}
              onChange={(e) => setV({ ...v, description: e.target.value })}
            />
          )}
        </Field>
      </div>
    </Dialog>
  )
}

/** Payments are never edited: a mistake is corrected by a reversal (ADR-037). */
export function ReverseDialog({
  title,
  path,
  remainingMinor,
  allowPartial = true,
  onClose,
}: {
  title: string
  path: string
  remainingMinor: number
  allowPartial?: boolean
  onClose: () => void
}) {
  const refresh = useFinanceRefresh()
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const save = useMutation({
    mutationFn: () =>
      api(path, {
        method: 'POST',
        body: { reason, ...(allowPartial && amount ? { amountMinor: toMinor(amount) } : {}) },
      }),
    onSuccess: async () => {
      toast.success('تم تسجيل الإلغاء')
      await refresh()
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={title}
      description="لا يُحذف أي مبلغ: يُسجَّل قيد عكسي باسمك ويظهر في السجل."
      footer={
        <Button
          variant="danger"
          loading={save.isPending}
          disabled={reason.trim().length < 3 || (amount !== '' && !amountOk(amount))}
          onClick={() => save.mutate()}
        >
          تسجيل الإلغاء
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        {allowPartial ? (
          <Field
            label="المبلغ المُلغى (ج.م)"
            hint={`اتركه فارغاً لإلغاء المتبقي بالكامل: ${money(remainingMinor)}`}
          >
            {(props) => (
              <Input
                {...props}
                inputMode="decimal"
                dir="ltr"
                className="text-start"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            )}
          </Field>
        ) : null}
        <Field label="السبب" required>
          {(props) => (
            <Textarea
              {...props}
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </Field>
      </div>
    </Dialog>
  )
}
