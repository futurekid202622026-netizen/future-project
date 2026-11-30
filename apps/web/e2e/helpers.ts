import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, type Page } from '@playwright/test'
import { Secret, TOTP } from 'otpauth'

type Accounts = {
  password: string
  admin: string
  teacher: string
  accountant: string
  parent: string
  parent2: string
  organizationId: string
}

/** Written by `pnpm --filter @fk/api e2e:prepare` (git-ignored). */
export const accounts: Accounts = JSON.parse(
  readFileSync(path.join(import.meta.dirname, '.auth/accounts.json'), 'utf8'),
) as Accounts

export function totp(secret: string): string {
  return new TOTP({
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: Secret.fromBase32(secret),
  }).generate()
}

/** First sign-in step (identifier + password). */
export async function enterPassword(page: Page, identifier: string, next?: string) {
  await page.goto(next ? `/login?next=${encodeURIComponent(next)}` : '/login')
  await expect(page.getByRole('button', { name: 'دخول', exact: true })).toBeEnabled()
  await page.getByLabel('البريد الإلكتروني أو رقم الهاتف').fill(identifier)
  await page.locator('input[autocomplete="current-password"]').fill(accounts.password)
  await page.getByRole('button', { name: 'دخول' }).click()
}

/** Signs in an account without two-step verification and waits for its home page. */
export async function signIn(page: Page, identifier: string, home: RegExp) {
  await enterPassword(page, identifier)
  await expect(page).toHaveURL(home)
}

export async function expectToast(page: Page, text: string | RegExp) {
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: text }).first()).toBeVisible()
}
