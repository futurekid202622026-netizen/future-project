'use client'

import type { EducationStage } from '@fk/shared'
import { useQuery } from '@tanstack/react-query'
import { api } from './api'
import { can, useMe } from './session'

export type StageRow = EducationStage

/** The catalogue is organization-wide; cached reads remain tied to the current actor. */
export function useEducationStages(fresh = false) {
  const me = useMe()
  return useQuery({
    queryKey: [
      'education-stages',
      {
        actorId: me.id,
        role: me.role,
        customRoleId: me.customRoleId,
        scopeMode: me.scopeMode,
        permissions: me.permissions,
        branchIds: me.branchIds,
        classIds: me.classIds,
      },
    ],
    queryFn: ({ signal }) => api<{ items: StageRow[] }>('/education-stages', { signal }),
    enabled: can(me, 'classes'),
    refetchOnReconnect: 'always',
    ...(fresh ? { staleTime: 0, refetchOnMount: 'always' as const } : {}),
  })
}

/** A defined stage age range governs the class; unconfigured stages retain class ages. */
export function classAgeRange(row: {
  ageMin: number
  ageMax: number
  stageAgeMin?: number | null
  stageAgeMax?: number | null
}) {
  return row.stageAgeMin != null && row.stageAgeMax != null
    ? { min: row.stageAgeMin, max: row.stageAgeMax, fromStage: true }
    : { min: row.ageMin, max: row.ageMax, fromStage: false }
}
