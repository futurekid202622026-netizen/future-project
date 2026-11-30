const fields = [
  'domain',
  'branchId',
  'classId',
  'serviceId',
  'groupId',
  'teacherId',
  'validFrom',
  'validUntil',
]
const keyOf = (entry) => JSON.stringify(fields.map((field) => entry[field]))

/** Dates describe the saved responsibility, not a grant of access. */
export function responsibilityStatus(entry, today) {
  if (entry.validFrom > today) return 'upcoming'
  if (entry.validUntil !== null && entry.validUntil < today) return 'ended'
  return 'current'
}

/** Apply one reviewed change to the complete fresh list, including hidden branches. */
export function applyResponsibilityChange(latestEntries, intent) {
  let result
  if (intent.type === 'add') {
    result = [...latestEntries, intent.entry]
  } else if (intent.type === 'edit' || intent.type === 'remove') {
    const originalKey = keyOf(intent.original)
    const matches = latestEntries.flatMap((entry, index) =>
      keyOf(entry) === originalKey ? [index] : [],
    )
    if (matches.length !== 1)
      throw new Error(
        'تغيرت هذه المسؤولية أو أُوقفت من مستخدم آخر. أغلق النافذة وافتحها من الحالة الحالية.',
      )
    result = latestEntries.flatMap((entry, index) =>
      index !== matches[0] ? [entry] : intent.type === 'edit' ? [intent.entry] : [],
    )
  } else {
    throw new Error('إجراء المسؤولية غير صالح.')
  }
  if (result.length > 100)
    throw new Error(
      'وصلت قائمة الموظف إلى الحد الأقصى للمسؤوليات. راجع القائمة الحالية قبل الإضافة.',
    )
  if (new Set(result.map(keyOf)).size !== result.length)
    throw new Error('هذه المسؤولية موجودة بالفعل بنفس الفرع والفترة. راجع القائمة الحالية.')
  return result.map((entry) => ({ ...entry }))
}
