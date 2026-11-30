import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { useAuth } from '@/auth/AuthContext'
import { listBranches } from '@/lib/api'
import type { Branch } from '@/types/nursery'

const STORAGE_KEY = 'fk_selected_branch_id'

type BranchContextValue = {
  branches: Branch[]
  loading: boolean
  /** null = all branches (super admin only) */
  selectedBranchId: string | null
  selectedBranch: Branch | null
  setSelectedBranchId: (id: string | null) => void
  refreshBranches: () => Promise<void>
}

const BranchContext = createContext<BranchContextValue | null>(null)

export function BranchProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const [branches, setBranches] = useState<Branch[]>([])
  const [loading, setLoading] = useState(false)
  const [selectedBranchId, setSelectedBranchIdState] = useState<string | null>(
    () => localStorage.getItem(STORAGE_KEY),
  )

  const refreshBranches = useCallback(async () => {
    if (!user) {
      setBranches([])
      return
    }
    if (user.role !== 'super_admin' && user.role !== 'branch_manager') {
      setBranches([])
      return
    }

    setLoading(true)
    try {
      const data = await listBranches()
      setBranches(data.filter((b) => b.status === 'active' || user.role === 'super_admin'))
    } catch {
      setBranches([])
    } finally {
      setLoading(false)
    }
  }, [user])

  useEffect(() => {
    void refreshBranches()
  }, [refreshBranches])

  useEffect(() => {
    if (!user) {
      setSelectedBranchIdState(null)
      localStorage.removeItem(STORAGE_KEY)
      return
    }
    if (user.role === 'branch_manager' && user.branchId) {
      setSelectedBranchIdState(user.branchId)
      localStorage.setItem(STORAGE_KEY, user.branchId)
    }
  }, [user])

  const setSelectedBranchId = useCallback(
    (id: string | null) => {
      if (user?.role !== 'super_admin') return
      setSelectedBranchIdState(id)
      if (id) localStorage.setItem(STORAGE_KEY, id)
      else localStorage.removeItem(STORAGE_KEY)
    },
    [user],
  )

  const selectedBranch = useMemo(
    () => branches.find((b) => b.id === selectedBranchId) ?? null,
    [branches, selectedBranchId],
  )

  const value = useMemo(
    () => ({
      branches,
      loading,
      selectedBranchId:
        user?.role === 'branch_manager' ? user.branchId : selectedBranchId,
      selectedBranch,
      setSelectedBranchId,
      refreshBranches,
    }),
    [
      branches,
      loading,
      selectedBranchId,
      selectedBranch,
      setSelectedBranchId,
      refreshBranches,
      user,
    ],
  )

  return (
    <BranchContext.Provider value={value}>{children}</BranchContext.Provider>
  )
}

export function useBranchScope(): BranchContextValue {
  const ctx = useContext(BranchContext)
  if (!ctx) throw new Error('useBranchScope must be used within BranchProvider')
  return ctx
}
