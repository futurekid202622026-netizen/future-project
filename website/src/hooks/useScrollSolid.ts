import { useEffect, useState } from 'react'

export function useScrollSolid(threshold = 24) {
  const [isSolid, setIsSolid] = useState(false)

  useEffect(() => {
    const onScroll = () => {
      setIsSolid(window.scrollY > threshold)
    }

    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [threshold])

  return isSolid
}
