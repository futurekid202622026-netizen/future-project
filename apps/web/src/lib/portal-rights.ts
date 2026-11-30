import type { GuardianNurseryRights } from '@fk/shared'
import type { Me } from './session'

export type PortalChild = {
  id: string
  name: string
  branchName: string | null
  className: string | null
  dob?: string
  gender?: 'boy' | 'girl' | null
  enrollmentDate?: string
  photoFileId?: string | null
  pickups?: { name: string; relation: string }[]
  canPickup: boolean
  capabilities: GuardianNurseryRights
}

export function portalActorKey(me: Me) {
  return `${me.id}:${me.role}:${[...me.permissions].sort().join(',')}`
}

export const PORTAL_CHILD_FEATURES = {
  attendance: ['portal-attendance'],
  education: ['portal-evaluations', 'portal-behavior', 'portal-curriculum', 'portal-lesson'],
} as const
