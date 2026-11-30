'use client'

import { useSearchParams } from 'next/navigation'
import { useEffect, useRef } from 'react'

/** Filters survive detail-page visits, reloads and shared list URLs. */
export function useListFilters<T extends Record<string, string>>(defaults: T) {
  const params = useSearchParams()
  const values = Object.fromEntries(
    Object.entries(defaults).map(([key, fallback]) => [key, params.get(key) ?? fallback]),
  ) as T
  const update = (key: keyof T & string, value: string) => {
    const url = new URL(window.location.href)
    url.searchParams.set(key, value)
    // Let Next copy its private history metadata and notify useSearchParams.
    window.history.replaceState(null, '', `${url.pathname}${url.search}`)
  }
  return [values, update] as const
}

export function detailUrl(listPath: string, id: string) {
  try {
    sessionStorage.setItem(`fk.scroll:${listPath}`, String(window.scrollY))
  } catch {
    /* storage unavailable */
  }
  return `${listPath}/${id}?returnTo=${encodeURIComponent(`${window.location.pathname}${window.location.search}`)}`
}

export function useListScroll(path: string, rowCount: number) {
  const restored = useRef(false)
  useEffect(() => {
    if (restored.current || !rowCount) return
    try {
      const position = Number(sessionStorage.getItem(`fk.scroll:${path}`))
      if (Number.isFinite(position) && position > 0)
        requestAnimationFrame(() => window.scrollTo(0, position))
      sessionStorage.removeItem(`fk.scroll:${path}`)
    } catch {
      /* storage unavailable */
    }
    restored.current = true
  }, [path, rowCount])
}

export function safeListReturn(value: string | null, listPath: string): string {
  return value === listPath || value?.startsWith(`${listPath}?`) ? value : listPath
}
