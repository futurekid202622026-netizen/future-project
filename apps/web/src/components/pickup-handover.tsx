'use client'
import { canOperation, type PickupReview, pickupHandoverSchema } from '@fk/shared'
import { Alert, Button, Dialog, Field, Input, Select } from '@fk/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, type RefObject } from 'react'
import { toast } from 'sonner'
import { api, ApiError } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { useMe } from '@/lib/session'
import { PickupReceiptPanel } from './pickup-delegations'
import { QueryState } from './query-state'
type Command = ReturnType<typeof pickupHandoverSchema.parse>
export function PickupHandoverAction({
  studentId,
  studentName,
  disabled = false,
  guardianId,
}: {
  studentId: string
  studentName: string
  disabled?: boolean
  guardianId?: string
}) {
  const me = useMe(),
    allowed = canOperation(me.role, me.permissions, 'attendance.pickup'),
    [open, setOpen] = useState(false)
  if (!allowed) return null
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        disabled={disabled}
        onClick={() => setOpen(true)}
        aria-label={`تسليم ${studentName}`}
      >
        تسليم الطفل
      </Button>
      <PickupHandoverDialog
        open={open && !disabled && allowed}
        onClose={() => setOpen(false)}
        studentId={studentId}
        studentName={studentName}
        guardianId={guardianId}
      />
    </>
  )
}

export function PickupHandoverDialog({
  open,
  onClose,
  studentId,
  studentName,
  guardianId,
  placement = 'center',
  completed = false,
  returnFocusRef,
}: {
  open: boolean
  onClose: () => void
  studentId: string
  studentName: string
  guardianId?: string
  placement?: 'center' | 'side'
  completed?: boolean
  returnFocusRef?: RefObject<HTMLElement | null>
}) {
  const me = useMe()
  const [locked, setLocked] = useState(false)
  const allowed = canOperation(me.role, me.permissions, 'attendance.pickup')
  return (
    <Dialog
      open={open && allowed}
      onOpenChange={(value) => {
        if (!value && !locked) onClose()
      }}
      placement={placement}
      returnFocusRef={returnFocusRef}
      title={completed ? `سجل تسليم ${studentName}` : `تسليم ${studentName}`}
    >
      <PickupHandoverForm
        key={`${studentId}:${open}`}
        studentId={studentId}
        guardianId={guardianId}
        onLock={setLocked}
      />
    </Dialog>
  )
}
function PickupHandoverForm({
  studentId,
  guardianId,
  onLock,
}: {
  studentId: string
  guardianId?: string
  onLock: (value: boolean) => void
}) {
  const me = useMe(),
    client = useQueryClient(),
    base = `/pickup/children/${studentId}`,
    [recipient, setRecipient] = useState(guardianId ? `guardian:${guardianId}` : ''),
    [verified, setVerified] = useState(false),
    [correct, setCorrect] = useState(false),
    [reason, setReason] = useState(''),
    [frozen, setFrozen] = useState<{ body: Command; correction: boolean } | null>(null)
  useEffect(() => {
    onLock(!!frozen)
    return () => onLock(false)
  }, [frozen, onLock])
  const query = useQuery({
    queryKey: ['pickup-review', me.id, studentId],
    queryFn: ({ signal }) => api<PickupReview>(`${base}/review`, { signal }),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchInterval: frozen ? false : 5000,
  })
  const save = useMutation({
    mutationFn: (command: { body: Command; correction: boolean }) =>
      api(`${base}/${command.correction ? 'correct-handover' : 'handover'}`, {
        method: 'POST',
        body: command.body,
      }),
    gcTime: 0,
    onSuccess: async () => {
      setFrozen(null)
      setVerified(false)
      setCorrect(false)
      setReason('')
      await Promise.all([
        client.invalidateQueries({ queryKey: ['pickup-review'] }),
        client.invalidateQueries({ queryKey: ['pickup-receipt'] }),
        client.invalidateQueries({ queryKey: ['roster'] }),
        client.invalidateQueries({ queryKey: ['notification-inbox'] }),
      ])
      toast.success('تم حفظ تسليم الطفل')
    },
    onError: async (e) => {
      if (e instanceof ApiError && e.status < 500) {
        setFrozen(null)
        setVerified(false)
        await query.refetch()
      }
      toast.error(errorMessage(e))
    },
  })
  return (
    <QueryState query={query}>
      {(data) => (
        <div className="space-y-4">
          <Alert>طابق الاسم مع هوية المستلم الأصلية قبل التسليم. الكارت وحده لا يكفي.</Alert>
          <p className="font-bold">{data.studentName}</p>
          {data.handoverId ? (
            <>
              <PickupReceiptPanel base={base} />
              {me.role === 'super_admin' ? (
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={correct}
                    disabled={!!frozen}
                    onChange={(e) => {
                      setCorrect(e.target.checked)
                      setVerified(false)
                    }}
                  />
                  تصحيح بيانات المستلم مع حفظ التسليم السابق
                </label>
              ) : null}
            </>
          ) : null}
          {data.checkOut && !data.handoverId ? (
            <Alert tone="danger">
              يوجد انصراف مسجل مسبقًا بدون إيصال تسليم. راجع الإدارة؛ لا يمكن تسجيل تسليم جديد فوقه.
            </Alert>
          ) : null}
          {(!data.handoverId || correct) && (!data.checkOut || !!data.handoverId) ? (
            <form
              className="grid gap-3"
              onSubmit={(e) => {
                e.preventDefault()
                const person = data.recipients.find((p) => `${p.kind}:${p.id}` === recipient)
                if (!person || !verified || !reason.trim()) return
                const command = frozen ?? {
                  body: pickupHandoverSchema.parse({
                    commandId: crypto.randomUUID(),
                    recipientKind: person.kind,
                    recipientId: person.id,
                    expectedFingerprint: data.fingerprint,
                    identityVerified: true,
                    reason,
                  }),
                  correction: correct,
                }
                setFrozen(command)
                save.mutate(command)
              }}
            >
              <Field label="المستلم المصرح له" required>
                {(field) => (
                  <Select
                    {...field}
                    value={recipient}
                    disabled={!!frozen}
                    onChange={(e) => {
                      setRecipient(e.target.value)
                      setVerified(false)
                    }}
                  >
                    <option value="">اختر المستلم</option>
                    {data.recipients.map((p) => (
                      <option key={`${p.kind}:${p.id}`} value={`${p.kind}:${p.id}`}>
                        {p.name} · {p.relation} ·{' '}
                        {p.kind === 'guardian'
                          ? 'ولي أمر'
                          : p.kind === 'delegation'
                            ? 'تفويض معتمد'
                            : 'مصرح له'}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              {!data.recipients.length ? (
                <Alert tone="danger">
                  لا يوجد مستلم مصرح له حاليًا. اطلب من الإدارة مراجعة حقوق الاستلام.
                </Alert>
              ) : null}
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={verified}
                  disabled={!!frozen}
                  onChange={(e) => setVerified(e.target.checked)}
                />
                طابقت المستلم مع هويته الأصلية وتحققت من الاسم
              </label>
              <Field label={correct ? 'سبب تصحيح المستلم' : 'ملاحظة التسليم'} required>
                {(field) => (
                  <Input
                    {...field}
                    value={reason}
                    disabled={!!frozen}
                    onChange={(e) => setReason(e.target.value)}
                    maxLength={1000}
                    required
                  />
                )}
              </Field>
              {frozen && save.isError ? (
                <Alert>
                  نتيجة الحفظ غير مؤكدة. أعد المحاولة بنفس عملية التسليم؛ لن يتكرر السجل.
                </Alert>
              ) : null}
              <Button
                type="submit"
                loading={save.isPending}
                disabled={
                  !verified ||
                  !reason.trim() ||
                  !data.recipients.some((p) => `${p.kind}:${p.id}` === recipient) ||
                  !data.checkIn ||
                  !['present', 'late'].includes(data.status ?? '') ||
                  query.isError ||
                  (!frozen && query.isFetching)
                }
              >
                {frozen
                  ? 'إعادة تأكيد نفس العملية'
                  : correct
                    ? 'حفظ تصحيح المستلم'
                    : 'تأكيد التسليم وتسجيل الانصراف'}
              </Button>
            </form>
          ) : null}
        </div>
      )}
    </QueryState>
  )
}
