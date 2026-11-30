import { defineConfig, devices } from '@playwright/test'

/**
 * Browser tests against a production build of the web app and the real API,
 * on their own ports and their own database (`futurekid_e2e`, reset by
 * `pnpm --filter @fk/api e2e:prepare`), so they never touch local demo data.
 * e2e/serve.mjs starts both servers; CI builds beforehand, locally it builds first.
 */

const ci = Boolean(process.env.CI)
// Locally use the Edge that ships with Windows; CI installs Playwright's Chromium.
const channel = ci ? undefined : 'msedge'

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: ci ? 1 : 0,
  forbidOnly: ci,
  reporter: ci ? [['list'], ['html', { open: 'never' }]] : 'list',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: 'http://localhost:3300',
    locale: 'ar-EG',
    timezoneId: 'Africa/Cairo',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      testIgnore: /mobile\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], channel },
    },
    {
      name: 'mobile',
      testMatch: /mobile\.spec\.ts/,
      use: { ...devices['Pixel 7'], channel },
    },
    ...(ci || process.env.E2E_WEBKIT === '1'
      ? [
          {
            name: 'webkit',
            testMatch: /(?:audit-(?:regressions|query-errors)|finance-workflow)\.spec\.ts/,
            use: { ...devices['Desktop Safari'] },
          },
        ]
      : []),
  ],
  webServer: {
    command: ci ? 'node e2e/serve.mjs' : 'node e2e/serve.mjs --build',
    // Through the web server to the API: ready only when both answer.
    url: 'http://localhost:3300/api/health/ready',
    reuseExistingServer: false,
    timeout: 300_000,
    stdout: 'pipe',
  },
})
