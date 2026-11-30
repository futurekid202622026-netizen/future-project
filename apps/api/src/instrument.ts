import { initSentry } from '@fk/node'

// Loaded with `node --import` before anything else so Sentry can instrument
// Express and pg. Does nothing unless SENTRY_DSN is set.
initSentry('api')
