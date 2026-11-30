import type { EducationStage } from '@fk/shared'
import { expect, type Page, type Request, type Response, type Route } from './fixtures'
import { expectFinancialAccessibility } from './finance-accessibility'
import { stageScreenshot } from './education-stage-fixtures'
import { expectToast } from './helpers'

type ClassResult = {
  id: string
  name: string
  stageId: string | null
  stageName: string | null
  stageStatus: 'active' | 'inactive' | null
  stageAgeMin: number | null
  stageAgeMax: number | null
  ageMin: number
  ageMax: number
}

function mutation(page: Page, path: string, method: string): Promise<Response> {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `/api${path}` && response.request().method() === method,
  )
}

/** Only catalog list failures are fixtures; administrator identity and fresh stage details stay real. */
async function catalogDraftGuards(page: Page, stage: EducationStage) {
  const catalog = page.getByRole('dialog', { name: 'إدارة المراحل التعليمية', exact: true })
  const editorName = `تعديل المرحلة: ${stage.name}`
  const editor = page.getByRole('dialog', { name: editorName, exact: true })
  const listMatcher = /\/api\/education-stages(?:\?|$)/
  const writes: Request[] = []
  let failure: 503 | 403 | null = null
  const trackWrites = (request: Request) => {
    if (
      new URL(request.url()).pathname.startsWith('/api/education-stages') &&
      request.method() !== 'GET'
    )
      writes.push(request)
  }
  const listHandler = async (route: Route) => {
    if (route.request().method() !== 'GET' || failure === null) return route.continue()
    return route.fulfill({
      status: failure,
      json: { error: { code: failure === 403 ? 'FORBIDDEN' : 'UNAVAILABLE' } },
    })
  }
  const listResponse = (status: number) =>
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/education-stages' &&
        response.request().method() === 'GET' &&
        response.status() === status,
    )
  const openFreshEditor = async () => {
    const detail = mutation(page, `/education-stages/${stage.id}`, 'GET')
    await catalog.getByRole('button', { name: `تعديل ${stage.name}`, exact: true }).click()
    const result = await detail
    expect(result.status()).toBe(200)
    expect((await result.json()) as EducationStage).toMatchObject({
      id: stage.id,
      name: stage.name,
      revision: stage.revision,
    })
    await expect(editor).toBeVisible()
  }
  const revalidateOnReconnect = async (status: number) => {
    // Stage queries deliberately inherit refetchOnWindowFocus:false and refresh on reconnect.
    await page.evaluate(() => window.dispatchEvent(new Event('offline')))
    await expect(editor.getByRole('button', { name: 'حفظ المرحلة', exact: true })).toBeDisabled()
    const response = listResponse(status)
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await response
  }
  page.on('request', trackWrites)
  await page.route(listMatcher, listHandler)
  try {
    await openFreshEditor()
    const unsaved = `${stage.name} مسودة محفوظة`
    const name = editor.getByRole('textbox', { name: 'اسم المرحلة', exact: true })
    await name.fill(unsaved)
    failure = 503
    await revalidateOnReconnect(503)
    await expect(editor).toBeVisible()
    await expect(name).toHaveValue(unsaved)
    await expect(editor.getByRole('button', { name: 'حفظ المرحلة', exact: true })).toBeDisabled()
    const retryDraft = editor.getByRole('button', { name: 'إعادة تحميل المراحل', exact: true })
    await expect(retryDraft).toBeVisible()
    failure = null
    const recovered = listResponse(200)
    await retryDraft.click()
    await recovered
    await expect(name).toHaveValue(unsaved)
    await expect(editor.getByRole('button', { name: 'حفظ المرحلة', exact: true })).toBeEnabled()
    await stageScreenshot(page, 'desktop-real-stage-draft-recovered.png')
    await editor.getByRole('button', { name: 'إغلاق', exact: true }).click()
    await expect(editor).not.toBeVisible()

    await openFreshEditor()
    await editor
      .getByRole('textbox', { name: 'اسم المرحلة', exact: true })
      .fill(`${stage.name} مسودة مرفوضة`)
    failure = 403
    await revalidateOnReconnect(403)
    await expect(editor).toHaveCount(0)
    await expect(
      catalog.getByRole('button', { name: `تعديل ${stage.name}`, exact: true }),
    ).toHaveCount(0)
    failure = null
    const authorizedAgain = listResponse(200)
    await catalog.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click()
    await authorizedAgain
    await expect(
      catalog.getByRole('button', { name: `تعديل ${stage.name}`, exact: true }),
    ).toBeEnabled()
    await expect(editor).toHaveCount(0)
    // A new explicit edit must GET the current stage and cannot resurrect either abandoned draft.
    await openFreshEditor()
    await expect(editor.getByRole('textbox', { name: 'اسم المرحلة', exact: true })).toHaveValue(
      stage.name,
    )
    await editor.getByRole('button', { name: 'إغلاق', exact: true }).click()
    await expect(editor).not.toBeVisible()
    expect(writes).toEqual([])
  } finally {
    failure = null
    await page.unroute(listMatcher, listHandler)
    page.off('request', trackWrites)
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
  }
}

/** Real writes to the disposable E2E database, inside the existing administrator MFA session. */
export async function educationStageJourney(page: Page) {
  const suffix = Date.now()
  const originalName = `مرحلة تعليمية تجريبية ${suffix}`
  const renamed = `مرحلة محدثة تجريبية ${suffix}`
  const className = `فصل مستقل تجريبي ${suffix}`
  await page.goto('/app/classes')
  await page.getByRole('button', { name: 'إدارة المراحل', exact: true }).click()
  const catalog = page.getByRole('dialog', { name: 'إدارة المراحل التعليمية', exact: true })
  await catalog.getByRole('button', { name: 'مرحلة جديدة', exact: true }).click()
  const createStage = page.getByRole('dialog', { name: 'مرحلة تعليمية جديدة', exact: true })
  await createStage.getByRole('textbox', { name: 'اسم المرحلة', exact: true }).fill(originalName)
  await createStage.getByLabel('من عمر المرحلة', { exact: true }).fill('3')
  await expect(createStage.getByRole('button', { name: 'حفظ المرحلة', exact: true })).toBeDisabled()
  await createStage.getByLabel('إلى عمر المرحلة', { exact: true }).fill('5')
  await createStage.getByLabel('ترتيب العرض', { exact: true }).fill('9')
  await stageScreenshot(page, 'desktop-real-stage-editor.png')
  const creating = mutation(page, '/education-stages', 'POST')
  await createStage.getByRole('button', { name: 'حفظ المرحلة', exact: true }).click()
  const creation = await creating
  expect(creation.status()).toBe(201)
  const stage = (await creation.json()) as EducationStage
  expect(stage).toMatchObject({ name: originalName, ageMin: 3, ageMax: 5, sortOrder: 9 })
  await expectToast(page, 'تمت إضافة المرحلة')

  await catalog.getByRole('button', { name: `تعديل ${originalName}`, exact: true }).click()
  const editStage = page.getByRole('dialog', {
    name: `تعديل المرحلة: ${originalName}`,
    exact: true,
  })
  await editStage.getByRole('textbox', { name: 'اسم المرحلة', exact: true }).fill(renamed)
  await editStage.getByLabel('من عمر المرحلة', { exact: true }).fill('4')
  await editStage.getByLabel('إلى عمر المرحلة', { exact: true }).fill('6')
  const renaming = mutation(page, `/education-stages/${stage.id}`, 'PATCH')
  await editStage.getByRole('button', { name: 'حفظ المرحلة', exact: true }).click()
  const rename = await renaming
  expect(rename.status()).toBe(200)
  const current = (await rename.json()) as EducationStage
  expect(current).toMatchObject({ name: renamed, ageMin: 4, ageMax: 6 })
  expect(current.revision).not.toBe(stage.revision)
  expect(rename.request().postDataJSON()).toMatchObject({ expectedRevision: stage.revision })
  await expect(editStage).not.toBeVisible()
  await stageScreenshot(page, 'desktop-real-stage-management.png')
  await expectFinancialAccessibility(page)
  await catalogDraftGuards(page, current)
  await page.keyboard.press('Escape')
  await expect(catalog).not.toBeVisible()

  await page.getByRole('button', { name: 'فصل جديد', exact: true }).click()
  const createClass = page.getByRole('dialog', { name: 'فصل جديد', exact: true })
  await createClass.getByRole('combobox', { name: 'الفرع', exact: true }).selectOption({ index: 1 })
  await createClass.getByRole('textbox', { name: 'اسم الفصل', exact: true }).fill(className)
  await createClass.getByLabel('المرحلة التعليمية', { exact: true }).selectOption(stage.id)
  await expect(createClass.getByLabel('من عمر', { exact: true })).toHaveValue('4')
  await expect(createClass.getByLabel('إلى عمر', { exact: true })).toHaveValue('6')
  await expect(createClass.getByLabel('من عمر', { exact: true })).toHaveAttribute('readonly', '')
  const assigning = mutation(page, '/classes', 'POST')
  await createClass.getByRole('button', { name: 'حفظ', exact: true }).click()
  const assignment = await assigning
  expect(assignment.status()).toBe(201)
  const cls = (await assignment.json()) as ClassResult
  expect(cls).toMatchObject({
    name: className,
    stageId: stage.id,
    stageName: renamed,
    stageAgeMin: 4,
    stageAgeMax: 6,
    ageMin: 2,
    ageMax: 5,
  })
  await expect(createClass).not.toBeVisible()
  await page.getByLabel('المرحلة التعليمية', { exact: true }).selectOption(stage.id)
  await page.getByLabel('عمر الطفل بالسنوات', { exact: true }).fill('6')
  const card = page.getByRole('article', { name: className, exact: true })
  await expect(card).toBeVisible()
  await expect(page.getByRole('article')).toHaveCount(1)
  await expect(card.locator('dd').filter({ hasText: '4–6 سنوات' })).toBeVisible()
  await expect(card.getByText('حسب المرحلة التعليمية', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'إدارة المراحل', exact: true }).click()
  await catalog.getByRole('button', { name: `حذف ${renamed}`, exact: true }).click()
  const removeStage = page.getByRole('dialog', { name: `حذف مرحلة ${renamed}؟`, exact: true })
  const rejecting = mutation(page, `/education-stages/${stage.id}`, 'DELETE')
  await removeStage.getByRole('button', { name: 'حذف', exact: true }).click()
  expect((await rejecting).status()).toBe(409)
  await expect(catalog.getByText(/هذه المرحلة مرتبطة بفصول، لذلك لا يمكن حذفها/)).toBeVisible()
  await catalog.getByRole('button', { name: `أرشفة ${renamed}`, exact: true }).click()
  const archiveStage = page.getByRole('dialog', { name: `أرشفة مرحلة ${renamed}؟`, exact: true })
  const archiving = mutation(page, `/education-stages/${stage.id}`, 'PATCH')
  await archiveStage.getByRole('button', { name: 'أرشفة', exact: true }).click()
  const archive = await archiving
  expect(archive.status()).toBe(200)
  expect((await archive.json()) as EducationStage).toMatchObject({ status: 'inactive' })
  await expect(archiveStage).not.toBeVisible()
  await page.keyboard.press('Escape')
  await expect(catalog).not.toBeVisible()
  await expect(card.getByText('مؤرشفة', { exact: true })).toBeVisible()

  await card.getByRole('button', { name: 'تعديل', exact: true }).click()
  const editClass = page.getByRole('dialog', { name: `تعديل ${className}`, exact: true })
  await expect(editClass.getByLabel('المرحلة التعليمية', { exact: true })).toHaveValue(stage.id)
  await editClass.getByRole('textbox', { name: 'اسم الفصل', exact: true }).fill(`${className} محدث`)
  const preserving = mutation(page, `/classes/${cls.id}`, 'PATCH')
  await editClass.getByRole('button', { name: 'حفظ', exact: true }).click()
  const preserve = await preserving
  expect(preserve.status()).toBe(200)
  expect((await preserve.json()) as ClassResult).toMatchObject({
    stageId: stage.id,
    stageStatus: 'inactive',
    ageMin: 2,
    ageMax: 5,
  })
  await expect(editClass).not.toBeVisible()

  await page.getByRole('button', { name: 'إدارة المراحل', exact: true }).click()
  await catalog.getByRole('button', { name: `استعادة ${renamed}`, exact: true }).click()
  const restoreStage = page.getByRole('dialog', { name: `استعادة مرحلة ${renamed}؟`, exact: true })
  const restoring = mutation(page, `/education-stages/${stage.id}`, 'PATCH')
  await restoreStage.getByRole('button', { name: 'استعادة', exact: true }).click()
  const restore = await restoring
  expect(restore.status()).toBe(200)
  expect((await restore.json()) as EducationStage).toMatchObject({ status: 'active' })
  await expect(restoreStage).not.toBeVisible()
  await page.keyboard.press('Escape')
  await expect(catalog).not.toBeVisible()

  const updatedCard = page.getByRole('article', { name: `${className} محدث`, exact: true })
  await updatedCard.getByRole('button', { name: 'تعديل', exact: true }).click()
  const clearClass = page.getByRole('dialog', { name: `تعديل ${className} محدث`, exact: true })
  await clearClass.getByLabel('المرحلة التعليمية', { exact: true }).selectOption('')
  await expect(clearClass.getByLabel('من عمر', { exact: true })).toHaveValue('2')
  await expect(clearClass.getByLabel('إلى عمر', { exact: true })).toHaveValue('5')
  await expect(clearClass.getByLabel('من عمر', { exact: true })).not.toHaveAttribute('readonly', '')
  const clearing = mutation(page, `/classes/${cls.id}`, 'PATCH')
  await clearClass.getByRole('button', { name: 'حفظ', exact: true }).click()
  const clear = await clearing
  expect(clear.status()).toBe(200)
  expect((await clear.json()) as ClassResult).toMatchObject({ stageId: null, ageMin: 2, ageMax: 5 })
  await expect(clearClass).not.toBeVisible()
  await page.getByRole('button', { name: 'مسح الفلاتر', exact: true }).first().click()

  await page.getByRole('button', { name: 'إدارة المراحل', exact: true }).click()
  await catalog.getByRole('button', { name: `حذف ${renamed}`, exact: true }).click()
  const deletingStage = page.getByRole('dialog', { name: `حذف مرحلة ${renamed}؟`, exact: true })
  const deleting = mutation(page, `/education-stages/${stage.id}`, 'DELETE')
  await deletingStage.getByRole('button', { name: 'حذف', exact: true }).click()
  expect((await deleting).status()).toBe(204)
  await expect(deletingStage).not.toBeVisible()
  await expect(catalog.getByRole('button', { name: `تعديل ${renamed}`, exact: true })).toHaveCount(
    0,
  )
  await page.keyboard.press('Escape')
  await expect(catalog).not.toBeVisible()

  await updatedCard.getByRole('button', { name: 'حذف', exact: true }).click()
  const deleteClass = page.getByRole('dialog', { name: `حذف فصل ${className} محدث؟`, exact: true })
  const deletingClass = mutation(page, `/classes/${cls.id}`, 'DELETE')
  await deleteClass.getByRole('button', { name: 'حذف', exact: true }).click()
  expect((await deletingClass).status()).toBe(204)
  await expect(updatedCard).not.toBeVisible()
}
