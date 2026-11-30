'use client'

import { canFinanceOperation } from '@fk/shared'
import { Alert, Button, Dialog, Field, Input, Select, Stat, Textarea } from '@fk/ui'
import {
  onlineManager,
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query'
import { useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import { canShowStaleQueryData, QueryState } from '@/components/query-state'
import { api, ApiError } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { FEE_TYPE_LABELS, formatDate, money, toMinor } from '@/lib/format'
import { useCommandKey } from '@/lib/hooks'
import { useMe } from '@/lib/session'
import { serviceActorKey } from '@/lib/service-scopes'

export type FinanceInvoice = {
  id: string
  studentId: string | null
  studentName: string
  serviceAccountId?: string | null
  learnerId?: string | null
  serviceName?: string | null
  currency?: string
  feeType: string
  description: string
  dueOn: string
  billedMinor: number
  paidMinor: number
  outstandingMinor: number
  status: 'open' | 'overdue' | 'paid'
}

const subscribeOnline = (changed: () => void) => onlineManager.subscribe(changed)
const readOnline = () => onlineManager.isOnline()

export function InvoiceCollectionDialog({
  invoiceId,
  onClose,
  onRecorded,
}: {
  invoiceId: string
  onClose: () => void
  onRecorded: (paymentId: string) => void
}) {
  const me = useMe()
  const [closeBlocked, setCloseBlocked] = useState(false)
  const [verificationBlocked, setVerificationBlocked] = useState(false)
  const [footer, setFooter] = useState<HTMLDivElement | null>(null)
  const query = useQuery({
    queryKey: ['finance-invoice', invoiceId, serviceActorKey(me)],
    queryFn: ({ signal }) => api<FinanceInvoice>(`/finance/invoices/${invoiceId}`, { signal }),
    staleTime: 0,
    refetchOnReconnect: 'always',
    refetchOnWindowFocus: true,
    refetchInterval: 30_000,
  })
  const unavailable =
    verificationBlocked ||
    !canFinanceOperation(me, 'finance.collect') ||
    (query.error instanceof ApiError && [401, 403, 404].includes(query.error.status))
  const hasForm = !unavailable && (query.isSuccess || canShowStaleQueryData(query))
  return (
    <Dialog
      open
      title="تحصيل الفاتورة"
      description="تُخصص هذه الدفعة للفاتورة المختارة فقط."
      footer={hasForm ? <div ref={setFooter} className="w-full" /> : undefined}
      onOpenChange={(open) => {
        if (!open) {
          if (closeBlocked && !unavailable)
            toast.error('انتظر تأكيد نتيجة التحصيل أو أعد المحاولة بنفس الطلب.')
          else onClose()
        }
      }}
    >
      {closeBlocked && unavailable ? (
        <Alert tone="warning">
          تعذر التحقق من نتيجة الدفعة بالوصول الحالي. راجع سجل المدفوعات مع المسؤول قبل تسجيل دفعة
          أخرى. يمكنك إغلاق النافذة.
        </Alert>
      ) : null}
      {!canFinanceOperation(me, 'finance.collect') || verificationBlocked ? (
        <Alert tone="danger">التحصيل غير متاح بهذا الطلب.</Alert>
      ) : (
        <QueryState query={query} keepDataOnError>
          {(invoice) => (
            <CollectionForm
              key={invoiceId}
              invoice={invoice}
              query={query}
              footer={footer}
              onRecorded={onRecorded}
              setCloseBlocked={setCloseBlocked}
              setVerificationBlocked={setVerificationBlocked}
            />
          )}
        </QueryState>
      )}
    </Dialog>
  )
}

function CollectionForm({
  invoice,
  query,
  footer,
  onRecorded,
  setCloseBlocked,
  setVerificationBlocked,
}: {
  invoice: FinanceInvoice
  query: UseQueryResult<FinanceInvoice>
  footer: HTMLDivElement | null
  onRecorded: (paymentId: string) => void
  setCloseBlocked: (blocked: boolean) => void
  setVerificationBlocked: (blocked: boolean) => void
}) {
  const me = useMe()
  const client = useQueryClient()
  const online = useSyncExternalStore(subscribeOnline, readOnline, () => true)
  const commandKey = useCommandKey()
  const sending = useRef(false)
  type Command = {
    body: {
      amountMinor: number
      expectedOutstandingMinor: number
      method: string
      reference: string
      note: string
    }
    key: string
  }
  const pendingCommand = useRef<Command | null>(null)
  const [uncertain, setUncertain] = useState(false)
  const [baseline, setBaseline] = useState(invoice.outstandingMinor)
  const [conflict, setConflict] = useState(false)
  const [values, setValues] = useState({
    amount: String(invoice.outstandingMinor / 100),
    method: 'cash',
    reference: '',
    note: '',
  })
  const amountValid = /^\d+(\.\d{1,2})?$/.test(values.amount.trim()) && Number(values.amount) > 0
  const amount = amountValid ? toMinor(values.amount) : 0
  const amountError = !amountValid
    ? 'أدخل مبلغًا أكبر من صفر، بحد أقصى منزلتين عشريتين.'
    : amount > baseline
      ? 'المبلغ أكبر من المتبقي على الفاتورة.'
      : undefined
  const referenceError =
    values.method !== 'cash' && !values.reference.trim() ? 'أدخل مرجع عملية الدفع.' : undefined
  const stale = conflict || invoice.outstandingMinor !== baseline
  const blocked =
    !online || query.isFetching || query.isError || query.isPaused || stale || baseline <= 0
  const save = useMutation({
    networkMode: 'always',
    mutationFn: async (command: Command) => {
      if (!online || !canFinanceOperation(me, 'finance.collect'))
        throw new ApiError(403, 'FORBIDDEN', 'تحقق من الاتصال والصلاحية قبل التحصيل.')
      const payment = await api<{ id: string }>(`/finance/invoices/${invoice.id}/collect`, {
        method: 'POST',
        body: command.body,
        idempotencyKey: command.key,
      })
      if (
        !payment ||
        typeof payment.id !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payment.id)
      )
        throw new Error('تعذر التحقق من مرجع الدفعة. أعد تأكيد نفس الطلب.')
      return payment
    },
    onSuccess: async (payment) => {
      pendingCommand.current = null
      setUncertain(false)
      setCloseBlocked(false)
      toast.success('تم التحصيل على الفاتورة المختارة')
      void Promise.all(
        [
          'invoices',
          'payments',
          'statement',
          'finance-invoice',
          'finance-summary',
          'dashboard',
          'report-finance',
          'finance-ledger-account',
          'service-request-detail',
        ].map((key) => client.invalidateQueries({ queryKey: [key] })),
      )
      onRecorded(payment.id)
    },
    onError: (error) => {
      // Transport, abort and JSON parsing failures can happen after the payment commits.
      const refused = error instanceof ApiError && error.status >= 400 && error.status < 500
      // A retry refusal does not resolve whether the earlier lost response committed.
      const unknown = uncertain || !refused
      if (uncertain && refused) setVerificationBlocked(true)
      setUncertain(unknown)
      setCloseBlocked(unknown)
      if (!unknown) pendingCommand.current = null
      if (error instanceof ApiError && error.status === 409) {
        setConflict(true)
        void query.refetch()
      }
      toast.error(errorMessage(error))
    },
    onSettled: () => {
      sending.current = false
    },
  })
  const older = useQuery({
    queryKey: [
      'finance-open-invoices',
      serviceActorKey(me),
      invoice.serviceAccountId,
      invoice.studentId,
    ],
    queryFn: async ({ signal }) => {
      if (invoice.serviceAccountId) {
        let invoiceCursor: string | null = null
        do {
          const account: {
            invoices: Pick<FinanceInvoice, 'id' | 'dueOn' | 'outstandingMinor'>[]
            nextInvoiceCursor: string | null
          } = await api(`/finance/ledger-accounts/${invoice.serviceAccountId}`, {
            query: { limit: 100, invoiceCursor },
            signal,
          })
          const match = account.invoices.find(
            (row) => row.id !== invoice.id && row.outstandingMinor > 0 && row.dueOn < invoice.dueOn,
          )
          if (match) return { items: [match] }
          invoiceCursor = account.nextInvoiceCursor
        } while (invoiceCursor)
        return { items: [] }
      }
      if (!invoice.studentId) return { items: [] }
      return api<{ items: FinanceInvoice[] }>('/finance/invoices', {
        query: { studentId: invoice.studentId, limit: 100 },
        signal,
      })
    },
    enabled: Boolean(invoice.serviceAccountId || invoice.studentId),
    gcTime: 0,
  })
  const hasOlder = older.data?.items.some(
    (row) => row.id !== invoice.id && row.outstandingMinor > 0 && row.dueOn < invoice.dueOn,
  )
  const fieldsLocked = save.isPending || uncertain
  const currency = invoice.currency && invoice.currency !== 'EGP' ? invoice.currency : 'ج.م'
  const confirm = () => {
    if (sending.current || save.isPending || !online) return
    if (!pendingCommand.current) {
      if (blocked || amountError || referenceError) return
      const body = {
        amountMinor: amount,
        expectedOutstandingMinor: baseline,
        method: values.method,
        reference: values.reference.trim(),
        note: values.note.trim(),
      }
      pendingCommand.current = { body, key: commandKey({ invoiceId: invoice.id, ...body }) }
    }
    sending.current = true
    setCloseBlocked(true)
    save.mutate(pendingCommand.current)
  }
  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className="font-bold">{invoice.studentName}</p>
        <p className="text-sm text-muted">
          {invoice.serviceName || FEE_TYPE_LABELS[invoice.feeType]} · {formatDate(invoice.dueOn)} ·{' '}
          {invoice.description}
        </p>
        <p className="text-xs text-muted">
          مرجع الفاتورة:{' '}
          <bdi dir="ltr" className="break-all">
            {invoice.id}
          </bdi>
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Stat label="المتبقي الحالي" value={money(invoice.outstandingMinor, currency)} />
        <Stat
          label="بعد هذه الدفعة"
          value={amountValid && amount <= baseline ? money(baseline - amount, currency) : '—'}
        />
      </div>
      {hasOlder ? (
        <Alert tone="warning">
          توجد فواتير أقدم غير مسددة. هذه الدفعة مخصصة للفاتورة المختارة؛ راجع كشف الحساب لتحصيل
          الفواتير الأخرى.
        </Alert>
      ) : null}
      {uncertain ? (
        <Alert tone="warning">
          تعذر تأكيد نتيجة التحصيل. أعد المحاولة بنفس الطلب للتحقق من النتيجة؛ لن يُسجّل قبض مكرر.
        </Alert>
      ) : stale ? (
        <Alert tone="warning">
          تغير رصيد الفاتورة. المبلغ الذي كتبته محفوظ؛ راجع المتبقي الحالي قبل التحصيل.
          <Button
            variant="outline"
            size="sm"
            className="mt-2"
            disabled={query.isFetching || query.isError || !online || save.isPending}
            onClick={() => {
              setBaseline(invoice.outstandingMinor)
              setConflict(false)
            }}
          >
            اعتماد الرصيد الحالي
          </Button>
        </Alert>
      ) : null}
      {!online ? (
        <Alert tone="warning">
          الاتصال غير متاح. لن تُسجّل دفعة حتى يعود الاتصال وتنجح قراءة الرصيد.
        </Alert>
      ) : null}
      {baseline <= 0 ? <Alert tone="success">لا يوجد متبقي على الفاتورة.</Alert> : null}
      <Field label={`المبلغ المستلم (${currency})`} required error={amountError}>
        {(props) => (
          <Input
            {...props}
            inputMode="decimal"
            dir="ltr"
            value={values.amount}
            disabled={fieldsLocked}
            onChange={(event) => setValues({ ...values, amount: event.target.value })}
            autoFocus
          />
        )}
      </Field>
      <Field label="طريقة الدفع">
        {(props) => (
          <Select
            {...props}
            value={values.method}
            disabled={fieldsLocked}
            onChange={(event) => setValues({ ...values, method: event.target.value })}
          >
            <option value="cash">نقدي</option>
            <option value="transfer">تحويل</option>
            <option value="card">بطاقة</option>
            <option value="other">أخرى</option>
          </Select>
        )}
      </Field>
      <Field label="مرجع الدفع" required={values.method !== 'cash'} error={referenceError}>
        {(props) => (
          <Input
            {...props}
            value={values.reference}
            maxLength={200}
            disabled={fieldsLocked}
            onChange={(event) => setValues({ ...values, reference: event.target.value })}
          />
        )}
      </Field>
      <Field label="ملاحظة">
        {(props) => (
          <Textarea
            {...props}
            value={values.note}
            maxLength={500}
            disabled={fieldsLocked}
            onChange={(event) => setValues({ ...values, note: event.target.value })}
          />
        )}
      </Field>
      {footer
        ? createPortal(
            <Button
              className="w-full"
              loading={save.isPending}
              disabled={
                !online || (!uncertain && (blocked || Boolean(amountError || referenceError)))
              }
              onClick={confirm}
            >
              {uncertain ? 'إعادة تأكيد التحصيل' : 'تأكيد التحصيل'}
            </Button>,
            footer,
          )
        : null}
    </div>
  )
}
