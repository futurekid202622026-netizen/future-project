// Lighthouse CI on the production build (see e2e/serve.mjs). Signed-in screens
// need a session, so audit the bilingual public website and the account entry
// points, which share the forms, fields, buttons and theme used across the app.
module.exports = {
  ci: {
    collect: {
      startServerCommand: 'node e2e/serve.mjs',
      startServerReadyPattern: 'fk-e2e-ready',
      startServerReadyTimeout: 120000,
      url: [
        'http://localhost:3300/',
        'http://localhost:3300/en',
        'http://localhost:3300/en/contact',
        'http://localhost:3300/programs',
        'http://localhost:3300/login',
        'http://localhost:3300/forgot-password',
        'http://localhost:3300/activate',
      ],
      numberOfRuns: 1,
      settings: {
        preset: 'desktop',
        // Headless Chrome in CI; locally CHROME_PATH may point to Edge.
        // LHCI already supplies --headless=new. Repeating it is merged into the
        // invalid value "new,new" by its CLI parser on current Edge.
        chromeFlags: '--no-sandbox',
        // Edge on Windows writes DevToolsActivePort but omits the stderr line
        // chrome-launcher uses for port discovery. An explicit port avoids it.
        ...(process.platform === 'win32' ? { port: 9333 } : {}),
      },
    },
    assert: {
      assertions: {
        'categories:accessibility': ['error', { minScore: 0.95 }],
        'categories:best-practices': ['error', { minScore: 0.95 }],
        'categories:performance': ['warn', { minScore: 0.85 }],
        'errors-in-console': 'error',
      },
    },
    upload: { target: 'filesystem', outputDir: '../../.lighthouseci' },
  },
}
