import type { LearnerIdentityDetail } from '@fk/shared'
import { expect, type Page, type Route } from './fixtures'
import {
  fixtureLearners,
  independentLearner,
  learnerBranch,
  learnerId,
} from './learner-identity-ui-fixtures'

export const admissionClass = '00000000-0000-4000-8000-00000000fc05'
export const admittedLearner: LearnerIdentityDetail = {
  ...independentLearner,
  nurseryEnrollment: {
    id: learnerId,
    branchId: learnerBranch,
    branchName: 'فرع قيد الحضانة التجريبي',
    classId: admissionClass,
    className: 'فصل التسجيل التجريبي',
    status: 'active',
    enrollmentDate: '2026-10-13',
    withdrawnOn: null,
    deletedAt: null,
  },
}

type Handler = (route: Route, url: URL) => Promise<void>

export async function fixtureAdmission(
  page: Page,
  options: {
    actor?: 'admin' | 'readonly' | 'teacher' | 'manager' | 'custom'
    grant?: boolean
    classGrant?: boolean
    detail?: Handler
    classes?: Handler
    write?: Handler
  } = {},
) {
  return fixtureLearners(page, {
    actor: options.actor,
    admissionGrant: options.grant !== false,
    classGrant: options.classGrant,
    detail: options.detail,
    write: options.write,
    classes: (route, url) => {
      if ([...url.searchParams.keys()].some((key) => !['q', 'status', 'branchId'].includes(key)))
        return route.fulfill({
          status: 400,
          json: { error: { code: 'VALIDATION_FAILED', message: 'Invalid class query' } },
        })
      return (
        options.classes ??
        ((route, url) =>
          route.fulfill({
            json: {
              items:
                url.searchParams.get('branchId') === learnerBranch
                  ? [
                      {
                        id: admissionClass,
                        name: 'فصل التسجيل التجريبي',
                        branchId: learnerBranch,
                        status: 'active',
                      },
                    ]
                  : [],
            },
          }))
      )(route, url)
    },
  })
}

/** Complete the existing nursery application without any canonical identity inputs. */
export async function fillAdmission(
  page: Page,
  options: { extras?: boolean; noClass?: boolean } = {},
) {
  const form = page.locator('main form')
  await form.getByRole('combobox', { name: 'فرع الحضانة', exact: true }).selectOption(learnerBranch)
  if (!options.noClass)
    await form.getByRole('combobox', { name: 'الفصل', exact: true }).selectOption(admissionClass)
  await form.getByLabel('تاريخ الالتحاق', { exact: true }).fill('2026-10-13')
  const guardian = form.getByRole('group', { name: 'ولي أمر 1', exact: true })
  await guardian
    .getByRole('textbox', { name: 'الاسم', exact: true })
    .fill('ولي أمر قيد المتعلم التجريبي')
  await guardian.getByRole('textbox', { name: 'رقم الهاتف', exact: true }).fill('01012345678')
  await form
    .getByRole('group', { name: 'ولي أمر 2', exact: true })
    .getByRole('button', { name: 'حذف', exact: true })
    .click()
  await form.getByLabel('الاشتراك الشهري (ج.م)', { exact: true }).fill('1750.25')
  if (options.extras) {
    await guardian
      .getByRole('textbox', { name: 'البريد الإلكتروني', exact: true })
      .fill('admission-guardian@example.test')
    await guardian.getByRole('textbox', { name: 'الوظيفة', exact: true }).fill('وظيفة تجريبية')
    await guardian.getByRole('textbox', { name: 'المؤهل', exact: true }).fill('مؤهل تجريبي')
    await guardian.getByRole('textbox', { name: 'الرقم القومي', exact: true }).fill('IDTEST123456')
    await form.getByLabel('هل يعاني من أي مرض؟', { exact: true }).fill('معلومة صحية مصطنعة')
    await form.getByLabel('هل لديه حساسية؟', { exact: true }).fill('حساسية مصطنعة')
    await form.getByLabel('ملاحظات أخرى', { exact: true }).fill('ملاحظة تسجيل مصطنعة')
    await form.getByLabel('الفترة', { exact: true }).selectOption('morning')
    await form.getByLabel('توصيل الطفل', { exact: true }).selectOption('guardian')
    await form.getByLabel('طريقة دفع رسوم الالتحاق', { exact: true }).selectOption('cash')
    await form.getByLabel('تم استلام شهادة الميلاد', { exact: true }).check()
    await form.getByLabel('استلم الزي', { exact: true }).check()
    await form.getByLabel('استلم الكتب', { exact: true }).check()
    const pickupSection = form
      .getByRole('heading', { name: 'أشخاص آخرون مسموح لهم بالاستلام', exact: true })
      .locator('..')
      .locator('..')
    await pickupSection.getByRole('button', { name: 'إضافة', exact: true }).click()
    await form.locator('input[name="pickups.0.name"]').fill('مستلم مصطنع')
    await form.locator('input[name="pickups.0.relation"]').fill('الخالة')
    await form.locator('input[name="pickups.0.phone"]').fill('01011112222')
  }
  await form.getByLabel('ولي الأمر اطلع على التعليمات ووافق عليها', { exact: true }).check()
  await expect(page.getByRole('button', { name: 'حفظ التسجيل', exact: true })).toBeEnabled()
}
