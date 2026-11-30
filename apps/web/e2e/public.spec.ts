import { expect, test } from './fixtures'

test('pages send a nonce-based Content-Security-Policy and security headers', async ({
  request,
}) => {
  const response = await request.get('/login')
  expect(response.status()).toBe(200)
  const headers = response.headers()
  const csp = headers['content-security-policy'] ?? ''
  expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/)
  expect(csp).toContain("frame-ancestors 'none'")
  expect(csp).not.toContain("'unsafe-eval'")
  expect(headers['x-content-type-options']).toBe('nosniff')
  expect(headers['x-frame-options']).toBe('DENY')
  expect(headers['x-powered-by']).toBeUndefined()
})

test('signed-out visitors are sent to sign-in with a return address', async ({ page }) => {
  await page.goto('/app/finance')
  await expect(page).toHaveURL(/\/login\?next=%2Fapp%2Ffinance/)
  await page.goto('/portal')
  await expect(page).toHaveURL(/\/login\?next=%2Fportal/)
})

test('an open redirect in "next" is ignored', async ({ page }) => {
  await page.goto('/login?next=//evil.example')
  await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible()
  await expect(page).toHaveURL(/localhost:3300\/login/)
})

test('the sign-in page is right-to-left Arabic', async ({ page }) => {
  await page.goto('/login')
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar')
})

test('a sign-in form never sends credentials in the URL when JavaScript is unavailable', async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false })
  const page = await context.newPage()
  try {
    await page.goto('http://localhost:3300/login')
    await page.locator('form').evaluate((form) => {
      const identifier = form.querySelector<HTMLInputElement>('input[autocomplete="username"]')!
      const password = form.querySelector<HTMLInputElement>(
        'input[autocomplete="current-password"]',
      )!
      identifier.disabled = password.disabled = false
      identifier.value = 'synthetic@example.invalid'
      password.value = 'Synthetic-only-credential'
    })
    const submitted = page.waitForRequest(
      (request) => request.isNavigationRequest() && request.method() === 'POST',
    )
    await expect(page.getByRole('button', { name: 'دخول', exact: true })).toBeDisabled()
    // Simulate the browser's native submit even if scripts fail after initial readiness.
    await page.locator('form').evaluate((form) => HTMLFormElement.prototype.submit.call(form))
    expect(new URL((await submitted).url()).search).toBe('')
  } finally {
    await context.close()
  }
})
