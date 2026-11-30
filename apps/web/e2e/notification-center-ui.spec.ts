import { test, expect } from './fixtures'
import { accounts, signIn } from './helpers'

for (const theme of ['light', 'dark'] as const) {
  test(`explicit HTTP notification fixtures remain usable at320px in ${theme} and hide cached data after access loss`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 320, height: 900 })
    await page.emulateMedia({ colorScheme: theme })
    await page.addInitScript((mode) => localStorage.setItem('fk.theme', mode), theme)
    let denied = false,
      read = false
    const item = {
      id: '11111111-1111-4111-8111-111111111111',
      entityId: '22222222-2222-4222-8222-222222222222',
      studentId: '33333333-3333-4333-8333-333333333333',
      kind: 'invoice_reminder',
      createdAt: '2026-10-30T08:00:00Z',
      readAt: null,
      studentName: 'اسم متعلم طويل لاختبار التفاف النص في الإشعارات',
      title: 'استحقاق مالي',
      dueAt: '2026-11-02',
      outstandingMinor: '175000',
      currency: 'EGP',
      stage: 'before',
    }
    await page.route('**/api/notifications**', async (route) => {
      const url = new URL(route.request().url()),
        path = url.pathname
      if (denied) {
        await route.fulfill({
          status: 403,
          json: { error: { code: 'FORBIDDEN', message: 'Access withdrawn' } },
        })
        return
      }
      if (path.endsWith('/preferences')) {
        await route.fulfill({
          json: {
            siteRequests: true,
            homework: true,
            billing: true,
            meetings: true,
            registrations: true,
            announcements: true,
            timetable: true,
            attendance: true,
            evaluations: true,
        pickup: true,
          },
        })
        return
      }
      if (route.request().method() === 'POST') {
        read = true
        await route.fulfill({ status: 204 })
        return
      }
      await route.fulfill({
        json: {
          items:
            read && url.searchParams.get('unread') === 'true'
              ? []
              : [{ ...item, readAt: read ? '2026-10-30T09:00:00Z' : null }],
          unreadCount: read ? 0 : 1,
          nextCursor: null,
        },
      })
    })
    await signIn(page, accounts.parent, /\/portal$/)
    await page.goto('/portal/notifications')
    await expect(page.getByText(item.studentName)).toBeVisible()
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1)
    await page.screenshot({
      path: info.outputPath(`notification-fixture-${theme}-320.png`),
      fullPage: true,
    })
    await page.getByLabel('غير المقروء فقط').check()
    await page.getByRole('button', { name: 'تعليم الكل كمقروء' }).click()
    await expect(page.getByRole('button', { name: 'الإشعارات', exact: true })).toBeVisible()
    await expect(page.getByText(item.studentName)).toHaveCount(0)
    await page.getByRole('button', { name: 'الإشعارات', exact: true }).click()
    await page
      .getByRole('dialog', { name: 'الإشعارات' })
      .getByRole('button', { name: 'تفاصيل الاستحقاق' })
      .click()
    await expect(page).toHaveURL(/\?focus=/)
    await expect(page.getByText(item.studentName)).toBeVisible()
    denied = true
    await expect(page.getByText(item.studentName)).toHaveCount(0, { timeout: 12000 })
    await expect(page.getByText(/غير مسموح|صلاحية|Access withdrawn/).first()).toBeVisible()
  })
}
