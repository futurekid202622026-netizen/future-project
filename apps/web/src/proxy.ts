import { NextResponse, type NextRequest } from 'next/server'
import { loadPublicSite } from './lib/public-site-source'
import { upgradeInsecureRequests } from './lib/security-policy'

/**
 * Content-Security-Policy with a fresh nonce per request: only scripts Next.js
 * renders with that nonce (and what they load) can run, so injected markup cannot
 * execute script. Styles allow inline because the UI libraries set style
 * attributes; that cannot run code.
 */
export async function proxy(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID())
  const dev = process.env.NODE_ENV !== 'production'
  // Signed download links point at the object store (production) — allow that origin for images.
  const files = process.env.FILES_ORIGIN ? ` ${process.env.FILES_ORIGIN}` : ''
  const csp = [
    `default-src 'self'`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' data: blob:${files}`,
    `font-src 'self'`,
    `connect-src 'self'${dev ? ' ws:' : ''}`,
    `frame-src 'none'`,
    `frame-ancestors 'none'`,
    `object-src 'none'`,
    `base-uri 'none'`,
    `form-action 'self'`,
    ...(upgradeInsecureRequests(process.env.NODE_ENV, process.env.PUBLIC_BASE_URL)
      ? ['upgrade-insecure-requests']
      : []),
  ].join('; ')

  const headers = new Headers(request.headers)
  headers.set('x-site-locale', /^\/en(?:\/|$)/.test(request.nextUrl.pathname) ? 'en' : 'ar')
  headers.set('x-site-path', request.nextUrl.pathname)
  headers.set('x-nonce', nonce)
  headers.set('Content-Security-Policy', csp)
  const path = request.nextUrl.pathname
  const account =
    /^\/(?:app|portal|login|activate|forgot-password|reset-password|change-password)(?:\/|$)/.test(
      path,
    )
  const asset =
    /^\/(?:media|_next|api|healthz)(?:\/|$)/.test(path) ||
    /\.(?:png|jpe?g|webp|svg|ico|woff2?)$/.test(path) ||
    path === '/opengraph-image'
  if (!account && !asset && !(await loadPublicSite())) {
    const response = new NextResponse(
      'محتوى الموقع غير متاح مؤقتاً. حاول مرة أخرى بعد قليل.\nWebsite content is temporarily unavailable. Please try again shortly.',
      {
        status: 503,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Retry-After': '30',
          'Cache-Control': 'no-store',
          'Content-Security-Policy': csp,
        },
      },
    )
    return response
  }
  const response = NextResponse.next({ request: { headers } })
  response.headers.set('Content-Security-Policy', csp)
  return response
}

export const config = {
  // Pages only: the API, Next's static files and the health check need no CSP nonce.
  matcher: [
    {
      source: '/((?!api|_next/static|_next/image|favicon|icon|healthz).*)',
      missing: [{ type: 'header', key: 'next-router-prefetch' }],
    },
  ],
}
