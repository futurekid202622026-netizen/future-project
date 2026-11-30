'use client'

import { canFinanceOperation } from '@fk/shared'
import { Badge, Button, Card, Checkbox, Dialog, Field, Input, Select, Stat } from '@fk/ui'
import { useMutation, useQuery } from '@tanstack/react-query'
import { FilePlus, Pencil, Wallet } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { InvoiceDialog, PaymentDialog } from '@/components/finance-dialogs'
import { QueryState } from '@/components/query-state'
import { api } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import {
  FEE_TYPE_LABELS,
  formatDate,
  METHOD_LABELS,
  money,
  STATUS_LABELS,
  toMinor,
} from '@/lib/format'
import { can, useMe } from '@/lib/session'
import { useRefreshStudent } from './details-tab'
import type { StudentProfile } from './types'

type Statement = {
  totals: {
    billedMinor: number
    paidMinor: number
    outstandingMinor: number
    receivedMinor: number
    unallocatedMinor: number
    invoiceCount: number
    paymentCount: number
  }
  invoices: {
    id: string
    feeType: string
    description: string
    dueOn: string
    billedMinor: number
    paidMinor: number
    outstandingMinor: number
    status: 'open' | 'overdue' | 'paid'
  }[]
  payments: {
    id: string
    paidAt: string
    amountMinor: number
    method: string
    incomeType: string
    reversesPaymentId: string | null
  }[]
  invoiceNextCursor: string | null
  paymentNextCursor: string | null
}

const SHIFTS: Record<string, string> = { morning: 'صباحية', evening: 'مسائية', both: 'الفترتان' }

export function FeesTab({ student, manage }: { student: StudentProfile; manage: boolean }) {
  const me = useMe()
  const finance = can(me, 'finance') && me.role !== 'teacher'
  const documentsRead = me.role !== 'custom_staff' || can(me, 'students.documents.read')
  const [dialog, setDialog] = useState<null | 'payment' | 'invoice' | 'enrollment'>(null)
  const [invoicePages, setInvoicePages] = useState<string[]>([])
  const [paymentPages, setPaymentPages] = useState<string[]>([])
  const invoiceCursor = invoicePages.at(-1) ?? null
  const paymentCursor = paymentPages.at(-1) ?? null
  const statement = useQuery({
    queryKey: ['statement', student.id, invoiceCursor, paymentCursor],
    queryFn: ({ signal }) =>
      api<Statement>(`/finance/students/${student.id}/statement`, {
        query: { invoiceCursor, paymentCursor, limit: 50 },
        signal,
      }),
    enabled: finance,
  })
  const e = student.enrollment

  return (
    <div className="flex flex-col gap-6">
      {e ? (
        <Card>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-bold">بيانات التسجيل</h2>
            {manage ? (
              <Button variant="outline" size="sm" onClick={() => setDialog('enrollment')}>
                <Pencil className="size-4" aria-hidden />
                تعديل
              </Button>
            ) : null}
          </div>
          <dl className="grid gap-3 sm:grid-cols-3">
            {(
              [
                [
                  'نوع الرسوم',
                  e.feeCycle === 'monthly' ? 'شهري' : e.feeCycle === 'annual' ? 'سنوي' : '—',
                ],
                ['الاشتراك الشهري', e.monthlyFeeMinor ? money(e.monthlyFeeMinor) : '—'],
                ['الاشتراك السنوي', e.annualFeeMinor ? money(e.annualFeeMinor) : '—'],
                ['الفترة', e.shift ? SHIFTS[e.shift] : '—'],
                [
                  'التوصيل',
                  e.deliveryMethod === 'nursery'
                    ? 'باص الحضانة'
                    : e.deliveryMethod === 'guardian'
                      ? 'ولي الأمر'
                      : '—',
                ],
                ['موافقة ولي الأمر', e.consentAt ? formatDate(e.consentAt) : 'لم تُسجَّل'],
              ] as const
            ).map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-muted">{label}</dt>
                <dd className="font-medium">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-4 flex flex-wrap gap-2">
            {documentsRead ? (
              <Badge tone={e.birthCertificateReceived ? 'success' : 'warning'}>
                شهادة الميلاد {e.birthCertificateReceived ? 'مستلمة' : 'لم تُسلَّم'}
              </Badge>
            ) : null}
            <Badge tone={e.receivedUniform ? 'success' : 'neutral'}>
              الزي {e.receivedUniform ? 'مستلم' : 'لم يُستلم'}
            </Badge>
            <Badge tone={e.receivedBooks ? 'success' : 'neutral'}>
              الكتب {e.receivedBooks ? 'مستلمة' : 'لم تُستلم'}
            </Badge>
          </div>
        </Card>
      ) : null}

      {finance ? (
        <QueryState query={statement}>
          {(data) => (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat label="إجمالي المطلوب" value={money(data.totals.billedMinor)} />
                <Stat label="المدفوع" value={money(data.totals.paidMinor)} tone="success" />
                <Stat
                  label="المتبقي"
                  value={money(data.totals.outstandingMinor)}
                  tone={data.totals.outstandingMinor ? 'warning' : 'neutral'}
                />
                <Stat label="رصيد دائن" value={money(data.totals.unallocatedMinor)} />
              </div>
              <div className="flex flex-wrap gap-2">
                {canFinanceOperation(me, 'finance.collect') ? (
                  <Button onClick={() => setDialog('payment')}>
                    <Wallet className="size-4" aria-hidden />
                    تسجيل دفعة
                  </Button>
                ) : null}
                {canFinanceOperation(me, 'finance.issue') ? (
                  <Button variant="outline" onClick={() => setDialog('invoice')}>
                    <FilePlus className="size-4" aria-hidden />
                    فاتورة جديدة
                  </Button>
                ) : null}
              </div>
              <Card>
                <h2 className="mb-3 font-bold">الفواتير</h2>
                {data.invoices.length ? (
                  <ul className="divide-y divide-border text-sm">
                    {data.invoices.map((invoice) => (
                      <li
                        key={invoice.id}
                        className="flex flex-wrap items-center justify-between gap-2 py-3"
                      >
                        <div>
                          <p className="font-medium">
                            {FEE_TYPE_LABELS[invoice.feeType]}{' '}
                            {invoice.description ? `· ${invoice.description}` : ''}
                          </p>
                          <p className="text-xs text-muted">
                            الاستحقاق {formatDate(invoice.dueOn)}
                          </p>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="tabular-nums">
                            {money(invoice.paidMinor)} / {money(invoice.billedMinor)}
                          </span>
                          <Badge
                            tone={
                              invoice.status === 'paid'
                                ? 'success'
                                : invoice.status === 'overdue'
                                  ? 'danger'
                                  : 'warning'
                            }
                          >
                            {STATUS_LABELS[invoice.status]}
                          </Badge>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted">لا توجد فواتير.</p>
                )}
                <p className="mt-3 text-sm text-muted">
                  عرض {data.invoices.length} فاتورة من {data.totals.invoiceCount} · الإجماليات تشمل
                  السجل الكامل
                </p>
                <div className="mt-2 flex gap-2">
                  <Button
                    variant="outline"
                    disabled={!invoicePages.length || statement.isFetching}
                    onClick={() => setInvoicePages((pages) => pages.slice(0, -1))}
                  >
                    فواتير أحدث
                  </Button>
                  <Button
                    variant="outline"
                    disabled={!data.invoiceNextCursor || statement.isFetching}
                    onClick={() =>
                      data.invoiceNextCursor &&
                      setInvoicePages((pages) => [...pages, data.invoiceNextCursor!])
                    }
                  >
                    فواتير أقدم
                  </Button>
                </div>
              </Card>
              <Card>
                <h2 className="mb-3 font-bold">المدفوعات</h2>
                {data.payments.length ? (
                  <ul className="divide-y divide-border text-sm">
                    {data.payments.map((payment) => (
                      <li key={payment.id} className="flex items-center justify-between gap-2 py-3">
                        <span>
                          {formatDate(payment.paidAt)} · {FEE_TYPE_LABELS[payment.incomeType]} ·{' '}
                          {METHOD_LABELS[payment.method]}
                          {payment.reversesPaymentId ? (
                            <Badge tone="danger" className="ms-2">
                              إلغاء
                            </Badge>
                          ) : null}
                        </span>
                        <span
                          className={
                            payment.amountMinor < 0 ? 'text-danger-fg tabular-nums' : 'tabular-nums'
                          }
                        >
                          {money(payment.amountMinor)}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted">لا توجد مدفوعات.</p>
                )}
                <p className="mt-3 text-sm text-muted">
                  عرض {data.payments.length} دفعة من {data.totals.paymentCount} · الإجماليات تشمل
                  السجل الكامل
                </p>
                <div className="mt-2 flex gap-2">
                  <Button
                    variant="outline"
                    disabled={!paymentPages.length || statement.isFetching}
                    onClick={() => setPaymentPages((pages) => pages.slice(0, -1))}
                  >
                    دفعات أحدث
                  </Button>
                  <Button
                    variant="outline"
                    disabled={!data.paymentNextCursor || statement.isFetching}
                    onClick={() =>
                      data.paymentNextCursor &&
                      setPaymentPages((pages) => [...pages, data.paymentNextCursor!])
                    }
                  >
                    دفعات أقدم
                  </Button>
                </div>
              </Card>
            </>
          )}
        </QueryState>
      ) : null}

      {dialog === 'payment' ? (
        <PaymentDialog
          studentId={student.id}
          studentName={student.name}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === 'invoice' ? (
        <InvoiceDialog
          studentId={student.id}
          studentName={student.name}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === 'enrollment' && e ? (
        <EnrollmentDialog student={student} onClose={() => setDialog(null)} />
      ) : null}
    </div>
  )
}

function EnrollmentDialog({ student, onClose }: { student: StudentProfile; onClose: () => void }) {
  const me = useMe()
  const feesWrite = can(me, 'students.enrollment.fees')
  const documentsWrite = me.role !== 'custom_staff' || can(me, 'students.documents.write')
  const receiptsWrite =
    me.role !== 'custom_staff' || (can(me, 'finance.receipts') && can(me, 'finance.collect'))
  const e = student.enrollment!
  const refresh = useRefreshStudent(student.id)
  const [v, setV] = useState({
    feeCycle: e.feeCycle ?? '',
    shift: e.shift ?? '',
    monthly: e.monthlyFeeMinor ? String(e.monthlyFeeMinor / 100) : '',
    annual: e.annualFeeMinor ? String(e.annualFeeMinor / 100) : '',
    deliveryMethod: e.deliveryMethod ?? '',
    birthCertificateReceived: e.birthCertificateReceived ?? false,
    receivedUniform: e.receivedUniform,
    receivedBooks: e.receivedBooks,
  })
  const save = useMutation({
    mutationFn: () =>
      api(`/students/${student.id}/enrollment`, {
        method: 'PUT',
        body: {
          consent: Boolean(e.consentAt),
          ...(feesWrite
            ? {
                feeCycle: v.feeCycle || null,
                monthlyFeeMinor: v.monthly ? toMinor(v.monthly) : 0,
                annualFeeMinor: v.annual ? toMinor(v.annual) : 0,
              }
            : {}),
          shift: v.shift || null,
          deliveryMethod: v.deliveryMethod || null,
          ...(documentsWrite
            ? {
                birthCertificateReceived: v.birthCertificateReceived,
                birthCertificateFileId: e.birthCertificateFileId,
              }
            : {}),
          receivedUniform: v.receivedUniform,
          receivedBooks: v.receivedBooks,
          ...(receiptsWrite ? { paymentReceiptFileId: e.paymentReceiptFileId } : {}),
        },
      }),
    onSuccess: async () => {
      toast.success('تم الحفظ')
      await refresh()
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="تعديل بيانات التسجيل"
      footer={
        <Button loading={save.isPending} onClick={() => save.mutate()}>
          حفظ
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {feesWrite ? (
          <Field label="نوع الرسوم">
            {(props) => (
              <Select
                {...props}
                value={v.feeCycle}
                onChange={(ev) => setV({ ...v, feeCycle: ev.target.value as never })}
              >
                <option value="monthly">شهري</option>
                <option value="annual">سنوي</option>
                <option value="">—</option>
              </Select>
            )}
          </Field>
        ) : null}
        <Field label="الفترة">
          {(props) => (
            <Select
              {...props}
              value={v.shift}
              onChange={(ev) => setV({ ...v, shift: ev.target.value as never })}
            >
              <option value="">—</option>
              <option value="morning">صباحية</option>
              <option value="evening">مسائية</option>
              <option value="both">الفترتان</option>
            </Select>
          )}
        </Field>
        {feesWrite ? (
          <>
            <Field label="الاشتراك الشهري (ج.م)">
              {(props) => (
                <Input
                  {...props}
                  inputMode="decimal"
                  dir="ltr"
                  className="text-start"
                  value={v.monthly}
                  onChange={(ev) => setV({ ...v, monthly: ev.target.value })}
                />
              )}
            </Field>
            <Field label="الاشتراك السنوي (ج.م)">
              {(props) => (
                <Input
                  {...props}
                  inputMode="decimal"
                  dir="ltr"
                  className="text-start"
                  value={v.annual}
                  onChange={(ev) => setV({ ...v, annual: ev.target.value })}
                />
              )}
            </Field>
          </>
        ) : null}
        <Field label="التوصيل">
          {(props) => (
            <Select
              {...props}
              value={v.deliveryMethod}
              onChange={(ev) => setV({ ...v, deliveryMethod: ev.target.value as never })}
            >
              <option value="">—</option>
              <option value="nursery">باص الحضانة</option>
              <option value="guardian">ولي الأمر</option>
            </Select>
          )}
        </Field>
        <div className="sm:col-span-2">
          {documentsWrite ? (
            <Checkbox
              label="تم استلام شهادة الميلاد"
              checked={v.birthCertificateReceived}
              onChange={(ev) => setV({ ...v, birthCertificateReceived: ev.target.checked })}
            />
          ) : null}
          <Checkbox
            label="استلم الزي"
            checked={v.receivedUniform}
            onChange={(ev) => setV({ ...v, receivedUniform: ev.target.checked })}
          />
          <Checkbox
            label="استلم الكتب"
            checked={v.receivedBooks}
            onChange={(ev) => setV({ ...v, receivedBooks: ev.target.checked })}
          />
        </div>
      </div>
    </Dialog>
  )
}
