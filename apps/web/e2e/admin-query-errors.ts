import { expect, type Page, type Request } from '@playwright/test'
import { expectReadFailure, failRead, type ReadFailure } from './query-error-cases'

/** Read-only fault fixtures; invoke within the existing administrator session. */
export async function adminQueryErrors(page: Page, failure: ReadFailure) {
  let writes = 0
  const observe = (request: Request) => {
    if (
      request.method() !== 'GET' &&
      /\/api\/(?:attendance|classes|lms|users)(?:\/|\?|$)/.test(request.url())
    )
      writes++
  }
  page.on('request', observe)
  try {
    for (const matcher of ['**/api/attendance/staff?*', '**/api/users?*']) {
      await page.route(matcher, (route) => failRead(route, failure))
      try {
        await page.goto('/app/attendance')
        await page.getByRole('tab', { name: 'الموظفون', exact: true }).click()
        await expectReadFailure(page, failure)
        await expect(page.getByRole('button', { name: 'حفظ', exact: true })).toHaveCount(0)
        await expect(
          page.getByText('لا يوجد معلمون أو محاسبون في هذا الفرع', { exact: true }),
        ).toHaveCount(0)
        await page.unroute(matcher)
        await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click()
        await expect(page.getByRole('button', { name: 'حفظ', exact: true })).toBeVisible()
      } finally {
        await page.unroute(matcher)
      }
    }

    const teachers = '**/api/teachers?*'
    await page.route(teachers, (route) => failRead(route, failure))
    try {
      await page.goto('/app/classes')
      await page.getByRole('button', { name: 'تعديل', exact: true }).first().click()
      const dialog = page.getByRole('dialog', { name: /^تعديل/ })
      await expectReadFailure(page, failure)
      await expect(dialog.getByText('لا يوجد معلمون في هذا الفرع.', { exact: true })).toHaveCount(0)
      await expect(dialog.getByRole('button', { name: 'حفظ', exact: true })).toBeDisabled()
      await page.unroute(teachers)
      await dialog.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click()
      await expect(dialog.getByRole('checkbox').first()).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
    } finally {
      await page.unroute(teachers)
    }

    const classRead = /\/api\/classes(?:\?|$)/
    const subjects = '**/api/lms/classes/*/subjects'
    const subjectId = '00000000-0000-4000-8000-000000006006'
    const lessons = `**/api/lms/subjects/${subjectId}/lessons`
    for (const target of ['classes', 'subjects', 'lessons'] as const) {
      let failed = true
      if (target === 'classes') await page.route(classRead, (route) => failRead(route, failure))
      await page.route(subjects, (route) => {
        if (target === 'subjects' && failed) return failRead(route, failure)
        return route.fulfill({
          json: {
            items: [
              {
                id: subjectId,
                classId: new URL(route.request().url()).pathname.split('/')[4],
                branchId: '00000000-0000-4000-8000-000000006007',
                name: 'مادة مصفوفة أخطاء القراءة',
                sortOrder: 0,
                lessonCount: 0,
                publishedCount: 0,
              },
            ],
          },
        })
      })
      await page.route(lessons, (route) =>
        target === 'lessons' && failed
          ? failRead(route, failure)
          : route.fulfill({ json: { items: [] } }),
      )
      try {
        await page.goto('/app/lms')
        await expectReadFailure(page, failure)
        for (const text of [
          'لا توجد فصول متاحة لك',
          'لا توجد مواد بعد.',
          'أضف مادة لتبدأ',
          'لا توجد دروس في هذه المادة بعد',
        ]) {
          await expect(page.getByText(text, { exact: true })).toHaveCount(0)
        }
        if (target === 'subjects')
          await expect(page.getByRole('button', { name: 'مادة', exact: true })).toBeDisabled()
        if (target === 'lessons')
          await expect(page.getByRole('button', { name: 'درس جديد', exact: true })).toBeDisabled()
        failed = false
        if (target === 'classes') await page.unroute(classRead)
        await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click()
        await expect(
          page.getByRole('heading', { name: 'مادة مصفوفة أخطاء القراءة', exact: true }),
        ).toBeVisible()
        await expect(
          page.getByText('لا توجد دروس في هذه المادة بعد', { exact: true }),
        ).toBeVisible()
      } finally {
        if (target === 'classes') await page.unroute(classRead)
        await page.unroute(subjects)
        await page.unroute(lessons)
      }
    }
    expect(writes).toBe(0)
  } finally {
    page.off('request', observe)
  }
}
