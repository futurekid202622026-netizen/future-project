import { mkdirSync } from 'node:fs'
import path from 'node:path'
import type { EducationStage } from '@fk/shared'
import { educationClasses, fixtureEducation } from './education-redesign-fixtures'
import type { Page } from './fixtures'

export const stageId = '00000000-0000-4000-8000-00000000ed10'
export const stageRows: EducationStage[] = [
  {
    id: stageId,
    name: 'KG1 اختبار',
    ageMin: 3,
    ageMax: 4,
    status: 'active',
    sortOrder: 1,
    revision: '1',
  },
  {
    id: '00000000-0000-4000-8000-00000000ed11',
    name: 'Pre مؤرشفة',
    ageMin: 2,
    ageMax: 3,
    status: 'inactive',
    sortOrder: 0,
    revision: '1',
  },
  {
    id: '00000000-0000-4000-8000-00000000ed12',
    name: 'KG2 اختبار',
    ageMin: 4,
    ageMax: 6,
    status: 'active',
    sortOrder: 2,
    revision: '1',
  },
]

export const stageClasses = [
  ...educationClasses.map((row, index) => {
    const stage = stageRows[index]!
    return {
      ...row,
      // Deliberately differs from stage bounds: the current catalog range governs filtering.
      ...(index === 0 ? { ageMin: 2, ageMax: 6 } : {}),
      stageId: stage.id,
      stageName: stage.name,
      stageStatus: stage.status,
      stageAgeMin: stage.ageMin,
      stageAgeMax: stage.ageMax,
    }
  }),
  {
    ...educationClasses[0]!,
    id: '00000000-0000-4000-8000-00000000ed13',
    name: 'فصل اختبار بدون مرحلة',
    ageMin: 2,
    ageMax: 3,
    studentCount: 3,
  },
]

/** All DTOs are synthetic; genuine teacher session, no writes reach the API. */
export function fixtureStageFilters(
  page: Page,
  actor: 'teacher' | 'read-only' | 'classes-only' = 'read-only',
) {
  return fixtureEducation(page, {
    actor,
    stagesRead: (route) => route.fulfill({ json: { items: stageRows } }),
    classesRead: (route) =>
      route.fulfill({
        json: {
          items:
            actor === 'classes-only'
              ? stageClasses.map((row) => ({ ...row, studentCount: 0 }))
              : stageClasses,
        },
      }),
  })
}

export async function stageScreenshot(page: Page, name: string) {
  const directory = path.resolve(import.meta.dirname, '../../../.data/qa/education-stages')
  mkdirSync(directory, { recursive: true })
  await page.screenshot({ path: path.join(directory, name), fullPage: true })
}
