'use client'

import { PageHeader } from '@fk/ui'
import Link from 'next/link'
import { useParams, useSearchParams } from 'next/navigation'
import { FinanceReceipt } from '@/components/finance-receipt'

export default function ReceiptPage() {
  const { id } = useParams<{ id: string }>()
  const params = useSearchParams()
  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title="إيصال التحصيل"
          actions={
            <Link href="/app/finance?tab=payments" className="text-sm text-primary hover:underline">
              العودة للمدفوعات
            </Link>
          }
        />
      </div>
      <FinanceReceipt paymentId={id} autoPrint={params.get('print') === '1'} />
    </>
  )
}
