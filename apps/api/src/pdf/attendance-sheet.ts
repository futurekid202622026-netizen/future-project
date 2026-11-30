import { PassThrough } from 'node:stream'
import type { AttendanceMonthSheet } from '@fk/shared'
import PDFDocument from 'pdfkit'
import { registerArabicFonts, textAr } from './arabic'

const MARGIN = 24
const NAME_WIDTH = 158
const TOTAL_WIDTH = 34
const HEADER_HEIGHT = 25
const LETTERS = { present: 'ح', absent: 'غ', late: 'م' }

/** Break long stored names into measured lines, including words without spaces. */
function nameLines(doc: PDFKit.PDFDocument, text: string, width: number): string[] {
  const result: string[] = []
  let line = ''
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (doc.widthOfString(word) > width) {
      if (line) result.push(line)
      line = ''
      for (const char of word) {
        if (line && doc.widthOfString(line + char) > width) {
          result.push(line)
          line = char
        } else line += char
      }
      continue
    }
    const next = line ? `${line} ${word}` : word
    if (line && doc.widthOfString(next) > width) {
      result.push(line)
      line = word
    } else line = next
  }
  if (line) result.push(line)
  return result.length ? result : ['']
}

/** Keep a contiguous Latin name in reading order inside an Arabic name line. */
function drawNameLine(doc: PDFKit.PDFDocument, text: string, x: number, y: number, width: number) {
  const chunks = text.split(/([A-Za-z0-9][A-Za-z0-9 .,\-'()]*)/).filter(Boolean)
  const visual = chunks.reverse()
  const widths = visual.map((chunk) => doc.widthOfString(chunk))
  let cursor = x + width - widths.reduce((sum, value) => sum + value, 0)
  visual.forEach((chunk, index) => {
    if (/^[A-Za-z0-9]/.test(chunk)) doc.text(chunk, cursor, y, { lineBreak: false })
    else textAr(doc, chunk, cursor + doc.widthOfString(chunk.match(/\s+$/)?.[0] ?? ''), y)
    cursor += widths[index] ?? 0
  })
}

/** An Arabic monthly register, landscape A4 with repeated headings on each page. */
export async function renderAttendanceSheetPdf(data: AttendanceMonthSheet): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    layout: 'landscape',
    margin: MARGIN,
    bufferPages: true,
    info: { Title: `Attendance ${data.month}`, Author: data.organizationName },
  })
  const sink = new PassThrough()
  const chunks: Buffer[] = []
  sink.on('data', (chunk: Buffer) => chunks.push(chunk))
  const finished = new Promise<Buffer>((resolve, reject) => {
    sink.on('end', () => resolve(Buffer.concat(chunks)))
    sink.on('error', reject)
    doc.on('error', reject)
  })
  doc.pipe(sink)
  const { bodyFont, headFont } = registerArabicFonts(doc)
  const monthLabel = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${data.month}-01T12:00:00Z`))
  const width = doc.page.width - MARGIN * 2
  const dayWidth = (width - NAME_WIDTH - TOTAL_WIDTH * 3) / data.days
  const columns = [
    { label: 'الطالب', width: NAME_WIDTH },
    ...Array.from({ length: data.days }, (_, index) => ({
      label: String(index + 1),
      width: dayWidth,
    })),
    { label: 'حاضر', width: TOTAL_WIDTH },
    { label: 'غائب', width: TOTAL_WIDTH },
    { label: 'متأخر', width: TOTAL_WIDTH },
  ]
  let y = MARGIN
  const cell = (
    text: string,
    x: number,
    top: number,
    cellWidth: number,
    height: number,
    heading = false,
  ) => {
    doc.save()
    doc.lineWidth(0.4).strokeColor('#b7c3d0')
    if (heading) doc.rect(x, top, cellWidth, height).fillAndStroke('#e9eef4', '#b7c3d0')
    else doc.rect(x, top, cellWidth, height).stroke()
    doc
      .font(heading ? headFont : bodyFont)
      .fontSize(heading ? 8 : 9)
      .fillColor('#16233f')
    textAr(doc, text, x + 2, top + Math.max(4, (height - 12) / 2), {
      width: cellWidth - 4,
      align: 'center',
      lineGap: 11,
    })
    doc.restore()
  }
  const pageHeader = () => {
    y = MARGIN
    doc.font(headFont).fontSize(15).fillColor('#16233f')
    const orgLines = textAr(doc, data.organizationName, MARGIN, y, {
      width,
      align: 'right',
      lineGap: 20,
    })
    y += orgLines * 20 + 4
    doc.font(headFont).fontSize(12)
    const titleLines = textAr(
      doc,
      `كشف الحضور الشهري - ${data.class.name} - ${monthLabel}`,
      MARGIN,
      y,
      { width, align: 'right', lineGap: 17 },
    )
    y += titleLines * 17 + 4
    doc.font(bodyFont).fontSize(9).fillColor('#475569')
    const branchLines = textAr(
      doc,
      `الفرع: ${data.class.branchName} - عدد الطلاب: ${data.totals.students}`,
      MARGIN,
      y,
      { width, align: 'right', lineGap: 13 },
    )
    y += branchLines * 13 + 6
    textAr(
      doc,
      'ح = حاضر، غ = غائب، م = متأخر، الخانة الفارغة = غير مسجّل (ولا تعني غيابًا).',
      MARGIN,
      y,
      { width, align: 'right', lineGap: 13 },
    )
    y += 21
    let right = doc.page.width - MARGIN
    for (const column of columns) {
      right -= column.width
      cell(column.label, right, y, column.width, HEADER_HEIGHT, true)
    }
    y += HEADER_HEIGHT
  }
  pageHeader()
  const bottom = doc.page.height - MARGIN - 40
  for (const row of data.rows) {
    doc.font(bodyFont).fontSize(9)
    const lines = nameLines(doc, row.studentName, NAME_WIDTH - 12)
    const rowHeight = Math.max(25, lines.length * 12 + 10)
    if (y + rowHeight > bottom) {
      doc.addPage()
      pageHeader()
    }
    const nameX = doc.page.width - MARGIN - NAME_WIDTH
    doc.lineWidth(0.4).strokeColor('#b7c3d0').rect(nameX, y, NAME_WIDTH, rowHeight).stroke()
    doc.font(bodyFont).fontSize(9).fillColor('#16233f')
    lines.forEach((line, index) =>
      drawNameLine(doc, line, nameX + 6, y + 5 + index * 12, NAME_WIDTH - 12),
    )
    let right = nameX
    for (const mark of row.days) {
      right -= dayWidth
      cell(mark ? LETTERS[mark] : '', right, y, dayWidth, rowHeight)
    }
    for (const total of [row.present, row.absent, row.late]) {
      right -= TOTAL_WIDTH
      cell(String(total), right, y, TOTAL_WIDTH, rowHeight)
    }
    y += rowHeight
  }
  if (data.rows.length === 0) {
    doc.font(bodyFont).fontSize(11)
    textAr(doc, 'لا يوجد طلاب أو سجلات حضور لهذا الفصل في الشهر المختار.', MARGIN, y + 14, {
      width,
      align: 'center',
    })
  }

  const pages = doc.bufferedPageRange()
  for (let index = pages.start; index < pages.start + pages.count; index += 1) {
    doc.switchToPage(index)
    doc.font(bodyFont).fontSize(8).fillColor('#475569')
    textAr(
      doc,
      'يشمل الكشف الطلاب النشطين حاليًا في الفصل والطلاب ذوي سجلات الحضور فيه خلال الشهر.',
      MARGIN,
      doc.page.height - MARGIN - 25,
      { width, align: 'right', lineGap: 10 },
    )
    textAr(doc, `صفحة ${index + 1} من ${pages.count}`, MARGIN, doc.page.height - MARGIN - 11, {
      width,
      align: 'left',
      lineGap: 10,
    })
  }
  doc.end()
  return finished
}
