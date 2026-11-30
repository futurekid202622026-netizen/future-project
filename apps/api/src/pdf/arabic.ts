import { existsSync, statSync } from 'node:fs'
import path from 'node:path'

/**
 * Arabic text for PDFKit: shaping, right-to-left runs, mirrored punctuation and
 * wrapping. Ported from the legacy platform; the bundled Noto Naskh fonts are
 * the only fonts used, so output does not depend on the host.
 */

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

/** Truthy so PDFKit lays out the whole run (no per-word split that breaks RTL order). */
const DRAW = { features: ['kern'] as string[], lineBreak: false }

/** Where the fonts live: next to the source in development, next to the bundle in production. */
function fontPath(file: string): string | null {
  const here = import.meta.dirname
  const candidates = [
    path.resolve(here, '../../assets/fonts', file),
    path.resolve(here, '../assets/fonts', file),
    path.resolve(process.cwd(), 'assets/fonts', file),
  ]
  return (
    candidates.find((candidate) => existsSync(candidate) && statSync(candidate).size > 10_000) ??
    null
  )
}

export function registerArabicFonts(doc: {
  registerFont: (name: string, src: string) => unknown
}): {
  bodyFont: string
  headFont: string
} {
  const regular = fontPath('NotoNaskhArabic-Regular.ttf')
  const bold = fontPath('NotoNaskhArabic-Bold.ttf') ?? regular
  if (regular) doc.registerFont('ar', regular)
  if (bold) doc.registerFont('ar-bold', bold)
  return {
    bodyFont: regular ? 'ar' : 'Helvetica',
    headFont: bold ? 'ar-bold' : regular ? 'ar' : 'Helvetica',
  }
}

const MAX_FIELD_CHARS = 2_000

// Bounded repetitions: an unbounded local part made this regex quadratic on long runs of
// punctuation in user-entered names and notes (ReDoS).
const LTR_CHUNK =
  /https?:\/\/[^\s]{1,2048}|[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,255}|[A-Za-z]+|\d+/g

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

const mirrorPairs = (text: string) => text.replace(/[()[\]{}<>]/g, (char) => MIRRORED[char] ?? char)

type Run = { text: string; dir: 'rtl' | 'ltr' }

function splitRuns(text: string): Run[] {
  const runs: Run[] = []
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

function withLayout<T>(doc: PdfTextDoc, script: string, direction: 'ltr' | 'rtl', fn: () => T): T {
  const font = doc._font
  if (!font?.layout) return fn()
  const original = font.layout
  font.layout = function layoutForced(this: unknown, text: string, features?: unknown) {
    return original.call(this, text, features, script, null, direction)
  }
  try {
    return fn()
  } finally {
    font.layout = original
  }
}

function runWidth(doc: PdfTextDoc, run: Run): number {
  return run.dir === 'ltr'
    ? withLayout(doc, 'latn', 'ltr', () => doc.widthOfString(run.text, DRAW))
    : doc.widthOfString(run.text, DRAW)
}

function wrap(doc: PdfTextDoc, logical: string, maxWidth: number): string[] {
  const words = logical.split(/\s+/).filter(Boolean)
  if (words.length === 0) return ['']
  const lines: string[] = []
  let current: string[] = []
  for (const word of words) {
    const trial = [...current, word].join(' ')
    const width = splitRuns(trial).reduce((sum, run) => sum + runWidth(doc, run), 0)
    if (current.length === 0 || width <= maxWidth) current.push(word)
    else {
      lines.push(current.join(' '))
      current = [word]
    }
  }
  if (current.length) lines.push(current.join(' '))
  return lines
}

/** Draws right-to-left text; returns the number of lines drawn. */
export function textAr(
  doc: object,
  text: string,
  x: number,
  y: number,
  options: { width?: number; align?: 'left' | 'center' | 'right'; lineGap?: number } = {},
): number {
  const pdf = doc as PdfTextDoc
  // No field legitimately needs more than this; capping keeps layout time bounded
  // when a stored value is abnormally long.
  const raw = String(text ?? '')
  const logical = raw.length > MAX_FIELD_CHARS ? `${raw.slice(0, MAX_FIELD_CHARS)}…` : raw
  const width = options.width
  const align = options.align ?? 'right'
  const lines = width != null ? wrap(pdf, logical, width) : [logical]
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
    visualRuns.forEach((run, index) => {
      if (run.dir === 'ltr') {
        withLayout(pdf, 'latn', 'ltr', () => pdf.text(run.text, drawX, cursorY, DRAW))
      } else {
        pdf.text(run.text, drawX, cursorY, DRAW)
      }
      drawX += widths[index] ?? 0
    })
    cursorY += lineHeight
  }
  return lines.length
}
