import path from 'node:path'
import type { NextConfig } from 'next'

const apiInternalUrl = process.env.API_INTERNAL_URL ?? 'https://future-kid-academy-back.vercel.app'

/**
 * Baseline security headers for every route. The Content-Security-Policy is set
 * per request with a fresh nonce in src/proxy.ts.
 */
const securityHeaders = [
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
]

const config: NextConfig = {
  // Browser tests build into their own folder so they never clash with `next dev`.
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  output: 'standalone',
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  turbopack: { root: path.join(import.meta.dirname, '../..') },
  transpilePackages: ['@fk/ui', '@fk/shared'],
  poweredByHeader: false,
  reactStrictMode: true,
  // Next's development access log prints the full URL. The API has its own
  // redacted logger; one-time account URLs must not appear in either log.
  logging: {
    incomingRequests: { ignore: [/^\/api(?:\/|\?|$)/, /^\/(?:activate|reset-password)(?:\?|$)/] },
  },
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      {
        source: '/app/attendance/:scanner(scan|staff-scan|pickup)',
        headers: [
          { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' },
        ],
      },
    ]
  },
  // In production Caddy routes /api/* to the API before it reaches Next.js.
  // This rewrite makes the same origin work in local development without Caddy.
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiInternalUrl}/api/:path*` }]
  },
}

export default config
