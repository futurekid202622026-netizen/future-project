'use client'

import { useQuery } from '@tanstack/react-query'
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import { api } from './api'
import { requestNavigation } from './navigation'

export type Branch = { id: string; name: string; status: string; studentCount?: number }

type BranchContext = {
  branches: Branch[]
  /** null = every branch the person can see. */
  branchId: string | null
  setBranchId: (id: string | null) => void
  /** The branch to create new records in (the selected one, or the only one). */
  defaultBranchId: string | null
}

const Context = createContext<BranchContext | null>(null)
const KEY = 'fk.branch'

/** The branch filter shown in the top bar; remembered per browser (a convenience only). */
export function BranchProvider({ children }: { children: ReactNode }) {
  const { data } = useQuery({
    queryKey: ['branches'],
    queryFn: ({ signal }) => api<{ items: Branch[] }>('/branches', { signal }),
  })
  const branches = useMemo(() => (data?.items ?? []).filter((b) => b.status === 'active'), [data])
  // Rendered only after sign-in (inside the area guard), so the browser storage is available here.
  const [branchId, setBranch] = useState<string | null>(() => {
    try {
      return typeof window === 'undefined' ? null : localStorage.getItem(KEY)
    } catch {
      return null // storage unavailable: start with all branches
    }
  })

  // Forget a remembered branch the person no longer has.
  const valid = branchId && branches.some((b) => b.id === branchId) ? branchId : null

  const value = useMemo<BranchContext>(
    () => ({
      branches,
      branchId: valid,
      setBranchId: (id) => {
        requestNavigation(() => {
          setBranch(id)
          try {
            if (id) localStorage.setItem(KEY, id)
            else localStorage.removeItem(KEY)
          } catch {
            // ignore
          }
        })
      },
      defaultBranchId: valid ?? (branches.length === 1 ? branches[0]!.id : null),
    }),
    [branches, valid],
  )
  return <Context.Provider value={value}>{children}</Context.Provider>
}

export function useBranch(): BranchContext {
  const value = useContext(Context)
  if (!value) throw new Error('useBranch outside BranchProvider')
  return value
}
