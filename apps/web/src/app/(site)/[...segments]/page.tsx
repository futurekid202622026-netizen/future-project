import type { Metadata } from 'next'
import { SitePage } from '@/components/site-page'
import { getPublicSite, resolveSiteRoute, siteLabels, sitePath } from '@/lib/public-site'

type Props = { params: Promise<{ segments: string[] }> }
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, parts, path } = resolveSiteRoute((await params).segments)
  const site = await getPublicSite()
  const kind = parts[0] === 'programs' ? 'program' : parts[0] === 'blog' ? 'article' : 'page'
  const item = site?.content.find(
    (entry) =>
      entry.kind === kind && entry.slug === (parts.length === 2 ? parts[1] : path || 'home'),
  )?.[locale]
  const label = siteLabels[locale][path as keyof typeof siteLabels.ar]
  return {
    title:
      locale === 'en'
        ? { absolute: `${item?.title ?? label ?? siteLabels[locale].home} | Future Kid Academy` }
        : (item?.title ?? label ?? siteLabels[locale].home),
    description: item?.summary ?? siteLabels[locale].intro,
    alternates: {
      canonical: sitePath(locale, path),
      languages: { ar: sitePath('ar', path), en: sitePath('en', path) },
    },
    openGraph: {
      title: item?.title ?? label ?? siteLabels[locale].home,
      description: item?.summary ?? siteLabels[locale].intro,
      locale: locale === 'ar' ? 'ar_EG' : 'en_GB',
      type: kind === 'article' ? 'article' : 'website',
      images: [{ url: '/opengraph-image', width: 1200, height: 630, alt: 'Future Kid Academy' }],
    },
    twitter: { card: 'summary_large_image', images: ['/opengraph-image'] },
  }
}
export default async function PublicPage({ params }: Props) {
  const { locale, parts } = resolveSiteRoute((await params).segments)
  return <SitePage locale={locale} parts={parts} />
}
