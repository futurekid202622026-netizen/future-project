'use client'

import { canOperation, canResource, type Permission, type Resource, type Role } from '@fk/shared'
import { useQueryClient } from '@tanstack/react-query'
import { usePathname, useRouter } from 'next/navigation'
import { toast } from 'sonner'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  api,
  loseSession,
  onSessionLost,
  refreshSession,
  setAccessToken,
  type Session,
} from './api'

export type Me = {
  id: string
  name: string
  role: Role
  customRoleId?: string | null
  customRoleName?: string | null
  scopeMode?: 'branches' | 'classes'
  classIds?: string[]
  requireMfa?: boolean
  mustChangePassword: boolean
  permissions: Permission[]
  branchIds: string[]
}

type State = { status: 'loading' } | { status: 'anonymous' } | { status: 'authenticated'; me: Me }

type SessionContext = {
  state: State
  /** Starts a session from a sign-in / two-factor / refresh response. */
  signIn: (session: Session) => Promise<Me>
  signOut: () => Promise<void>
  /** Re-reads who I am (after a permission or password change). */
  reload: () => Promise<void>
}

const Context = createContext<SessionContext | null>(null)

type Timer = { current: ReturnType<typeof setTimeout> | null }

/** Renews the access token a minute before it expires, for as long as the page stays open. */
function scheduleRenewal(timer: Timer, expiresIn: number) {
  if (timer.current) clearTimeout(timer.current)
  timer.current = setTimeout(
    () => {
      void refreshSession()
        .then((session) => {
          if (session) scheduleRenewal(timer, session.expiresIn)
          else loseSession()
        })
        .catch(() => {
          // Retry a temporary network failure without discarding the account.
          scheduleRenewal(timer, 90)
        })
    },
    Math.max(30, expiresIn - 60) * 1000,
  )
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient()
  const [state, setState] = useState<State>({ status: 'loading' })
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const router = useRouter()
  const pathname = usePathname()

  const schedule = useCallback((expiresIn: number) => scheduleRenewal(timer, expiresIn), [])

  const loadMe = useCallback(async () => {
    const me = await api<Me>('/auth/me')
    setState({ status: 'authenticated', me })
    return me
  }, [])

  const signIn = useCallback(
    async (session: Session) => {
      await client.cancelQueries()
      client.clear()
      setAccessToken(session.accessToken)
      schedule(session.expiresIn)
      return loadMe()
    },
    [client, loadMe, schedule],
  )

  const signOut = useCallback(async () => {
    try {
      await api('/auth/logout', { method: 'POST' })
    } catch {
      toast.error('تعذر تسجيل الخروج من الخادم. تحقق من الاتصال وحاول مرة أخرى.')
      return
    }
    setAccessToken(null)
    if (timer.current) clearTimeout(timer.current)
    await client.cancelQueries()
    client.clear()
    setState({ status: 'anonymous' })
    router.replace('/login')
  }, [client, router])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const session = await refreshSession().catch(() => null)
      if (cancelled) return
      if (!session) {
        setState({ status: 'anonymous' })
        return
      }
      schedule(session.expiresIn)
      await loadMe().catch(() => setState({ status: 'anonymous' }))
    })()
    return () => {
      cancelled = true
    }
  }, [loadMe, schedule])

  useEffect(() => {
    return onSessionLost(() => {
      setAccessToken(null)
      if (timer.current) clearTimeout(timer.current)
      void client.cancelQueries().then(() => client.clear())
      setState({ status: 'anonymous' })
      if (/^\/(app|portal)(?:\/|$)/.test(pathname) || pathname === '/change-password')
        router.replace(`/login?next=${encodeURIComponent(pathname)}`)
    })
  }, [client, pathname, router])

  const value = useMemo<SessionContext>(
    () => ({ state, signIn, signOut, reload: async () => void (await loadMe()) }),
    [state, signIn, signOut, loadMe],
  )
  return <Context.Provider value={value}>{children}</Context.Provider>
}

export function useSession(): SessionContext {
  const value = useContext(Context)
  if (!value) throw new Error('useSession outside SessionProvider')
  return value
}

/** The signed-in person (only inside guarded areas). */
export function useMe(): Me {
  const { state } = useSession()
  if (state.status !== 'authenticated') throw new Error('useMe outside a signed-in area')
  return state.me
}

export function can(me: Me, permission: Permission): boolean {
  if (me.role === 'custom_staff' && permission !== 'dashboard' && !permission.includes('.'))
    return canOperation(me.role, me.permissions, `${permission}.read` as Permission)
  if (me.role === 'custom_staff') return canOperation(me.role, me.permissions, permission)
  return me.role !== 'parent' && me.permissions.includes(permission)
}

export function canWrite(me: Me, resource: Resource): boolean {
  return canResource(me.role, me.permissions, resource, 'write')
}

/** Where a person lands after signing in. */
export function homeFor(me: Pick<Me, 'role' | 'mustChangePassword'>): string {
  if (me.mustChangePassword) return '/change-password'
  return me.role === 'parent' ? '/portal' : '/app'
}

/** Only allow same-site relative paths as a post-login destination (no open redirect). */
export function safeNext(next: string | null, fallback: string): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\'))
    return fallback
  return next
}
