import type { Metadata, Viewport } from 'next'
import { IBM_Plex_Sans_Arabic } from 'next/font/google'
import { headers } from 'next/headers'
import type { ReactNode } from 'react'
import './globals.css'
import { Providers } from './providers'

const plexArabic = IBM_Plex_Sans_Arabic({
  subsets: ['arabic', 'latin'],
  weight: ['400', '500', '600', '700'],
  display: 'swap',
  variable: '--font-plex-arabic',
})

export const metadata: Metadata = {
  ...(process.env.PUBLIC_BASE_URL ? { metadataBase: new URL(process.env.PUBLIC_BASE_URL) } : {}),
  title: { default: 'أكاديمية فيوتشر كيد', template: '%s | أكاديمية فيوتشر كيد' },
  description: 'أكاديمية فيوتشر كيد — حضانة ورياض أطفال',
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#16233f',
}

// Arabic (RTL) is the interface language of the staff app and the portal (ADR-044).
// suppressHydrationWarning covers only these two elements' own attributes, which
// browser extensions commonly modify (e.g. `webcrx` on <html>, `__processed_*` on
// <body>). Mismatches in page content are still reported.
export default async function RootLayout({ children }: { children: ReactNode }) {
  // Reading the request makes every page render per request, so each gets the CSP nonce (src/proxy.ts).
  const requestHeaders = await headers()
  const locale = requestHeaders.get('x-site-locale') === 'en' ? 'en' : 'ar'
  return (
    <html
      lang={locale}
      dir={locale === 'ar' ? 'rtl' : 'ltr'}
      className={plexArabic.variable}
      suppressHydrationWarning
    >
      <body className="min-h-dvh bg-bg font-sans text-fg antialiased" suppressHydrationWarning>
        <Providers>{children}</Providers>
      </body>
    </html>
  )
}
