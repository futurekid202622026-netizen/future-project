import type { Metadata } from 'next'
import { SitePage } from '@/components/site-page'
import { getPublicSite, siteLabels } from '@/lib/public-site'

export async function generateMetadata(): Promise<Metadata> {
  const site = await getPublicSite()
  const home = site?.content.find((item) => item.kind === 'page' && item.slug === 'home')?.ar
  return {
    title: home?.title ?? siteLabels.ar.hero,
    description: home?.summary ?? siteLabels.ar.intro,
    alternates: { canonical: '/', languages: { ar: '/', en: '/en' } },
    openGraph: {
      title: home?.title ?? siteLabels.ar.hero,
      description: home?.summary ?? siteLabels.ar.intro,
      locale: 'ar_EG',
      type: 'website',
      images: [{ url: '/opengraph-image', width: 1200, height: 630, alt: 'Future Kid Academy' }],
    },
    twitter: { card: 'summary_large_image', images: ['/opengraph-image'] },
  }
}
export default function HomePage() {
  return <SitePage locale="ar" />
}
