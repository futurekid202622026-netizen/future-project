import { CSRF_HEADER, CSRF_VALUE, type AuthUser } from '@fk/shared'

/**
 * Browser client for the same-origin API.
 *
 * - The access token lives only in this module's memory (never localStorage, M3).
 * - The refresh token is an httpOnly cookie the browser sends to /api/auth only;
 *   a 401 triggers one silent refresh, shared by all requests in flight.
 * - Every mutating call carries the CSRF header (ADR-041).
 */

export type ApiErrorDetail = { path: string; message: string }

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: ApiErrorDetail[] = [],
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

export type Session = { accessToken: string; expiresIn: number; user: AuthUser }

let accessToken: string | null = null
let refreshing: Promise<Session | null> | null = null
let onSignedOut: (() => void) | null = null

export function setAccessToken(token: string | null) {
  accessToken = token
}

/** Called when the session cannot be renewed (redirects to the sign-in page). */
export function onSessionLost(handler: () => void) {
  onSignedOut = handler
  return () => {
    if (onSignedOut === handler) onSignedOut = null
  }
}

export function loseSession() {
  accessToken = null
  onSignedOut?.()
}

async function parseError(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as {
      error?: { code: string; message: string; details?: ApiErrorDetail[] }
    }
    if (body.error)
      return new ApiError(res.status, body.error.code, body.error.message, body.error.details)
  } catch {
    // not JSON
  }
  return new ApiError(res.status, res.status >= 500 ? 'INTERNAL' : 'UNKNOWN', res.statusText)
}

/** Renews the session from the refresh cookie. Resolves to null when there is none. */
export function refreshSession(): Promise<Session | null> {
  refreshing ??= (async () => {
    try {
      const res = await fetch('/api/auth/refresh', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { [CSRF_HEADER]: CSRF_VALUE },
      })
      // 204: no session cookie at all (signed out); 401: the session ended.
      if (!res.ok || res.status === 204) {
        accessToken = null
        return null
      }
      const session = (await res.json()) as Session
      accessToken = session.accessToken
      return session
    } finally {
      // Let the next expiry trigger a new refresh.
      setTimeout(() => (refreshing = null), 0)
    }
  })()
  return refreshing
}

type Query = Record<string, string | number | boolean | null | undefined>

function withQuery(path: string, query?: Query): string {
  if (!query) return path
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `${path}${path.includes('?') ? '&' : '?'}${text}` : path
}

export type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  query?: Query
  /** FormData uploads (multipart). */
  form?: FormData
  signal?: AbortSignal
  /** Stable per intentional financial command; reuse it when retrying. */
  idempotencyKey?: string
}

async function send(path: string, options: RequestOptions): Promise<Response> {
  const method = options.method ?? 'GET'
  const headers: Record<string, string> = {}
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`
  if (method !== 'GET') headers[CSRF_HEADER] = CSRF_VALUE
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey
  let body: BodyInit | undefined
  if (options.form) body = options.form
  else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(options.body)
  }
  return fetch(`/api${withQuery(path, options.query)}`, {
    method,
    headers,
    body,
    credentials: 'same-origin',
    signal: options.signal,
  })
}

/** Raw response with automatic token renewal (used for downloads). */
export async function request(path: string, options: RequestOptions = {}): Promise<Response> {
  let res = await send(path, options)
  if (res.status === 401 && !path.startsWith('/auth/')) {
    options.signal?.throwIfAborted()
    const renewed = await refreshSession()
    if (!renewed) {
      loseSession()
      throw await parseError(res)
    }
    res = await send(path, options)
  }
  if (!res.ok) throw await parseError(res)
  return res
}

export async function api<T = unknown>(path: string, options: RequestOptions = {}): Promise<T> {
  const res = await request(path, options)
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

/** Downloads a protected file (PDF, spreadsheet) and hands it to the browser. */
export async function download(path: string, fallbackName: string, query?: Query) {
  const res = await request(path, { query })
  const disposition = res.headers.get('content-disposition') ?? ''
  const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? fallbackName
  const url = URL.createObjectURL(await res.blob())
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export type Page<T> = { items: T[]; nextCursor: string | null }
