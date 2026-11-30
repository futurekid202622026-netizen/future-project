'use client'

import { Button } from '@fk/ui'
import { Moon, Sun } from 'lucide-react'
import { useSyncExternalStore } from 'react'

const STORAGE_KEY = 'fk.theme'
const CHANGE_EVENT = 'fk.theme.change'

function storedTheme() {
  try {
    const value = localStorage.getItem(STORAGE_KEY)
    return value === 'light' || value === 'dark' ? value : null
  } catch {
    return null
  }
}

function applyPreference() {
  const preference = storedTheme()
  document.documentElement.dataset.theme =
    preference ?? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
}

function subscribe(listener: () => void) {
  const media = window.matchMedia('(prefers-color-scheme: dark)')
  const sync = () => {
    applyPreference()
    listener()
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) sync()
  }
  sync()
  media.addEventListener('change', sync)
  window.addEventListener('storage', onStorage)
  window.addEventListener(CHANGE_EVENT, listener)
  return () => {
    media.removeEventListener('change', sync)
    window.removeEventListener('storage', onStorage)
    window.removeEventListener(CHANGE_EVENT, listener)
  }
}

function isDark() {
  return document.documentElement.dataset.theme === 'dark'
}

/** Browser preference only; the system theme applies until the person chooses. */
export function ThemeToggle() {
  const dark = useSyncExternalStore(subscribe, isDark, () => false)
  const label = dark ? 'تفعيل الوضع الفاتح' : 'تفعيل الوضع الداكن'
  const Icon = dark ? Sun : Moon

  function toggle() {
    const theme = dark ? 'light' : 'dark'
    try {
      localStorage.setItem(STORAGE_KEY, theme)
    } catch {
      // The current page can still change theme when browser storage is unavailable.
    }
    document.documentElement.dataset.theme = theme
    window.dispatchEvent(new Event(CHANGE_EVENT))
  }

  return (
    <Button variant="outline" size="icon" aria-label={label} title={label} onClick={toggle}>
      <Icon className="size-5" aria-hidden />
    </Button>
  )
}
