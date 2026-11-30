import { randomUUID } from 'node:crypto'
import { REQUEST_ID_HEADER, REQUEST_ID_PATTERN } from '@fk/shared'
import { maskSensitiveUrl } from '@fk/node'
import type { IncomingMessage, ServerResponse } from 'node:http'

/**
 * Reuses the caller's X-Request-Id (e.g. set by Caddy) when it is well-formed,
 * otherwise generates one. Echoed on the response for support/debugging.
 */
export function genRequestId(req: IncomingMessage, res: ServerResponse): string {
  const incoming = req.headers[REQUEST_ID_HEADER]
  const id =
    typeof incoming === 'string' && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID()
  res.setHeader(REQUEST_ID_HEADER, id)
  return id
}

/**
 * Bearer secrets that travel in URLs (contract share links, signed file links,
 * one-time links) must never reach the logs: they would let anyone who reads the
 * logs open the document. Other query values may contain contact details or
 * student search terms, so request logs retain the path without query values.
 */
export function maskUrl(url: string | undefined): string | undefined {
  if (!url) return url
  return maskSensitiveUrl(url).replace(/\?.*$/, '?[redacted]')
}
