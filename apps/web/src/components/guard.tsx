'use client'

import { Spinner } from '@fk/ui'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, type ReactNode } from 'react'
import { homeFor, useSession } from '@/lib/session'

/**
 * Client-side gate for an area. It only decides what to *show*: every request
 * the area makes is still authorized by the API and the database.
 */
export function AreaGuard({ area, children }: { area: 'staff' | 'parent'; children: ReactNode }) {
  const { state } = useSession()
  const router = useRouter()
  const pathname = usePathname()

  const allowed =
    state.status === 'authenticated' &&
    !state.me.mustChangePassword &&
    (area === 'parent' ? state.me.role === 'parent' : state.me.role !== 'parent')

  useEffect(() => {
    if (state.status === 'anonymous') {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`)
    } else if (state.status === 'authenticated' && !allowed) {
      router.replace(homeFor(state.me))
    }
  }, [state, allowed, router, pathname])

  if (!allowed) return <Spinner className="min-h-dvh" />
  return <>{children}</>
}
