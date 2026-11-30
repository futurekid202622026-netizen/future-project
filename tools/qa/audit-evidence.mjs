import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')
const matrixPath = resolve(root, 'docs/audit-matrix.md')
const { records, date } = JSON.parse(
  readFileSync(resolve(root, 'docs/audit-verification.json'), 'utf8'),
)
const evidenceDate = new Intl.DateTimeFormat('ar-EG', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  numberingSystem: 'latn',
  timeZone: 'Africa/Cairo',
}).format(new Date(`${date}T12:00:00Z`))
let matrix = readFileSync(matrixPath, 'utf8')
const ids = [...matrix.matchAll(/^## ([A-Z0-9]+-\d{3})\r?$/gm)].map((match) => match[1])
if (ids.length !== 55 || new Set(ids).size !== 55 || records.length !== 55)
  throw new Error('The audit must retain exactly 55 unique findings.')
const byId = new Map(records.map((record) => [record.id, record]))
if (byId.size !== 55) throw new Error('Duplicate verification ID.')
for (const id of ids) {
  const record = byId.get(id)
  if (!record || !record.evidence || !record.remaining || !record.files.length)
    throw new Error(`Missing evidence or explicit limitations: ${id}`)
  for (const file of record.files)
    if (!existsSync(resolve(root, file))) throw new Error(`Missing evidence file: ${id} ${file}`)
}
if (process.argv.includes('--write')) {
  matrix = matrix.replace(
    /^حقول \*\*الحل\*\*.*$/m,
    `حقول **الحل** و**التحقق المطلوب** تحفظ معايير القبول الأصلية. الحالات الحالية أدناه مسندة إلى [audit-verification.json](audit-verification.json) بتاريخ ${evidenceDate}: Verified locally يعني تحقق الإصلاح محلياً، وImplemented / partial acceptance يعني تنفيذ الإصلاح مع فجوة قبول محددة، وDeferred يعني تأجيلاً معللاً. لا تعني أي حالة جاهزية إنتاج أو شهادة WCAG. تقرير النتائج: [audit-engineering-report.md](audit-engineering-report.md).`,
  )
  matrix = matrix.replace(
    /^(\| \[([A-Z0-9]+-\d{3})\].*)\|[^|]*\|\r?$/gm,
    (_line, before, id) => `${before}| ${byId.get(id).status} |`,
  )
  matrix = matrix.replace(
    /^## ([A-Z0-9]+-\d{3})\r?\n[\s\S]*?(?=^## |$(?![\s\S]))/gm,
    (section, id) => {
      const record = byId.get(id)
      section = section.replace(
        /^- \*\*(?:الملفات الحالية|التحقق الفعلي|الحدود المتبقية):\*\*.*\r?\n/gm,
        '',
      )
      const files = record.files.map((file) => `[${file}](<../${file}>)`).join('؛ ')
      return section.replace(
        /^- \*\*الحالة الحالية للدليل:\*\*.*$/m,
        `- **الحالة الحالية للدليل:** ${record.status}\n- **الملفات الحالية:** ${files}\n- **التحقق الفعلي:** ${record.evidence}\n- **الحدود المتبقية:** ${record.remaining}`,
      )
    },
  )
  writeFileSync(matrixPath, matrix)
}
const counts = records.reduce((result, record) => {
  result[record.status] = (result[record.status] ?? 0) + 1
  return result
}, {})
console.log(JSON.stringify({ findings: ids.length, counts, evidenceFilesExist: true }))
