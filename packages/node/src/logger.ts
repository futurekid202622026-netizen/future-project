import { pino, type DestinationStream, type Logger } from 'pino'

/** Structured JSON logs. Credentials and tokens are always redacted. */
export function createLogger(
  level: string,
  service: string,
  /** Where to write (default stdout); tests pass a capturing stream. */
  destination?: DestinationStream,
): Logger {
  const options = {
    level,
    base: { service },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers.referer',
        'req.headers.referrer',
        'req.query',
        'req.params.token',
        'res.headers["set-cookie"]',
        '*.password',
        '*.passwordHash',
        '*.temporaryPassword',
        'temporaryPassword',
        'req.body.temporaryPassword',
        '*.token',
        '*.refreshToken',
        '*.accessToken',
      ],
      censor: '[redacted]',
    },
  }
  return destination ? pino(options, destination) : pino(options)
}
