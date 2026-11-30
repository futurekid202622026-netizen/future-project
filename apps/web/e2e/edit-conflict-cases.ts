import { expect, type Page, type Request, type Route } from '@playwright/test'

/** Uses a signed-in admin page, with every fixture read/write intercepted. */
export async function editConflictCases(page: Page) {
  const studentId = '00000000-0000-4000-8000-00000000e012'
  const userId = '00000000-0000-4000-8000-00000000e013'
  const branchId = '00000000-0000-4000-8000-00000000e014'
  let health = { revision: '1', value: { diseases: '', allergies: 'حساسية أولية', notes: '' } }
  let salary = { revision: '1', baseSalaryMinor: 100_000, hireDate: '2026-08-01' }
  const writes: Record<'health' | 'salary', Request[]> = { health: [], salary: [] }
  let readFailure: 'health' | 'salary' | null = null
  let holdRead: 'health' | 'salary' | null = null
  const reads: Record<'health' | 'salary', number> = { health: 0, salary: 0 }
  let releaseRead = () => {}
  let readGate: Promise<void> | null = null
  const student = {
    id: studentId,
    branchId,
    branchName: 'فرع اختبار التعارض',
    classId: null,
    className: null,
    name: 'طفل اختبار التعارض',
    dob: '2022-03-15',
    gender: 'boy',
    address: '',
    photoFileId: null,
    status: 'active',
    enrollmentDate: '2026-09-01',
    withdrawnOn: null,
    guardians: [],
    enrollment: null,
    pickups: [],
  }
  const user = {
    id: userId,
    name: 'موظف اختبار التعارض',
    email: 'conflict@example.test',
    phone: null,
    role: 'teacher',
    status: 'active',
    activated: true,
    lastLoginAt: null,
    createdAt: '2026-08-01',
    branchIds: [branchId],
    permissions: [],
  }
  const matcher = (url: URL) =>
    url.pathname.startsWith(`/api/students/${studentId}`) ||
    url.pathname.startsWith(`/api/users/${userId}`)
  const handler = async (route: Route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (request.method() === 'GET' && path === `/api/students/${studentId}`)
      return route.fulfill({ json: { ...student, health: health.value } })
    if (request.method() === 'GET' && path === `/api/users/${userId}`)
      return route.fulfill({
        json: { ...user, baseSalaryMinor: salary.baseSalaryMinor, hireDate: salary.hireDate },
      })
    const kind =
      path === `/api/students/${studentId}/health`
        ? 'health'
        : path === `/api/users/${userId}/profile`
          ? 'salary'
          : null
    if (kind && request.method() === 'GET') {
      reads[kind]++
      if (holdRead === kind) await readGate
      if (readFailure === kind) {
        await readGate
        return route.fulfill({
          status: 503,
          json: { error: { code: 'UNAVAILABLE', message: 'Synthetic saved-value read outage' } },
        })
      }
      return route.fulfill({ json: kind === 'health' ? health : salary })
    }
    if (kind && request.method() === 'PUT') {
      writes[kind].push(request)
      const body = request.postDataJSON() as {
        expectedRevision: string
        diseases: string
        allergies: string
        notes: string
        baseSalaryMinor: number
        hireDate: string
      }
      const current = kind === 'health' ? health : salary
      if (body.expectedRevision !== current.revision)
        return route.fulfill({
          status: 409,
          json: { error: { code: 'CONFLICT', message: 'Synthetic stale edit revision' } },
        })
      const revision = String(BigInt(current.revision) + 1n)
      if (kind === 'health') {
        health = {
          revision,
          value: { diseases: body.diseases, allergies: body.allergies, notes: body.notes },
        }
        return route.fulfill({
          json: { ...student, health: health.value, healthRevision: revision },
        })
      }
      salary = { revision, baseSalaryMinor: body.baseSalaryMinor, hireDate: body.hireDate }
      return route.fulfill({
        json: {
          ...user,
          baseSalaryMinor: salary.baseSalaryMinor,
          hireDate: salary.hireDate,
          profileRevision: revision,
        },
      })
    }
    return route.fulfill({
      status: 405,
      json: { error: { code: 'FIXTURE_UNEXPECTED', message: path } },
    })
  }

  await page.route(matcher, handler)
  try {
    for (const kind of ['health', 'salary'] as const) {
      const isHealth = kind === 'health'
      await page.goto(isHealth ? `/app/students/${studentId}` : `/app/users/${userId}`)
      if (isHealth) await page.getByRole('tab', { name: 'الصحة', exact: true }).click()
      const card = page
        .getByRole('heading', { name: isHealth ? 'الحالة الصحية' : 'الراتب والتعيين', exact: true })
        .locator('..')
        .locator('..')
      await expect(card).toBeVisible()
      const setExternal = (revision: string, value: string) => {
        if (isHealth) health = { revision, value: { diseases: '', allergies: value, notes: '' } }
        else salary = { revision, baseSalaryMinor: Number(value) * 100, hireDate: '2026-09-01' }
      }
      const latestValue = isHealth ? 'آخر حساسية قبل التعديل' : '1500'
      const draftValue = isHealth ? 'حساسية كتبتها في مسودتي' : '1600'
      const refreshedValue = isHealth ? 'حساسية عدلتها جلسة أخرى' : '1700'
      const staleDraft = isHealth ? 'مسودة سباق الحفظ' : '1750'
      const raceValue = isHealth ? 'حساسية وصلت قبل الحفظ مباشرة' : '1800'
      const finalValue = isHealth ? 'حساسية محفوظة بعد المراجعة' : '1850'
      // The editor has been closed while the saved values changed. Edit must
      // read again rather than restore the file's older mounted props.
      setExternal('2', latestValue)
      await card.getByRole('button', { name: 'تعديل', exact: true }).click()
      const field = card.getByLabel(isHealth ? 'الحساسية' : 'الراتب الأساسي (ج.م)', { exact: true })
      await expect(field).toHaveValue(latestValue)
      await field.fill(draftValue)
      setExternal('3', refreshedValue)
      await card.getByRole('button', { name: 'التحقق من التغييرات', exact: true }).click()
      const warning = card.getByRole('status').filter({ hasText: 'مسودتك محفوظة' })
      await expect(warning).toBeVisible()
      await expect(field).toHaveValue(draftValue)
      const save = card.getByRole('button', { name: 'حفظ', exact: true })
      await expect(save).toBeDisabled()
      expect(writes[kind]).toHaveLength(0)
      const reload = card.getByRole('button', { name: 'تحميل القيم الحالية', exact: true })
      await reload.click()
      const confirm = page.getByRole('dialog', {
        name: 'استبدال المسودة بالقيم الحالية؟',
        exact: true,
      })
      await expect(confirm).toBeVisible()
      await confirm.getByRole('button', { name: 'إلغاء', exact: true }).click()
      await expect(field).toHaveValue(draftValue)
      await reload.click()
      await confirm.getByRole('button', { name: 'تحميل القيم الحالية', exact: true }).click()
      await expect(confirm).not.toBeVisible()
      await expect(field).toHaveValue(refreshedValue)
      await field.fill(staleDraft)
      // A change after the last GET must still be rejected by the PUT contract.
      setExternal('4', raceValue)
      await save.click()
      await expect(warning).toBeVisible()
      await expect(field).toHaveValue(staleDraft)
      await expect(save).toBeDisabled()
      expect(writes[kind]).toHaveLength(1)
      expect(writes[kind][0]!.postDataJSON().expectedRevision).toBe('3')
      await card.getByRole('button', { name: 'إلغاء', exact: true }).click()
      await card.getByRole('button', { name: 'تعديل', exact: true }).click()
      await expect(field).toHaveValue(raceValue)
      await field.fill(finalValue)

      readFailure = kind
      readGate = new Promise<void>((resolve) => (releaseRead = resolve))
      await card.getByRole('button', { name: 'التحقق من التغييرات', exact: true }).click()
      await expect(save).toBeDisabled()
      await expect(field).toHaveValue(finalValue)
      releaseRead()
      await expect(
        card.getByRole('alert').filter({ hasText: 'تعذر التحقق من البيانات الحالية' }),
      ).toBeVisible()
      await expect(save).toBeDisabled()
      expect(writes[kind]).toHaveLength(1)
      readFailure = null
      await card.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click()
      await expect(save).toBeEnabled()
      await expect(field).toHaveValue(finalValue)

      // Real browser offline state must block a cached editor too. After
      // reconnecting, hold the fresh read to prove Save does not resume early.
      await page.context().setOffline(true)
      await expect(
        card.getByRole('alert').filter({ hasText: 'الإنترنت غير متاح للتحقق' }),
      ).toBeVisible()
      await expect(save).toBeDisabled()
      await expect(field).toHaveValue(finalValue)
      expect(writes[kind]).toHaveLength(1)
      const beforeReconnect = reads[kind]
      holdRead = kind
      readGate = new Promise<void>((resolve) => (releaseRead = resolve))
      await page.context().setOffline(false)
      await expect.poll(() => reads[kind]).toBeGreaterThan(beforeReconnect)
      await expect(save).toBeDisabled()
      await expect(field).toHaveValue(finalValue)
      holdRead = null
      releaseRead()
      await expect(save).toBeEnabled()
      await save.click()
      await expect(field).toHaveCount(0)
      expect(writes[kind]).toHaveLength(2)
      expect(writes[kind][1]!.postDataJSON().expectedRevision).toBe('4')
      await card.getByRole('button', { name: 'تعديل', exact: true }).click()
      await expect(field).toHaveValue(finalValue)
      await card.getByRole('button', { name: 'إلغاء', exact: true }).click()
    }
  } finally {
    releaseRead()
    if (!page.isClosed()) {
      await page.context().setOffline(false)
      await page.keyboard.press('Escape')
      await page.unroute(matcher, handler)
    }
  }
}
