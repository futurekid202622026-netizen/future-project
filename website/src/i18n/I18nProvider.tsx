import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  type ReactNode,
} from 'react'
import { getDir, LOCALE_STORAGE_KEY, translations, type Locale, type Translations } from './index'

type I18nContextValue = {
  locale: Locale
  dir: 'ltr' | 'rtl'
  t: Translations
  setLocale: (locale: Locale) => void
  toggleLocale: () => void
}

const I18nContext = createContext<I18nContextValue | null>(null)

/** Arabic-only for now — English switcher is hidden until re-enabled. */
const ACTIVE_LOCALE: Locale = 'ar'

export function I18nProvider({ children }: { children: ReactNode }) {
  const locale = ACTIVE_LOCALE

  const setLocale = useCallback((_next: Locale) => {
    // Language switching disabled — keep Arabic only.
    window.localStorage.setItem(LOCALE_STORAGE_KEY, ACTIVE_LOCALE)
  }, [])

  const toggleLocale = useCallback(() => {
    // no-op while Arabic-only
  }, [])

  useEffect(() => {
    const dir = getDir(locale)
    document.documentElement.lang = locale
    document.documentElement.dir = dir
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale)
  }, [locale])

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      dir: getDir(locale),
      t: translations[locale],
      setLocale,
      toggleLocale,
    }),
    [locale, setLocale, toggleLocale],
  )

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n() {
  const ctx = useContext(I18nContext)
  if (!ctx) {
    throw new Error('useI18n must be used within I18nProvider')
  }
  return ctx
}
