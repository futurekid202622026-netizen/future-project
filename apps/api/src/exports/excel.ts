import ExcelJS from 'exceljs'
import type { Response } from 'express'

export type Column<T> = { header: string; key: keyof T & string; width?: number }

/** Largest sheet the API builds inline; bigger exports move to the worker queue (Phase 6). */
export const MAX_EXPORT_ROWS = 20_000

/**
 * Spreadsheet programs run text that starts with = + - @ as a formula (CSV/Excel
 * injection): a name typed as `=HYPERLINK(...)` would execute on whoever opens the
 * export. Such values are stored as text with a leading apostrophe.
 */
export function safeCell(value: unknown): unknown {
  if (typeof value !== 'string') return value
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
}

export function newWorkbook(creator = 'Future Kid Academy'): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = creator
  workbook.created = new Date()
  return workbook
}

export function addTable<T extends Record<string, unknown>>(
  workbook: ExcelJS.Workbook,
  name: string,
  columns: Column<T>[],
  rows: readonly T[],
): ExcelJS.Worksheet {
  const sheet = workbook.addWorksheet(name.slice(0, 31), {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }],
  })
  sheet.columns = columns.map((column) => ({
    header: column.header,
    key: column.key,
    width: column.width ?? 18,
  }))
  const header = sheet.getRow(1)
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E4D6B' } }
  header.alignment = { horizontal: 'center' }
  for (const row of rows) {
    sheet.addRow(
      Object.fromEntries(Object.entries(row).map(([key, value]) => [key, safeCell(value)])),
    )
  }
  return sheet
}

export async function sendWorkbook(res: Response, workbook: ExcelJS.Workbook, filename: string) {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${filename.replace(/[^A-Za-z0-9._-]/g, '_')}"`,
  )
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  await workbook.xlsx.write(res)
  res.end()
}
