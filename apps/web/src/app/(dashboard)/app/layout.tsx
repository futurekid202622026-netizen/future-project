'use client'

import type { ReactNode } from 'react'
import { AppShell } from '@/components/app-shell'
import { AreaGuard } from '@/components/guard'
import { BranchProvider } from '@/lib/branch'

export default function StaffLayout({ children }: { children: ReactNode }) {
  return (
    <AreaGuard area="staff">
      <BranchProvider>
        <AppShell>{children}</AppShell>
      </BranchProvider>
    </AreaGuard>
  )
}
