import { expect, test } from './fixtures'
import { accounts, signIn } from './helpers'
import { expectReadFailure, failRead, readFailures } from './query-error-cases'

const classRead = /\/api\/classes(?:\?|$)/

for (const failure of readFailures) {
  test(`attendance class lookup ${failure} stays an error and Retry restores the editor`, async ({
    page,
  }) => {
    await signIn(page, accounts.teacher, /\/app$/)
    await page.route(classRead, (route) => failRead(route, failure))
    await page.goto('/app/attendance')
    await expectReadFailure(page, failure)
    await expect(page.getByText('لا توجد فصول متاحة لك', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'حفظ الحضور', exact: true })).toHaveCount(0)
    await page.unroute(classRead)
    await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click()
    await expect(page.getByRole('button', { name: 'حاضر', exact: true }).first()).toBeVisible()
  })

  test(`class list ${failure} never shows a false empty state and Retry recovers`, async ({
    page,
  }) => {
    await signIn(page, accounts.teacher, /\/app$/)
    await page.route(classRead, (route) => failRead(route, failure))
    await page.goto('/app/classes')
    await expectReadFailure(page, failure)
    await expect(page.getByText('لا توجد فصول بعد', { exact: true })).toHaveCount(0)
    await page.unroute(classRead)
    await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click()
    await expect(page.locator('main').getByRole('heading', { level: 2 }).first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'إعادة المحاولة', exact: true })).toHaveCount(0)
  })

  test(`own salary ${failure} never looks empty and Retry resumes the real read`, async ({
    page,
  }) => {
    await signIn(page, accounts.teacher, /\/app$/)
    const salaryRead = '**/api/payroll/mine?*'
    await page.route(salaryRead, (route) => failRead(route, failure))
    await page.goto('/app/account')
    await expectReadFailure(page, failure)
    await expect(page.getByText('لا توجد كشوف بعد.', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'كشوف أقدم', exact: true })).toHaveCount(0)
    await page.unroute(salaryRead)
    const recovered = page.waitForResponse(
      (response) => response.url().includes('/api/payroll/mine?') && response.status() === 200,
    )
    await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click()
    await recovered
    await expect(page.getByRole('button', { name: 'إعادة المحاولة', exact: true })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'كشوف راتبي', exact: true })).toBeVisible()
  })
}

test('a salary Retry paused by actual offline mode stays explicit and resumes after reconnect', async ({
  page,
}) => {
  await signIn(page, accounts.teacher, /\/app$/)
  const matcher = '**/api/payroll/mine?*'
  let failed = true
  let requests = 0
  await page.route(matcher, (route) => {
    requests++
    return failed ? failRead(route, 500) : route.continue()
  })
  try {
    await page.goto('/app/account')
    await expectReadFailure(page, 500)
    await page.context().setOffline(true)
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false)
    const before = requests
    await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click()
    await expectReadFailure(page, 'offline')
    await expect(page.getByText('لا توجد كشوف بعد.', { exact: true })).toHaveCount(0)
    expect(requests).toBe(before)
    failed = false
    const restored = page.waitForResponse(
      (response) => response.url().includes('/api/payroll/mine?') && response.status() === 200,
    )
    await page.context().setOffline(false)
    await restored
    await expect(page.getByRole('button', { name: 'إعادة المحاولة', exact: true })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'كشوف راتبي', exact: true })).toBeVisible()
  } finally {
    await page.context().setOffline(false)
    await page.unroute(matcher)
  }
})
