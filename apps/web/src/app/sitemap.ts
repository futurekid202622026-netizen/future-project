import type { MetadataRoute } from 'next'
import { getPublicSite, sitePath } from '@/lib/public-site'

// The API is not running while deployment images are built. Resolve published
// pages at request time rather than baking an incomplete sitemap into the image.
export const dynamic = 'force-dynamic'

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = process.env.PUBLIC_BASE_URL
  if (!origin) return []
  const site = await getPublicSite()
  if (!site) throw new Error('Public sitemap temporarily unavailable')
  const paths = new Map<string, string | undefined>([
    ['', undefined],
    ['programs', undefined],
    ['activities', undefined],
    ['blog', undefined],
    ['contact', undefined],
    ['visit', undefined],
    ['about', undefined],
    ['teachers', undefined],
    ['privacy', undefined],
    ['terms', undefined],
  ])
  for (const item of site?.content ?? []) {
    if (!item.published || item.kind === 'activity') continue
    const path =
      item.kind === 'page'
        ? item.slug === 'home'
          ? ''
          : item.slug
        : `${item.kind === 'program' ? 'programs' : 'blog'}/${item.slug}`
    paths.set(path, item.updatedAt)
  }
  return [...paths].flatMap(([path, updated]) =>
    (['ar', 'en'] as const).map((locale) => ({
      url: new URL(sitePath(locale, path), origin).href,
      ...(updated ? { lastModified: new Date(updated) } : {}),
      alternates: {
        languages: {
          ar: new URL(sitePath('ar', path), origin).href,
          en: new URL(sitePath('en', path), origin).href,
        },
      },
    })),
  )
}
