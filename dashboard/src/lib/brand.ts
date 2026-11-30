export const ORG_NAME_AR = 'Future Kid Academy'
export const ORG_NAME_EN = 'FUTURE KID ACADEMY'
export const ORG_SYSTEM_LABEL = 'نظام إدارة الاكاديمية '

export const NURSERY_SHIFTS = ['morning', 'evening', 'both'] as const
export type NurseryShift = (typeof NURSERY_SHIFTS)[number] | ''

export const NURSERY_SHIFT_HOURS = {
  morning: { ar: 'الفترة الصباحية', en: 'Morning', from: '7:30 صباحاً', to: '1:00 ظهراً' },
  evening: { ar: 'الفترة المسائية', en: 'Afternoon', from: '1:00 ظهراً', to: '4:00 عصراً' },
} as const

export const NURSERY_SHIFT_LABELS_AR: Record<Exclude<NurseryShift, ''>, string> = {
  morning: 'الفترة الصباحية (7:30 صباحاً : 1:00 ظهراً)',
  evening: 'الفترة المسائية (1:00 ظهراً : 4:00 عصراً)',
  both: 'الفترتان (صباحية ومسائية)',
}
