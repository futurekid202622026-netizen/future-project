'use client'
import { useParams } from 'next/navigation'
import { FinanceLedgerAccountPage } from '@/components/finance-ledger-accounts'
export default function Page() {
  const { id } = useParams<{ id: string }>()
  return <FinanceLedgerAccountPage id={id} />
}
