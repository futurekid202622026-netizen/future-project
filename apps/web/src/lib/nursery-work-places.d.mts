import type { StaffNurseryAssignmentEntry, StaffNurseryAssignmentsDetail } from '@fk/shared'

export class WorkPlaceDraftError extends Error {
  constructor(message: string)
}

export type WorkPlaceChange =
  | { type: 'add'; entry: StaffNurseryAssignmentEntry }
  | { type: 'edit'; original: StaffNurseryAssignmentEntry; entry: StaffNurseryAssignmentEntry }
  | { type: 'remove'; original: StaffNurseryAssignmentEntry }

export function workPlaceStatus(
  entry: Pick<StaffNurseryAssignmentEntry, 'validFrom' | 'validUntil'>,
  today: string,
): 'current' | 'upcoming' | 'ended'
export function sameWorkPlaceRole(
  before: Pick<StaffNurseryAssignmentsDetail, 'userId' | 'role' | 'customRoleId' | 'scopeMode'>,
  after: Pick<StaffNurseryAssignmentsDetail, 'userId' | 'role' | 'customRoleId' | 'scopeMode'>,
): boolean
export function applyWorkPlaceChange(
  latestEntries: StaffNurseryAssignmentEntry[],
  intent: WorkPlaceChange,
): StaffNurseryAssignmentEntry[]
