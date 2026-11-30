import type { NextFunction, Response } from 'express'
import type { AuthedRequest } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import { buildWorkbook } from '../../lib/excel.js'
import { PDFDocument } from '../../lib/vendor.js'
import { registerArabicFonts, textAr } from '../../lib/pdfArabic.js'
import * as service from './report.service.js'

function filters(req: AuthedRequest) {
  const q = (name: string) => typeof req.query[name] === 'string' ? req.query[name] as string : null
  return { branchId: q('branchId'), classId: q('classId'), studentId: q('studentId'), personType: q('personType') as 'student' | 'teacher' | null, status: q('status'), dateFrom: q('dateFrom'), dateTo: q('dateTo') }
}
async function data(kind: string, req: AuthedRequest) {
  if (!req.user) throw new HttpError(401, 'Authentication required')
  if ((kind === 'students' || kind === 'attendance' || kind === 'student') && !['super_admin', 'branch_manager', 'teacher'].includes(req.user.role)) {
    throw new HttpError(403, 'Insufficient permissions')
  }
  if (kind === 'students') return service.studentReport(req.user, filters(req))
  if (kind === 'attendance') return service.attendanceReport(req.user, filters(req))
  if (kind === 'financial') return service.financialReport(req.user, filters(req))
  if (kind === 'student' && req.params.id) return service.individualStudentReport(req.user, req.params.id)
  throw new HttpError(404, 'Report not found')
}
function rows(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value as Record<string, unknown>[]
  if (value && typeof value === 'object') {
    const report = value as Record<string, unknown>
    if (Array.isArray(report.rows)) return report.rows as Record<string, unknown>[]
    if (Array.isArray(report.payments)) return report.payments as Record<string, unknown>[]
    return Object.entries(report).filter(([, entry]) => typeof entry !== 'object').map(([key, entry]) => ({ key, value: String(entry) }))
  }
  return []
}
export async function json(req: AuthedRequest, res: Response, next: NextFunction) {
  try { res.json(await data(req.params.kind, req)) } catch (error) { next(error) }
}
export async function excel(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    const report = await data(req.params.kind, req)
    const reportObject = report as Record<string, unknown>
    const sheets = Object.entries(reportObject).filter(([, value]) => Array.isArray(value))
    const selected = sheets.length ? sheets : [['Report', rows(report)]]
    const output = await buildWorkbook(
      selected.map(([name, value]) => ({ name: String(name), rows: rows(value) })),
    )
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.attachment(`${req.params.kind}-report.xlsx`)
    res.send(output)
  } catch (error) { next(error) }
}
export async function pdf(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    const report = await data(req.params.kind, req)
    const doc = new PDFDocument({ margin: 45 })
    const { bodyFont, headFont } = registerArabicFonts(doc)
    res.setHeader('Content-Type', 'application/pdf')
    res.attachment(`${req.params.kind}-report.pdf`)
    doc.pipe(res)
    doc.font(headFont).fontSize(18).fillColor('#1b365d')
    textAr(doc, `تقرير ${req.params.kind}`, 45, 45, { width: 505, align: 'right' })
    doc.font(bodyFont).fontSize(9).fillColor('#111111')
    const items = rows(report).slice(0, 100)
    let y = 78
    for (const item of items) {
      const line = Object.entries(item)
        .map(([key, value]) => `${key}: ${String(value)}`)
        .join(' | ')
      textAr(doc, line, 45, y, { width: 505, align: 'right' })
      y += 14
      if (y > 760) {
        doc.addPage()
        y = 45
      }
    }
    doc.end()
  } catch (error) { next(error) }
}
