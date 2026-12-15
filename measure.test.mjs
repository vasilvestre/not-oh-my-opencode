import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { readMetrics, renderLint, renderMetrics, summarize } from './measure.mjs'

function fixture(lines) {
  const dir = mkdtempSync(join(tmpdir(), 'measure-'))
  const file = join(dir, 'metrics.jsonl')
  writeFileSync(file, lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n'))
  return file
}

test('summarize counts events and field combinations per plugin', () => {
  const summary = summarize([
    { ts: '2026-12-15T10:00:00Z', plugin: 'opencode-shell-guard', event: 'shell', action: 'rewrite', kind: 'cd' },
    { ts: '2026-12-15T10:01:00Z', plugin: 'opencode-shell-guard', event: 'shell', action: 'rewrite', kind: 'cd' },
    { ts: '2026-12-15T10:02:00Z', plugin: 'opencode-shell-guard', event: 'shell', action: 'block', kind: 'repeat' },
    { ts: '2026-12-15T10:03:00Z', plugin: 'opencode-tool-guard', event: 'match', rule: 'rm', mode: 'enforce' },
  ])
  const printed = renderMetrics(summary, { file: 'x', total: 4, malformed: 0 }).join('\n')
  assert.match(printed, /opencode-shell-guard {2}\(3\)/)
  assert.match(printed, /shell: 3 {2}\(action=rewrite, kind=cd x2; action=block, kind=repeat x1\)/)
  assert.match(printed, /opencode-tool-guard {2}\(1\)/)
  assert.match(printed, /match: 1 {2}\(mode=enforce, rule=rm x1\)/)
})

test('malformed lines are skipped and counted', () => {
  const file = fixture([
    { tool: 'x' },
    'not json',
    { ts: new Date().toISOString(), plugin: 'opencode-lsp', event: 'call', server: 'php' },
  ])
  const { lines, malformed } = readMetrics(file)
  assert.equal(malformed, 1)
  assert.equal(lines.length, 2)
})

test('--days keeps only recent events', () => {
  const file = fixture([
    { ts: '2020-01-01T00:00:00Z', plugin: 'opencode-lsp', event: 'old' },
    { ts: new Date().toISOString(), plugin: 'opencode-lsp', event: 'new' },
  ])
  const { lines } = readMetrics(file, { days: 7 })
  assert.deepEqual(lines.map((l) => l.event), ['new'])
})

test('a missing metrics file is reported, not crashed on', () => {
  const { missing, lines } = readMetrics('/nonexistent/measure.jsonl')
  assert.equal(missing, true)
  assert.equal(lines.length, 0)
  const printed = renderMetrics(summarize(lines), { file: 'x', missing: true }).join('\n')
  assert.match(printed, /file not found/)
})

test('lint report prints totals and findings', () => {
  const printed = renderLint({
    generatedAt: '2026-12-09T21:20:17.369Z',
    totals: { calls: 24705, sessions: 696 },
    findings: [{ severity: 'high', token: 'grep', bare: 9221, count: 9613, alternative: 'rg' }],
  }).join('\n')
  assert.match(printed, /24705 calls, 696 sessions/)
  assert.match(printed, /\[high\] grep: 9221 bare of 9613 calls -> rg/)
})
