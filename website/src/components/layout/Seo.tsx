import { Helmet } from 'react-helmet-async'
import {
  DEFAULT_OG_IMAGE,
  SITE_NAME,
  buildCanonical,
  buildOrganizationSchema,
} from '@/lib/seo/schema'
import { useI18n } from '@/i18n/I18nProvider'
import type { SeoMeta } from '@/types'

type SeoProps = SeoMeta & {
  includeOrganizationSchema?: boolean
  jsonLd?: object | object[]
}

export function Seo({
  title,
  description,
  path = '/',
  image = DEFAULT_OG_IMAGE,
  type = 'website',
  includeOrganizationSchema = false,
  jsonLd,
}: SeoProps) {
  const { locale, dir } = useI18n()
  const fullTitle = title.includes(SITE_NAME) ? title : `${title} | ${SITE_NAME}`
  const canonical = buildCanonical(path)
  const schemas = [
    ...(includeOrganizationSchema ? [buildOrganizationSchema(description)] : []),
    ...(jsonLd ? (Array.isArray(jsonLd) ? jsonLd : [jsonLd]) : []),
  ]

  return (
    <Helmet htmlAttributes={{ lang: locale, dir }}>
      <title>{fullTitle}</title>
      <meta name="description" content={description} />
      <link rel="canonical" href={canonical} />

      <meta property="og:locale" content={locale === 'ar' ? 'ar_AR' : 'en_US'} />
      <meta property="og:type" content={type} />
      <meta property="og:site_name" content={SITE_NAME} />
      <meta property="og:title" content={fullTitle} />
      <meta property="og:description" content={description} />
      <meta property="og:image" content={image} />
      <meta property="og:url" content={canonical} />

      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={fullTitle} />
      <meta name="twitter:description" content={description} />
      <meta name="twitter:image" content={image} />

      {schemas.map((schema, index) => (
        <script key={index} type="application/ld+json">
          {JSON.stringify(schema)}
        </script>
      ))}
    </Helmet>
  )
}
