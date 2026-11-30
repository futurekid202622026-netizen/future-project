'use client'

import { canLearnerOperation, canScopedLearnerOperation } from '@fk/shared'
import { useQuery } from '@tanstack/react-query'
import { useBranch, type Branch } from '@/lib/branch'
import { useMe, type Me } from '@/lib/session'
import { api } from '@/lib/api'

type ScopedBranch = { id: string; name: string; canCreate: boolean }
type LearnerBranch = Branch & { canCreate?: boolean }

export function learnerActorKey(me: Me) {
  return JSON.stringify([
    me.id,
    me.role,
    me.customRoleId ?? null,
    me.scopeMode ?? null,
    [...me.permissions].sort(),
    [...me.branchIds].sort(),
    [...(me.classIds ?? [])].sort(),
  ])
}

/** Wait for the existing branch context before choosing the read or editor scope. */
export function useLearnerContext() {
  const me = useMe()
  const branch = useBranch()
  const actor = learnerActorKey(me)
  const adminRegistry = canLearnerOperation(me.role, me.permissions, 'read')
  const read =
    adminRegistry || canScopedLearnerOperation(me.role, me.permissions, 'read', me.scopeMode)
  const globalBranches = useQuery<{ items: LearnerBranch[] }>({
    queryKey: ['branches'],
    enabled: false,
  })
  const scopedBranches = useQuery<{ items: LearnerBranch[] }>({
    queryKey: ['learner-scoped-branches', actor],
    queryFn: async ({ signal }) => {
      const result = await api<{ items: ScopedBranch[] }>('/learners/scoped/branches', { signal })
      return { items: result.items.map((item) => ({ ...item, status: 'active' })) }
    },
    enabled: read && !adminRegistry,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
    refetchInterval: 30000,
  })
  const branches = adminRegistry ? branch.branches : (scopedBranches.data?.items ?? [])
  const branchQuery = adminRegistry ? globalBranches : scopedBranches
  // Service assignments can expose branches that do not appear in the nursery top bar.
  const branchId = branches.some((item) => item.id === branch.branchId) ? branch.branchId : null
  const createBranches = adminRegistry
    ? branch.branches
    : (scopedBranches.data?.items ?? []).filter((item) => item.canCreate)
  const defaultBranchId =
    createBranches.find((item) => item.id === branchId)?.id ??
    (createBranches.length === 1 ? createBranches[0]!.id : null)
  return {
    me,
    ...branch,
    branches,
    branchId,
    createBranches,
    defaultBranchId,
    branchQuery,
    actor,
    adminRegistry,
    endpoint: adminRegistry ? '/learners' : '/learners/scoped',
    basicRead: !adminRegistry && (me.role === 'teacher' || me.scopeMode === 'classes'),
    read,
    create: adminRegistry
      ? canLearnerOperation(me.role, me.permissions, 'write')
      : canScopedLearnerOperation(me.role, me.permissions, 'create', me.scopeMode),
    write: adminRegistry
      ? canLearnerOperation(me.role, me.permissions, 'write')
      : canScopedLearnerOperation(me.role, me.permissions, 'write', me.scopeMode),
    branchReady: branchQuery.isSuccess && !branchQuery.isPaused,
  }
}
