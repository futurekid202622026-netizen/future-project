// Reads CodeQL SARIF output and fails on high/critical security findings.
// Used because GitHub code scanning (result upload) is not available for this
// private repository without GitHub Code Security.
//   node .github/scripts/codeql-gate.mjs <sarif-dir>
import { appendFileSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.argv[2] ?? 'sarif-results'
const THRESHOLD = 7.0 // CVSS-style security-severity: 7.0+ = high, 9.0+ = critical

const findings = []
for (const file of readdirSync(dir).filter((name) => name.endsWith('.sarif'))) {
  const sarif = JSON.parse(readFileSync(join(dir, file), 'utf8'))
  for (const run of sarif.runs ?? []) {
    const rules = new Map()
    for (const component of [run.tool?.driver, ...(run.tool?.extensions ?? [])]) {
      for (const rule of component?.rules ?? []) rules.set(rule.id, rule)
    }
    for (const result of run.results ?? []) {
      const rule = rules.get(result.ruleId) ?? {}
      const severity = Number(rule.properties?.['security-severity'] ?? 0)
      const location = result.locations?.[0]?.physicalLocation
      findings.push({
        severity,
        rule: result.ruleId,
        message: result.message?.text?.split('\n')[0] ?? '',
        where: `${location?.artifactLocation?.uri ?? '?'}:${location?.region?.startLine ?? '?'}`,
      })
    }
  }
}

/** Markdown table cell: escape backslashes first, then pipes, and drop newlines. */
function escapeCell(text) {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/[\r\n]+/g, ' ')
}

// Reviewed exceptions: every entry needs a rule, a path and a written reason.
const allowlist = JSON.parse(readFileSync(new URL('../codeql-allowlist.json', import.meta.url)))
for (const finding of findings) {
  const entry = allowlist.find(
    (item) => item.rule === finding.rule && finding.where.startsWith(`${item.path}:`),
  )
  if (entry) finding.allowed = entry.reason
}

findings.sort((a, b) => b.severity - a.severity)
const blocking = findings.filter((finding) => finding.severity >= THRESHOLD && !finding.allowed)

const lines = [
  `## CodeQL: ${findings.length} finding(s), ${blocking.length} high/critical`,
  '',
  ...(findings.length
    ? [
        '| Severity | Rule | Location | Message | Reviewed exception |',
        '| --- | --- | --- | --- | --- |',
        ...findings.map(
          (f) =>
            `| ${f.severity || '-'} | ${f.rule} | ${f.where} | ${escapeCell(f.message)} | ${f.allowed ? escapeCell(f.allowed) : ''} |`,
        ),
      ]
    : ['No findings.']),
  '',
]
const summary = lines.join('\n')
process.stdout.write(summary)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary)

if (blocking.length > 0) {
  process.stderr.write(`\n${blocking.length} high/critical CodeQL finding(s) — failing.\n`)
  process.exit(1)
}
