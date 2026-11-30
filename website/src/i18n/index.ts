import { ar } from './locales/ar'
import { en } from './locales/en'
import type { Locale, Translations } from './types'

export type { Locale, Translations, ScheduleTabKey } from './types'

export const locales: Locale[] = ['en', 'ar']

export const translations: Record<Locale, Translations> = {
  en,
  ar,
}

export const LOCALE_STORAGE_KEY = 'future-kid-locale'

export function isLocale(value: string | null | undefined): value is Locale {
  return value === 'en' || value === 'ar'
}

export function getDir(locale: Locale): 'ltr' | 'rtl' {
  return locale === 'ar' ? 'rtl' : 'ltr'
}
