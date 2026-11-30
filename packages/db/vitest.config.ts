import { defineConfig } from 'vitest/config'
import { coverageOptions } from '../../tools/qa/coverage-options.mjs'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    coverage: coverageOptions,
    globalSetup: ['test/global-setup.ts'],
    setupFiles: ['test/setup-env.ts'],
    testTimeout: 30_000,
    hookTimeout: 120_000,
    // All files share one database; run them one at a time.
    fileParallelism: false,
  },
})
