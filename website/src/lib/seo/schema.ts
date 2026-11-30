import { CONTACT } from '@/lib/data'
import type { Translations } from '@/i18n'

export const SITE_URL = 'https://futurekid.example.com'
export const SITE_NAME = 'Future Kid Academy'
export const DEFAULT_OG_IMAGE = `${SITE_URL}/logo.png`

export function buildOrganizationSchema(description?: string) {
  return {
    '@context': 'https://schema.org',
    '@type': ['EducationalOrganization', 'LocalBusiness'],
    name: SITE_NAME,
    alternateName: 'Future Kid Academy',
    description:
      description ??
      'Future Kid Academy — بيئة آمنة ومبهجة يلعب فيها طفلك ويتعلّم ويكبر بثقة.',
    url: SITE_URL,
    telephone: [CONTACT.phone, CONTACT.phoneSecondary],
    email: CONTACT.email,
    image: DEFAULT_OG_IMAGE,
    address: {
      '@type': 'PostalAddress',
      addressLocality: 'أبو حمص',
      addressRegion: 'البحيرة',
      addressCountry: 'EG',
    },
    openingHoursSpecification: [
      {
        '@type': 'OpeningHoursSpecification',
        dayOfWeek: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'],
        opens: '07:30',
        closes: '18:00',
      },
    ],
    sameAs: [
      'https://www.facebook.com/futurekid',
      'https://www.instagram.com/futurekid',
      'https://www.linkedin.com/company/futurekid',
    ],
  } as const
}

export const organizationSchema = buildOrganizationSchema()

export function buildCanonical(path = '/'): string {
  const normalized = path.startsWith('/') ? path : `/${path}`
  return `${SITE_URL}${normalized === '/' ? '' : normalized}`
}

export function buildBreadcrumbSchema(items: Array<{ name: string; path: string }>) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: buildCanonical(item.path),
    })),
  }
}

export function buildFaqSchema(items: Translations['faq']['items']) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: item.answer,
      },
    })),
  }
}
