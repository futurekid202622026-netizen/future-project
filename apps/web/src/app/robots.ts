import type { MetadataRoute } from 'next'

export default function robots(): MetadataRoute.Robots {
  const origin = process.env.PUBLIC_BASE_URL
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: [
        '/api/',
        '/app',
        '/portal',
        '/login',
        '/activate',
        '/reset-password',
        '/change-password',
        '/forgot-password',
      ],
    },
    ...(origin ? { sitemap: new URL('/sitemap.xml', origin).href } : {}),
  }
}
