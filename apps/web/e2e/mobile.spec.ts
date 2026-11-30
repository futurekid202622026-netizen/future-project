import { expect, test } from './fixtures'
import { accounts, signIn } from './helpers'

test('staff screens use the bottom navigation on a phone', async ({ page }) => {
  await signIn(page, accounts.teacher, /\/app$/)
  const bottom = page.getByRole('navigation', { name: 'القائمة السريعة' })
  await expect(bottom).toBeVisible()
  await bottom.getByRole('link', { name: 'الطلاب' }).click()
  await expect(page).toHaveURL(/\/app\/students$/)
  // Lists turn into cards: no horizontal scrolling on a phone.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(1)
})

test('the parent portal fits a phone screen', async ({ page }) => {
  await signIn(page, accounts.parent, /\/portal$/)
  await page.locator('main a[href^="/portal/children/"]').first().click()
  await expect(page.getByRole('tab', { name: 'الحضور' })).toBeVisible()
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(1)
})

test('public navigation and visit form fit a phone screen', async ({ page }) => {
  await page.goto('/en')
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  await page
    .getByRole('navigation', { name: 'Menu' })
    .getByRole('link', { name: 'Contact us' })
    .click()
  await expect(page.getByRole('heading', { name: 'Contact us' })).toBeVisible()
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(1)
})
