import { defineConfig } from 'vitest/config'
import { coverageOptions } from '../../tools/qa/coverage-options.mjs'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    coverage: coverageOptions,
    setupFiles: ['test/setup.ts'],
    testTimeout: 20_000,
  },
})
