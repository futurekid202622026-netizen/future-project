const keyOf = (entry) =>
  JSON.stringify([entry.branchId, entry.classId, entry.validFrom, entry.validUntil])

/** Only deliberate, user-facing draft validation messages may be displayed verbatim. */
export class WorkPlaceDraftError extends Error {
  constructor(message) {
    super(message)
    this.name = 'WorkPlaceDraftError'
  }
}

export function workPlaceStatus(entry, today) {
  if (entry.validFrom > today) return 'upcoming'
  if (entry.validUntil !== null && entry.validUntil < today) return 'ended'
  return 'current'
}

export function sameWorkPlaceRole(before, after) {
  return (
    before.userId === after.userId &&
    before.role === after.role &&
    before.customRoleId === after.customRoleId &&
    before.scopeMode === after.scopeMode
  )
}

/** The complete explicit schedule is retained, including places hidden by filters. */
export function applyWorkPlaceChange(latestEntries, intent) {
  let result
  if (intent.type === 'add') result = [...latestEntries, intent.entry]
  else if (intent.type === 'edit' || intent.type === 'remove') {
    const original = keyOf(intent.original)
    const indices = latestEntries.flatMap((entry, index) =>
      keyOf(entry) === original ? [index] : [],
    )
    if (indices.length !== 1)
      throw new WorkPlaceDraftError(
        'تغير مكان العمل أو أُوقف من مستخدم آخر. أغلق النافذة وراجع القائمة الحالية.',
      )
    result = latestEntries.flatMap((entry, index) =>
      index !== indices[0] ? [entry] : intent.type === 'edit' ? [intent.entry] : [],
    )
  } else throw new WorkPlaceDraftError('إجراء مكان العمل غير صالح.')
  if (result.length > 100)
    throw new WorkPlaceDraftError(
      'وصلت القائمة إلى الحد الأقصى لأماكن العمل. راجع الأماكن الحالية قبل الإضافة.',
    )
  if (new Set(result.map(keyOf)).size !== result.length)
    throw new WorkPlaceDraftError('مكان العمل موجود بالفعل بنفس الفرع والفصل والفترة.')
  return result.map((entry) => ({ ...entry }))
}
