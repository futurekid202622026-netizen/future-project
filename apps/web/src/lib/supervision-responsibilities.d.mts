import type { SupervisionEntry } from '@fk/shared'

export type ResponsibilityStatus = 'current' | 'upcoming' | 'ended'
export type ResponsibilityChange =
  | { type: 'add'; entry: SupervisionEntry }
  | { type: 'edit'; original: SupervisionEntry; entry: SupervisionEntry }
  | { type: 'remove'; original: SupervisionEntry }

export function responsibilityStatus(
  entry: Pick<SupervisionEntry, 'validFrom' | 'validUntil'>,
  today: string,
): ResponsibilityStatus
export function applyResponsibilityChange(
  latestEntries: SupervisionEntry[],
  intent: ResponsibilityChange,
): SupervisionEntry[]
