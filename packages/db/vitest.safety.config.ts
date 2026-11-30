import { defineConfig } from 'vitest/config'

// These tests prove rejection before connecting; never load/reset a database.
export default defineConfig({ test: { include: ['test/test-target.test.ts'] } })
