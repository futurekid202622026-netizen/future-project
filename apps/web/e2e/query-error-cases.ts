import { expect, type Page, type Route } from '@playwright/test'

export const readFailures = [403, 500, 'offline'] as const
export type ReadFailure = (typeof readFailures)[number]

export async function failRead(route: Route, failure: ReadFailure) {
  if (failure === 'offline') return route.abort('internetdisconnected')
  await route.fulfill({
    status: failure,
    json: {
      error: {
        code: failure === 403 ? 'FORBIDDEN' : 'INTERNAL',
        message: 'Synthetic query acceptance failure',
      },
    },
  })
}

export async function expectReadFailure(page: Page, failure: ReadFailure) {
  const text =
    failure === 403
      ? 'ليست لديك صلاحية للقيام بذلك'
      : failure === 500
        ? 'حدث خطأ غير متوقع. حاول مرة أخرى'
        : 'تعذر الاتصال بالخادم. تحقق من الإنترنت'
  await expect(page.getByRole('alert').filter({ hasText: text }).first()).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).first(),
  ).toBeVisible()
}
