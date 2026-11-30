import { useCallback, useRef } from 'react'

export function useSnapCarousel() {
  const scrollerRef = useRef<HTMLDivElement>(null)

  const scrollByCard = useCallback((direction: 'prev' | 'next') => {
    const el = scrollerRef.current
    if (!el) return
    const amount = el.clientWidth * 0.85
    const isRtl = getComputedStyle(el).direction === 'rtl'
    const delta = direction === 'next' ? amount : -amount
    el.scrollBy({
      left: isRtl ? -delta : delta,
      behavior: 'smooth',
    })
  }, [])

  return { scrollerRef, scrollByCard }
}
