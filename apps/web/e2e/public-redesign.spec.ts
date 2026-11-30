import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import axe from 'axe-core'
import type { TestInfo } from '@playwright/test'
import { createDatabase, requireTestTargets, withTenant } from '../../../packages/db/src'
import { expect, test, type Page } from './fixtures'
import { accounts } from './helpers'

async function capturePublicPage(page: Page, testInfo: TestInfo, name: string) {
  await page.evaluate(() => document.fonts.ready)
  const images = page.locator('.public-site img:visible')
  for (const image of await images.all()) {
    await image.scrollIntoViewIfNeeded()
    await expect
      .poll(() =>
        image.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0),
      )
      .toBe(true)
  }
  await page.evaluate(() => window.scrollTo(0, 0))
  const path = testInfo.outputPath(`${name}.png`)
  await page.screenshot({ path, fullPage: true, animations: 'disabled' })
  await testInfo.attach(name, { path, contentType: 'image/png' })
}

async function expectNoOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
}

async function expectPublicAccessibility(page: Page) {
  await page.evaluate(axe.source)
  const violations = await page.evaluate(async () => {
    const result = await (window as unknown as { axe: typeof axe }).axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
    })
    return result.violations
      .filter((item) => item.impact === 'serious' || item.impact === 'critical')
      .map((item) => ({ id: item.id, targets: item.nodes.map((node) => node.target) }))
  })
  expect(violations).toEqual([])
}

test('a family can explore a program and switch language without losing its page', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 960 })
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
  await expect(page.locator('main a[href="/visit"]').first()).toBeVisible()
  await expectNoOverflow(page)
  await capturePublicPage(page, testInfo, 'public-home-ar-desktop-1440')
  await expectPublicAccessibility(page)
  await page.locator('#site-navigation').getByRole('link', { name: 'البرامج', exact: true }).click()
  await expect(page).toHaveURL(/\/programs$/)
  await page.locator('main a[href^="/programs/"]').first().click()
  const programPath = new URL(page.url()).pathname
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.locator('a[hreflang="en"]').click()
  await expect(page).toHaveURL(new RegExp(`/en${programPath}$`))
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
  await expect(page.locator('main a[href="/en/visit"]').first()).toBeVisible()
  await capturePublicPage(page, testInfo, 'public-program-en-desktop-1440')
  await page.locator('a[hreflang="ar"]').click()
  await expect(page).toHaveURL(new RegExp(`${programPath}$`))
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  expect(errors).toEqual([])
})

test('the narrow mobile navigation and visit form work in Arabic and English', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 320, height: 820 })
  await page.goto('/')
  await expectNoOverflow(page)
  await capturePublicPage(page, testInfo, 'public-home-ar-mobile-320')
  const menu = page.getByRole('button', { name: 'القائمة', exact: true })
  await menu.click()
  await expect(menu).toHaveAttribute('aria-expanded', 'true')
  await expectNoOverflow(page)
  await page.locator('#site-navigation').getByRole('link', { name: 'البرامج', exact: true }).click()
  await expect(page).toHaveURL(/\/programs$/)
  await expect(menu).toHaveAttribute('aria-expanded', 'false')
  await expectNoOverflow(page)
  await page.locator('a[hreflang="en"]').click()
  await expect(page).toHaveURL(/\/en\/programs$/)
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
  const englishMenu = page.getByRole('button', { name: 'Menu', exact: true })
  await englishMenu.click()
  await page.keyboard.press('Escape')
  await expect(englishMenu).toHaveAttribute('aria-expanded', 'false')
  await expect(englishMenu).toBeFocused()
  await page.goto('/en/visit')
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
  await expect(page.getByLabel('Request type')).toHaveCount(0)
  await expect(page.getByLabel('Name', { exact: true })).toBeVisible()
  await expectNoOverflow(page)
  await expectPublicAccessibility(page)
  await capturePublicPage(page, testInfo, 'public-visit-en-mobile-320')
  await page.locator('a[hreflang="ar"]').click()
  await expect(page).toHaveURL(/\/visit$/)
  await expect(page.getByLabel('نوع الطلب')).toHaveCount(0)
  await expect(page.getByLabel('الاسم', { exact: true })).toBeVisible()
  await expectNoOverflow(page)
})

test('a visit needs consent and contact details, waits for the server and persists once', async ({
  page,
}) => {
  const tag = Date.now().toString(36)
  const name = `قبول زيارة الموقع ${tag}`
  const email = `public-visit-${tag}@example.test`
  let posted = 0
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/public/enquiries' && request.method() === 'POST')
      posted += 1
  })
  await page.goto('/visit')
  const send = page.getByRole('button', { name: 'إرسال طلب الزيارة', exact: true })
  await expect(page.getByLabel('نوع الطلب')).toHaveCount(0)
  await page.getByLabel('الاسم', { exact: true }).fill(name)
  await page.getByRole('checkbox').check()
  await send.click()
  await expect(page.getByRole('alert')).toContainText('أدخل الاسم ووسيلة تواصل واحدة على الأقل.')
  expect(posted).toBe(0)
  await page.getByLabel('البريد الإلكتروني', { exact: true }).fill(email)
  await page.getByRole('checkbox').uncheck()
  await send.click()
  expect(
    await page
      .getByRole('checkbox')
      .evaluate((input: HTMLInputElement) => input.validity.valueMissing),
  ).toBe(true)
  expect(posted).toBe(0)
  await page.getByRole('checkbox').check()
  let release!: () => void
  const holdRequest = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/public/enquiries', async (route) => {
    await holdRequest
    await route.continue()
  })
  const sent = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/public/enquiries' &&
      response.request().method() === 'POST',
  )
  try {
    await send.click()
    await expect(send).toBeDisabled()
    await expect(page.getByText('تم استلام طلبك. سيتواصل معك فريق الأكاديمية.')).toHaveCount(0)
  } finally {
    release()
  }
  const response = await sent
  expect(response.status()).toBe(202)
  expect(response.request().postDataJSON()).toMatchObject({
    kind: 'visit',
    locale: 'ar',
    name,
    email,
    consent: true,
    website: '',
  })
  await expect(page.getByRole('status')).toContainText(
    'تم استلام طلبك. سيتواصل معك فريق الأكاديمية.',
  )
  expect(posted).toBe(1)

  // Read only the uniquely named request in the same disposable E2E organization.
  const envFile = new URL('../../api/.env.local', import.meta.url)
  const target = requireTestTargets(
    {
      ...(existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {}),
      ...process.env,
    },
    'e2e',
  )
  const db = createDatabase({
    connectionString: target.database,
    applicationName: 'public-redesign-acceptance',
    max: 1,
  })
  try {
    const rows = await withTenant(
      db,
      {
        orgId: accounts.organizationId,
        userId: null,
        role: 'super_admin',
        branchIds: [],
        classIds: [],
        studentIds: [],
      },
      async (tx) =>
        (
          await tx.query(
            'SELECT kind, locale, email, status, consent_at IS NOT NULL AS consented FROM site_enquiries WHERE name=$1 AND email=$2',
            [name, email],
          )
        ).rows,
      { readOnly: true },
    )
    expect(rows).toEqual([{ kind: 'visit', locale: 'ar', email, status: 'new', consented: true }])
  } finally {
    await db.close()
  }
})

test('a failed visit keeps entered details and announces a retryable error', async ({ page }) => {
  await page.goto('/en/visit')
  await page.route('**/api/public/enquiries', (route) =>
    route.fulfill({
      status: 503,
      json: { error: { code: 'UNAVAILABLE', message: 'Unavailable' } },
    }),
  )
  await page.getByLabel('Name', { exact: true }).fill('Visit retry acceptance')
  await page.getByLabel('Phone number', { exact: true }).fill('01012345678')
  await page.getByLabel('Visit notes (optional)').fill('Please contact me in the afternoon.')
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Send visit request', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('We could not send your request.')
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Visit retry acceptance')
  await expect(page.getByLabel('Phone number', { exact: true })).toHaveValue('01012345678')
  await expect(page.getByLabel('Visit notes (optional)')).toHaveValue(
    'Please contact me in the afternoon.',
  )
  await expect(page.getByRole('checkbox')).toBeChecked()
  await expect(page.getByRole('button', { name: 'Send visit request', exact: true })).toBeEnabled()
  await expect(
    page.getByText('Your request has been received. The academy team will contact you.'),
  ).toHaveCount(0)
})
