import type { SiteData } from '@fk/shared'
import { DEFAULT_FALLBACK_SITE_DATA } from './default-site-data'

const REFRESH_MS = 30_000
const MAX_STALE_MS = 60 * 60_000

/** Public CMS data only. Each web process retains one bounded last-good snapshot. */
export function createPublicSiteLoader(
  origin: string,
  fetcher: typeof fetch = fetch,
  now = Date.now,
) {
  let snapshot: { data: SiteData; at: number } | null = null
  let attemptedAt = -Infinity
  let pending: Promise<SiteData | null> | null = null
  const available = () => (snapshot && now() - snapshot.at <= MAX_STALE_MS ? snapshot.data : null)
  return async (): Promise<SiteData | null> => {
    if (pending) return pending
    if (now() - attemptedAt < REFRESH_MS) return available() ?? DEFAULT_FALLBACK_SITE_DATA
    attemptedAt = now()
    pending = (async () => {
      try {
        const response = await fetcher(`${origin}/api/public/site`, {
          cache: 'no-store',
          signal: AbortSignal.timeout(5_000),
        })
        if (!response.ok) throw new Error('CMS unavailable')
        const data = (await response.json()) as SiteData
        if (
          !data.settings ||
          !Array.isArray(data.content) ||
          data.content.some(
            (item) =>
              !item.id ||
              !item.slug ||
              typeof item.published !== 'boolean' ||
              !item.ar ||
              !item.en ||
              typeof item.ar.title !== 'string' ||
              typeof item.en.title !== 'string',
          )
        )
          throw new Error('Invalid CMS snapshot')
        snapshot = { data, at: now() }
        return data
      } catch {
        return available() ?? DEFAULT_FALLBACK_SITE_DATA
      }
    })().finally(() => {
      pending = null
    })
    return pending
  }
}

const state = globalThis as typeof globalThis & {
  __fkPublicSiteLoaders?: Map<string, ReturnType<typeof createPublicSiteLoader>>
}
const loaders = (state.__fkPublicSiteLoaders ??= new Map())

export function loadPublicSite(): Promise<SiteData | null> {
  const origin = process.env.API_INTERNAL_URL ?? 'https://future-kid-academy-back.vercel.app'
  let loader = loaders.get(origin)
  if (!loader) {
    loader = createPublicSiteLoader(origin)
    loaders.set(origin, loader)
  }
  return loader()
}
