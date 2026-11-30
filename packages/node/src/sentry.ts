import * as Sentry from '@sentry/node'
import { sanitizeTelemetry } from './url-sanitizer'

/**
 * Initialises Sentry when SENTRY_DSN is set. Must run before other imports
 * (entry files are loaded with `node --import`).
 *
 * Sentry 11 collects user info, cookies, headers, request/response bodies,
 * DB query parameters, queue payloads and stack-frame variables by default.
 * All of that is switched off here: children's and guardians' data must never
 * leave the platform through error reports. Only a small header allow-list is kept.
 */
export function initSentry(service: string) {
  if (!process.env.SENTRY_DSN) return
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.APP_ENV ?? 'production',
    serverName: service,
    tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE ?? 0),
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: { request: { allow: ['user-agent', 'x-request-id'] }, response: false },
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
    },
    beforeSend(event) {
      // Belt and braces in case an integration attaches request data anyway.
      if (event.request) {
        delete event.request.cookies
        delete event.request.data
        delete event.request.query_string
        if (event.request.headers) {
          delete event.request.headers.authorization
          delete event.request.headers.cookie
        }
      }
      delete event.user
      return sanitizeTelemetry(event)
    },
    beforeSendTransaction: (event) => sanitizeTelemetry(event),
    beforeBreadcrumb: (breadcrumb) => sanitizeTelemetry(breadcrumb),
    beforeSendSpan: (span) => sanitizeTelemetry(span),
  })
}
