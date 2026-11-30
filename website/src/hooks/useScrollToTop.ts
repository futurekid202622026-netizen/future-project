import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'

function scrollToHash(hash: string) {
  const id = hash.replace(/^#/, '')
  if (!id) {
    window.scrollTo(0, 0)
    return
  }

  const tryScroll = (attemptsLeft: number) => {
    const el = document.getElementById(id)
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
      return
    }
    if (attemptsLeft > 0) {
      window.setTimeout(() => tryScroll(attemptsLeft - 1), 80)
    }
  }

  // Allow lazy sections a moment to mount
  window.requestAnimationFrame(() => tryScroll(20))
}

export function useScrollToTop() {
  const { pathname, hash } = useLocation()

  useEffect(() => {
    if (hash) {
      scrollToHash(hash)
      return
    }
    window.scrollTo(0, 0)
  }, [pathname, hash])
}
