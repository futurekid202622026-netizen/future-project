'use client'
import type { GuardianCardIssue, GuardianCardStatus } from '@fk/shared'
import { Alert, Button, Card, ConfirmDialog } from '@fk/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import QRCode from 'qrcode'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { useMe } from '@/lib/session'
import { QueryState } from './query-state'
export function GuardianCardPanel({ base, guardianId }: { base: string; guardianId: string }) {
  const me = useMe(),
    client = useQueryClient(),
    [issued, setIssued] = useState<(GuardianCardIssue & { qr: string }) | null>(null),
    [confirm, setConfirm] = useState(false),
    card = useRef<HTMLDivElement>(null)
  const status = useQuery({
    queryKey: ['guardian-pickup-card', me.id, base, guardianId],
    queryFn: ({ signal }) =>
      api<GuardianCardStatus>(`${base}/card`, { query: { guardianId }, signal }),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 5000,
  })
  const issue = useMutation({
    mutationFn: () =>
      api<GuardianCardIssue>(`${base}/card`, { method: 'POST', body: { guardianId } }),
    gcTime: 0,
    onSuccess: async (result) => {
      const qr = await QRCode.toDataURL(result.payload, {
        errorCorrectionLevel: 'M',
        margin: 4,
        width: 560,
        color: { dark: '#000000ff', light: '#ffffffff' },
      })
      setIssued({ ...result, qr })
      await client.invalidateQueries({ queryKey: ['guardian-pickup-card'] })
      toast.success('تم إصدار كارت ولي الأمر وإلغاء أي كارت سابق')
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const revoke = useMutation({
    mutationFn: () =>
      api(`${base}/card/revoke`, {
        method: 'POST',
        body: { guardianId, reason: 'إلغاء كارت ولي الأمر من شاشة الإدارة' },
      }),
    onSuccess: async () => {
      setConfirm(false)
      setIssued(null)
      await client.invalidateQueries({ queryKey: ['guardian-pickup-card'] })
      toast.success('تم إلغاء الكارت')
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <Card className="space-y-4">
      <h2 className="font-bold">كارت ولي الأمر</h2>
      <QueryState query={status}>
        {(item) => (
          <>
            <p>
              {item.guardianName} · {item.active ? 'يوجد كارت سارٍ' : 'لا يوجد كارت سارٍ'}
            </p>
            <p className="text-sm text-muted">
              إصدار كارت بديل يلغي الكارت السابق. الكارت يستدعي التفويض الحالي؛ الموظف يطابق المستلم
              مع هويته عند التسليم.
            </p>
            <div className="flex flex-wrap gap-2 print:hidden">
              <Button
                loading={issue.isPending}
                disabled={revoke.isPending}
                onClick={() => issue.mutate()}
              >
                {item.active ? 'إصدار كارت بديل' : 'إصدار كارت ولي الأمر'}
              </Button>
              {item.active ? (
                <Button
                  variant="outline"
                  disabled={issue.isPending || revoke.isPending}
                  onClick={() => setConfirm(true)}
                >
                  إلغاء الكارت
                </Button>
              ) : null}
            </div>
            {issued && item.active && item.id === issued.id ? (
              <>
                <div
                  ref={card}
                  data-guardian-id
                  className="guardian-id mx-auto grid overflow-hidden rounded-xl border border-border bg-white text-[#10234b]"
                >
                  <div className="flex items-center justify-between bg-[#10234b] px-3 py-1 text-white">
                    <strong className="truncate">{issued.organizationName}</strong>
                    <span className="text-xs">ولي أمر</span>
                  </div>
                  <div className="grid min-h-0 grid-cols-[1fr_39%] items-center gap-1 px-3">
                    <div className="min-w-0">
                      <h3 className="break-words text-lg font-bold">{issued.guardianName}</h3>
                      <p className="mt-2 text-xs">كارت استلام الأطفال</p>
                      <p className="mt-1 text-[10px]">
                        الهوية والتفويض الساري مطلوبان عند الاستلام.
                      </p>
                    </div>
                    {/* The ephemeral QR data URL must print at its original resolution. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={issued.qr} alt="QR كارت ولي الأمر" className="w-full" />
                  </div>
                  <p className="px-3 pb-1 text-[9px]">رقم الكارت: {issued.id?.slice(-8)}</p>
                </div>
                <Button
                  variant="outline"
                  className="print:hidden"
                  disabled={status.isFetching}
                  onClick={() =>
                    void (async () => {
                      try {
                        const fresh = await status.refetch()
                        if (!fresh.data?.active || fresh.data.id !== issued.id || fresh.isError) {
                          setIssued(null)
                          throw new Error('الكارت لم يعد ساريًا')
                        }
                        await document.fonts.ready
                        await Promise.all(
                          Array.from(card.current?.querySelectorAll('img') ?? []).map((image) =>
                            image.decode(),
                          ),
                        )
                        window.print()
                      } catch (e) {
                        toast.error(errorMessage(e))
                      }
                    })()
                  }
                >
                  طباعة كارت ID
                </Button>
                <Alert>
                  اطبع بالحجم الفعلي100%، وألغِ رؤوس وتذييلات المتصفح. احفظ النسخة المطبوعة؛ إعادة
                  الإصدار تلغيها.
                </Alert>
              </>
            ) : item.active ? (
              <p className="text-sm text-muted">
                رمز الكارت لا يُعرض مرة أخرى بعد مغادرة شاشة إصداره. عند فقده أصدر بديلًا.
              </p>
            ) : null}
          </>
        )}
      </QueryState>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="إلغاء كارت ولي الأمر؟"
        description="لن يعمل QR الحالي بعد الإلغاء. حقوق استلام الطفل المسجلة لا تتغير."
        confirmLabel="تأكيد إلغاء الكارت"
        loading={revoke.isPending}
        onConfirm={() => revoke.mutate()}
      />
      <style jsx global>{`
        .guardian-id {
          width: min(100%, 85.6mm);
          aspect-ratio: 85.6/53.98;
          grid-template-rows: 20% 1fr auto;
        }
        @media print {
          html:has([data-guardian-id]),
          body:has([data-guardian-id]) {
            background: white !important;
            height: auto !important;
            min-height: 0 !important;
          }
          body:has([data-guardian-id])
            *:not(:has([data-guardian-id])):not([data-guardian-id]):not([data-guardian-id] *) {
            display: none !important;
          }
          body:has([data-guardian-id]) *:has([data-guardian-id]) {
            display: block !important;
            position: static !important;
            width: auto !important;
            max-width: none !important;
            min-height: 0 !important;
            height: auto !important;
            margin: 0 !important;
            padding: 0 !important;
            border: 0 !important;
            background: white !important;
            overflow: visible !important;
          }
          [data-guardian-id] {
            width: 85.6mm;
            height: 53.98mm;
            box-shadow: none;
            break-inside: avoid;
          }
        }
      `}</style>
    </Card>
  )
}
