/** Used by request logs and every telemetry surface, including nested exception messages. */
export function maskSensitiveUrl(value: string): string {
  return value
    .replace(/(\/(?:api\/)?public\/contracts\/)[^\s/?#"'<>]+/gi, '$1[redacted]')
    .replace(
      /(https?:\/\/[^\s?#"'<>]+|\/(?:api|activate|reset-password)[^\s?#"'<>]*)\?[^\s"'<>]*/gi,
      '$1?[redacted]',
    )
}

export function sanitizeTelemetry<T>(value: T): T {
  const bearerValues = new Set<string>()
  const collect = (item: unknown): void => {
    if (typeof item === 'string') {
      for (const match of item.matchAll(/\/(?:api\/)?public\/contracts\/([^\s/?#"'<>]+)/gi))
        bearerValues.add(match[1]!)
    } else if (Array.isArray(item)) item.forEach(collect)
    else if (item && typeof item === 'object') Object.values(item).forEach(collect)
  }
  collect(value)
  const scrub = (item: unknown): unknown => {
    if (typeof item === 'string') {
      let masked = maskSensitiveUrl(item)
      for (const token of bearerValues) masked = masked.replaceAll(token, '[redacted]')
      return masked
    }
    if (Array.isArray(item)) return item.map(scrub)
    if (item && typeof item === 'object') {
      return Object.fromEntries(
        Object.entries(item).map(([key, nested]) => [
          key,
          /^(?:authorization|cookie|password|secret|token|access_token|refresh_token)$/i.test(key)
            ? '[redacted]'
            : scrub(nested),
        ]),
      )
    }
    return item
  }
  return scrub(value) as T
}
