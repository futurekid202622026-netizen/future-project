import { expect, test } from './fixtures'

test('public website is bilingual, accessible and has working program pages', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar')
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
  await page.locator('a[hreflang="en"]').click()
  await expect(page).toHaveURL(/\/en$/)
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
  await page.getByRole('link', { name: 'Programs', exact: true }).first().click()
  await expect(page.getByRole('heading', { name: 'Programs', exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Explore more' }).first().click()
  await expect(page).toHaveURL(/\/en\/programs\//)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  expect(errors).toEqual([])
})

test('contact, visit and newsletter requests receive a persistent acknowledgement', async ({
  page,
  request,
}) => {
  await page.goto('/en/contact')
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Website browser test')
  await page.getByLabel('Email address', { exact: true }).fill(`contact-${Date.now()}@example.test`)
  await page
    .getByRole('textbox', { name: 'Your message', exact: true })
    .fill('Please tell me about the nursery program.')
  await page.getByRole('checkbox').check()
  const sent = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/public/enquiries') && response.request().method() === 'POST',
  )
  await page.getByRole('button', { name: 'Send request', exact: true }).click()
  expect((await sent).status()).toBe(202)
  await expect(
    page.getByText('Your request has been received. The academy team will contact you.'),
  ).toBeVisible()
  await page.goto('/en/visit')
  await expect(page.getByLabel('Request type')).toHaveCount(0)
  await expect(page.getByLabel('Visit notes (optional)')).not.toHaveAttribute('required')
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Visit browser test')
  await page.getByLabel('Phone number', { exact: true }).fill('01012345678')
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Send visit request', exact: true }).click()
  await expect(
    page.getByText('Your request has been received. The academy team will contact you.'),
  ).toBeVisible()
  await page.goto('/en')
  await page.getByLabel('Email address').fill(`news-${Date.now()}@example.test`)
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Request subscription' }).click()
  await expect(
    page.getByText('Your subscription request has been recorded. Thank you for your interest.'),
  ).toBeVisible()
  const sitemap = await request.get('/sitemap.xml')
  expect(sitemap.status()).toBe(200)
  expect(await sitemap.text()).toContain('/en/programs/play-group')
  expect((await request.get('/en/programs/does-not-exist')).status()).toBe(404)
})

test('an unavailable API does not falsely report a successful enquiry', async ({ page }) => {
  await page.goto('/en/contact')
  await page.route('**/api/public/enquiries', (route) =>
    route.fulfill({
      status: 503,
      json: { error: { code: 'UNAVAILABLE', message: 'Unavailable' } },
    }),
  )
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Failed request test')
  await page.getByLabel('Phone number', { exact: true }).fill('01012345678')
  await page.getByLabel('Your message').fill('Test failure handling')
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Send request' }).click()
  await expect(
    page.getByRole('alert').filter({ hasText: 'We could not send your request.' }),
  ).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(
    'Failed request test',
  )
})
