import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

type PdfTextDoc = {
  registerFont: (name: string, src: string) => unknown
  text: (text: string, x?: number, y?: number, options?: object) => unknown
  widthOfString: (text: string, options?: object) => number
  currentLineHeight: (includeGap?: boolean) => number
  _font?: {
    layout: (
      text: string,
      features?: unknown,
      script?: string,
      language?: string | null,
      direction?: string,
    ) => unknown
  }
}

/** Truthy so PDFKit layouts the whole run (no per-word split that breaks RTL order). */
const DRAW = { features: ['kern'] as string[], lineBreak: false }

export type ArabicPdfDoc = {
  registerFont: (name: string, src: string) => unknown
}

export function resolveArabicFont(kind: 'regular' | 'bold'): string | null {
  const dir = path.resolve(__dirname, '../../assets/fonts')
  const bundled = path.join(
    dir,
    kind === 'bold' ? 'NotoNaskhArabic-Bold.ttf' : 'NotoNaskhArabic-Regular.ttf',
  )
  if (fs.existsSync(bundled) && fs.statSync(bundled).size > 10_000) return bundled

  const win = path.join(
    'C:\\Windows\\Fonts',
    kind === 'bold' ? 'arialbd.ttf' : 'tahoma.ttf',
  )
  if (fs.existsSync(win)) return win
  return fs.existsSync(bundled) ? bundled : null
}

export function registerArabicFonts(doc: ArabicPdfDoc): {
  bodyFont: string
  headFont: string
} {
  const regular = resolveArabicFont('regular')
  const bold = resolveArabicFont('bold') ?? regular
  if (regular) doc.registerFont('ar', regular)
  if (bold) doc.registerFont('ar-bold', bold)
  return {
    bodyFont: regular ? 'ar' : 'Helvetica',
    headFont: bold ? 'ar-bold' : regular ? 'ar' : 'Helvetica',
  }
}

const MAX_FIELD_CHARS = 2_000

const LTR_CHUNK =
  // Bounded repetitions: an unbounded local part made this regex quadratic on
  // long runs such as "%%%%…" in user-entered names/notes (CodeQL js/polynomial-redos).
  /https?:\/\/[^\s]{1,2048}|[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,255}|[A-Za-z]+|\d+/g

/** fontkit reverses RTL glyphs but leaves paired punctuation unmirrored. */
const MIRRORED: Record<string, string> = {
  '(': ')',
  ')': '(',
  '[': ']',
  ']': '[',
  '{': '}',
  '}': '{',
  '<': '>',
  '>': '<',
}

function mirrorPairs(text: string): string {
  return text.replace(/[()[\]{}<>]/g, (char) => MIRRORED[char] ?? char)
}

function splitRuns(text: string): { text: string; dir: 'rtl' | 'ltr' }[] {
  const runs: { text: string; dir: 'rtl' | 'ltr' }[] = []
  const pushRtl = (chunk: string) => {
    if (chunk) runs.push({ text: mirrorPairs(chunk), dir: 'rtl' })
  }
  let last = 0
  for (const match of text.matchAll(LTR_CHUNK)) {
    const start = match.index ?? 0
    if (start > last) pushRtl(text.slice(last, start))
    runs.push({ text: match[0], dir: 'ltr' })
    last = start + match[0].length
  }
  if (last < text.length) pushRtl(text.slice(last))
  return runs.filter((run) => run.text.length > 0)
}

function withLayout<T>(
  doc: PdfTextDoc,
  script: string,
  direction: 'ltr' | 'rtl',
  fn: () => T,
): T {
  const font = doc._font
  if (!font?.layout) return fn()
  const original = font.layout
  font.layout = function layoutForced(
    this: unknown,
    text: string,
    features?: unknown,
  ) {
    return original.call(this, text, features, script, null, direction)
  }
  try {
    return fn()
  } finally {
    font.layout = original
  }
}

function runWidth(doc: PdfTextDoc, run: { text: string; dir: 'rtl' | 'ltr' }): number {
  if (run.dir === 'ltr') {
    return withLayout(doc, 'latn', 'ltr', () => doc.widthOfString(run.text, DRAW))
  }
  return doc.widthOfString(run.text, DRAW)
}

function wrapLogicalLines(
  doc: PdfTextDoc,
  logical: string,
  maxWidth: number,
): string[] {
  const words = logical.split(/\s+/).filter(Boolean)
  if (words.length === 0) return ['']
  const lines: string[] = []
  let current: string[] = []
  for (const word of words) {
    const trial = [...current, word].join(' ')
    const width = splitRuns(trial).reduce((sum, run) => sum + runWidth(doc, run), 0)
    if (current.length === 0 || width <= maxWidth) {
      current.push(word)
    } else {
      lines.push(current.join(' '))
      current = [word]
    }
  }
  if (current.length) lines.push(current.join(' '))
  return lines
}

export function textAr(
  doc: object,
  text: string,
  x: number,
  y: number,
  options: {
    width?: number
    align?: 'left' | 'center' | 'right'
    height?: number
    lineGap?: number
  } = {},
): void {
  const pdf = doc as PdfTextDoc
  // No PDF field legitimately needs more than this; capping keeps layout time
  // bounded when a stored value is abnormally long (DoS on a single-threaded server).
  const raw = String(text ?? '')
  const logical = raw.length > MAX_FIELD_CHARS ? `${raw.slice(0, MAX_FIELD_CHARS)}…` : raw
  const width = options.width
  const align = options.align ?? 'right'
  const lines = width != null ? wrapLogicalLines(pdf, logical, width) : [logical]
  const lineHeight = options.lineGap ?? pdf.currentLineHeight(true) ?? 16

  let cursorY = y
  for (const line of lines) {
    const visualRuns = splitRuns(line).reverse()
    const widths = visualRuns.map((run) => runWidth(pdf, run))
    const total = widths.reduce((sum, value) => sum + value, 0)
    let drawX = x
    if (width != null) {
      if (align === 'right') drawX = x + width - total
      else if (align === 'center') drawX = x + (width - total) / 2
    }
    for (let i = 0; i < visualRuns.length; i++) {
      const run = visualRuns[i]
      if (run.dir === 'ltr') {
        withLayout(pdf, 'latn', 'ltr', () => {
          pdf.text(run.text, drawX, cursorY, DRAW)
        })
      } else {
        pdf.text(run.text, drawX, cursorY, DRAW)
      }
      drawX += widths[i]
    }
    cursorY += lineHeight
  }
}
