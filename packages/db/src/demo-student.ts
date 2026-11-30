/** Deterministic fictional names for the local seed; no real people are referenced. */
export const MAX_DEMO_STUDENTS = 5_000

const BOYS = [
  'أحمد',
  'محمد',
  'يوسف',
  'عمر',
  'آدم',
  'علي',
  'إياد',
  'ياسين',
  'زياد',
  'مروان',
  'سليم',
  'حمزة',
] as const
const GIRLS = [
  'ليلى',
  'مريم',
  'فاطمة',
  'سارة',
  'نور',
  'جنى',
  'ملك',
  'روان',
  'حبيبة',
  'ياسمين',
  'لمياء',
  'رنا',
] as const
const MEN = [
  'إبراهيم',
  'حسن',
  'علي',
  'السيد',
  'محمود',
  'خالد',
  'سعيد',
  'مصطفى',
  'أحمد',
  'محمد',
  'يوسف',
  'عمر',
  'حسام',
  'شريف',
  'طارق',
  'وليد',
  'هشام',
  'عادل',
  'كمال',
  'ماهر',
  'سامح',
  'نبيل',
  'عمرو',
  'رمضان',
] as const
const FAMILIES = [
  'حسن',
  'علي',
  'السيد',
  'السعيد',
  'النجار',
  'صالح',
  'حامد',
  'الشربيني',
  'الشناوي',
  'مراد',
  'منصور',
  'صبري',
] as const

export type DemoStudentIdentity = {
  name: string
  guardianName: string
  gender: 'boy' | 'girl'
}

/**
 * The father's three name components encode the index in mixed radix (24×24×12).
 * Rotating the higher components spreads the variety across the first 60 rows
 * while keeping every family and child name unique throughout the seed limit.
 */
export function demoStudentIdentity(index: number): DemoStudentIdentity {
  if (!Number.isInteger(index) || index < 0 || index >= MAX_DEMO_STUDENTS) {
    throw new RangeError(`Demo student index must be an integer from 0 to ${MAX_DEMO_STUDENTS - 1}`)
  }
  const father = index % MEN.length
  const grandfather = Math.floor(index / MEN.length) % MEN.length
  const family = Math.floor(index / (MEN.length * MEN.length))
  const guardianName = [
    MEN[father]!,
    MEN[(grandfather + father * 7 + 3) % MEN.length]!,
    FAMILIES[(family + grandfather + father) % FAMILIES.length]!,
  ].join(' ')
  const gender = index % 2 === 0 ? 'boy' : 'girl'
  const firstNames = gender === 'boy' ? BOYS : GIRLS
  const firstName = firstNames[Math.floor(index / 2) % firstNames.length]!
  return { name: `${firstName} ${guardianName}`, guardianName, gender }
}
