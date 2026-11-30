import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { HttpError } from '../modules/users/user.types.js'

/**
 * All spreadsheet reading/writing goes through this module (exceljs). It
 * replaces `xlsx@0.18.5`, which has prototype-pollution and ReDoS CVEs
 * (CVE-2023-30533, CVE-2024-22363 — audit finding H1).
 */

export type SheetSpec = {
  name: string
  /** Either objects (keys become the header row) or raw rows. */
  rows: Record<string, unknown>[] | unknown[][]
  widths?: number[]
}

/** Excel limits sheet names to 31 chars and forbids []:*?/\ */
function safeSheetName(name: string, used: Set<string>) {
  const base = (name.replace(/[[\]:*?/\\]/g, ' ').trim() || 'Sheet').slice(0, 31)
  let candidate = base
  for (let i = 2; used.has(candidate); i += 1) candidate = `${base.slice(0, 28)} ${i}`
  used.add(candidate)
  return candidate
}

/** Prevents spreadsheet formula injection when a cell starts with =, +, -, @. */
function cellValue(value: unknown): ExcelJS.CellValue {
  if (value == null) return ''
  if (value instanceof Date || typeof value === 'number' || typeof value === 'boolean') return value
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value)
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
}

export async function buildWorkbook(sheets: SheetSpec[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook()
  const used = new Set<string>()
  for (const spec of sheets) {
    const sheet = workbook.addWorksheet(safeSheetName(spec.name, used), {
      views: [{ rightToLeft: true }],
    })
    const objects = spec.rows.length > 0 && !Array.isArray(spec.rows[0])
    if (objects) {
      const rows = spec.rows as Record<string, unknown>[]
      const headers = [...new Set(rows.flatMap((row) => Object.keys(row)))]
      sheet.addRow(headers)
      sheet.getRow(1).font = { bold: true }
      for (const row of rows) sheet.addRow(headers.map((key) => cellValue(row[key])))
    } else {
      for (const row of spec.rows as unknown[][]) sheet.addRow(row.map(cellValue))
    }
    spec.widths?.forEach((width, index) => {
      sheet.getColumn(index + 1).width = width
    })
  }
  return Buffer.from(await workbook.xlsx.writeBuffer())
}

const MAX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024
const MAX_ROWS = 20_000
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04])
const OLE_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0])

/** Rejects zip bombs before exceljs inflates the workbook into memory. */
async function assertSafeZip(buffer: Buffer) {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(buffer)
  } catch {
    throw new HttpError(400, 'الملف ليس ملف Excel صالحاً (.xlsx)')
  }
  let total = 0
  for (const entry of Object.values(zip.files)) {
    const size = (entry as unknown as { _data?: { uncompressedSize?: number } })._data
      ?.uncompressedSize
    total += Number(size ?? 0)
    if (total > MAX_UNCOMPRESSED_BYTES) {
      throw new HttpError(400, 'الملف كبير جداً بعد فك الضغط')
    }
  }
}

/** Excel serial date (1900 system) → YYYY-MM-DD. */
export function excelSerialToIsoDate(serial: number): string {
  if (!Number.isFinite(serial) || serial <= 0 || serial > 2_958_465) return ''
  const ms = Math.round((serial - 25569) * 86_400_000)
  return new Date(ms).toISOString().slice(0, 10)
}

function plainValue(value: ExcelJS.CellValue): unknown {
  if (value == null) return ''
  if (value instanceof Date) return value
  if (typeof value !== 'object') return value
  if ('richText' in value) return value.richText.map((part) => part.text).join('')
  if ('text' in value && typeof value.text === 'string') return value.text // hyperlink
  if ('result' in value) return plainValue((value.result ?? '') as ExcelJS.CellValue) // formula
  return ''
}

/** Splits CSV text (RFC 4180 quoting) into rows; delimiter auto-detected (, ; tab). */
export function parseCsv(text: string): string[][] {
  const newline = text.search(/\r?\n/)
  const firstLine = newline === -1 ? text : text.slice(0, newline)
  const delimiter = [',', ';', '\t'].reduce((best, candidate) =>
    firstLine.split(candidate).length > firstLine.split(best).length ? candidate : best,
  )
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"'
        i += 1
      } else if (ch === '"') {
        quoted = false
      } else {
        cell += ch
      }
    } else if (ch === '"' && cell === '') {
      quoted = true
    } else if (ch === delimiter) {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
      if (rows.length > MAX_ROWS + 1) break
    } else {
      cell += ch
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((r) => r.some((value) => value.trim() !== ''))
}

export type SheetRow = Map<string, unknown>

/** Rows are Maps keyed by header: a header such as "__proto__" is just a key. */
function rowsToRecords(headers: string[], dataRows: unknown[][]): SheetRow[] {
  return dataRows.map((cells) => {
    const row: SheetRow = new Map()
    headers.forEach((header, index) => {
      if (header) row.set(header, cells[index] ?? '')
    })
    return row
  })
}

function tooManyRows(): never {
  throw new HttpError(400, `الحد الأقصى ${MAX_ROWS} صف في الملف`)
}

/**
 * Reads an upload into objects keyed by its header row: .xlsx (first sheet not
 * listed in `skipSheets`) or UTF-8 CSV. Legacy binary .xls gets a clear message.
 */
export async function readFirstSheetRows(
  buffer: Buffer,
  skipSheets: string[] = [],
): Promise<SheetRow[]> {
  const magic = buffer.subarray(0, 4)
  if (magic.equals(OLE_MAGIC)) {
    throw new HttpError(400, 'صيغة xls القديمة غير مدعومة. احفظ الملف بصيغة xlsx أو CSV ثم ارفعه')
  }

  if (!magic.equals(ZIP_MAGIC)) {
    const text = buffer.toString('utf8').replace(/^﻿/, '')
    if (text.includes('�') || text.includes('\u0000')) {
      throw new HttpError(400, 'تعذر قراءة الملف. احفظه بصيغة xlsx أو CSV UTF-8')
    }
    const [header = [], ...rest] = parseCsv(text)
    if (rest.length > MAX_ROWS) tooManyRows()
    return rowsToRecords(header.map((h) => h.trim()), rest)
  }

  await assertSafeZip(buffer)
  const workbook = new ExcelJS.Workbook()
  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer)
  } catch {
    throw new HttpError(400, 'تعذر قراءة ملف Excel')
  }
  const sheet = workbook.worksheets.find((ws) => !skipSheets.includes(ws.name))
  if (!sheet) throw new HttpError(400, 'الملف لا يحتوي على بيانات')
  if (sheet.rowCount > MAX_ROWS + 1) tooManyRows()

  const headers: string[] = []
  sheet.getRow(1).eachCell({ includeEmpty: true }, (cell, col) => {
    headers[col - 1] = String(plainValue(cell.value) ?? '').trim()
  })

  const dataRows: unknown[][] = []
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return
    dataRows.push(headers.map((_, index) => plainValue(row.getCell(index + 1).value)))
  })
  return rowsToRecords(headers, dataRows)
}
