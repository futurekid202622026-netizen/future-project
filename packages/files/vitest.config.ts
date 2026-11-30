import { defineConfig } from 'vitest/config'
import { coverageOptions } from '../../tools/qa/coverage-options.mjs'

export default defineConfig({
  test: { include: ['test/**/*.test.ts'], testTimeout: 20_000, coverage: coverageOptions },
})
