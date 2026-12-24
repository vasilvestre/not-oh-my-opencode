#!/usr/bin/env node
// Reads the plugin metrics JSONL written when a plugin has `"log": true` (or
// OPENCODE_PLUGIN_LOG is set), plus an opencode-lint report, and prints one
// effect table. Deterministic: same input, same output, no model call.

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const EXPECTED = [
  'opencode-agent-presets',
  'opencode-comment-checker',
  'opencode-dream-memory',
  'opencode-hashline-edit',
  'opencode-lsp',
  'opencode-lsp-suggest',
  'opencode-mcp-lazy',
  'opencode-plain-style',
  'opencode-provider-tuning',
  'opencode-shell-guard',
  'opencode-skill-scope',
  'opencode-todo-enforcer',
  'opencode-tool-guard',
]

const DEFAULT_DB = join(homedir(), '.local/share/opencode/opencode.db')
const DEFAULT_METRICS = join(homedir(), '.local/share/opencode/plugin-metrics.jsonl')

function parseArgs(argv) {
  const args = { metrics: process.env.OPENCODE_PLUGIN_LOG || DEFAULT_METRICS, lint: process.env.OPENCODE_LINT_REPORT || '', days: null, rollout: false, db: DEFAULT_DB }
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]
    if (flag === '--metrics') args.metrics = argv[++i]
    else if (flag === '--lint') args.lint = argv[++i]
    else if (flag === '--days') args.days = Number(argv[++i])
    else if (flag === '--rollout') args.rollout = true
    else if (flag === '--db') args.db = argv[++i]
    else if (flag === '--help' || flag === '-h') args.help = true
    else throw new Error(`unknown argument: ${flag}`)
  }
  if (args.metrics === true || args.metrics === '1') args.metrics = DEFAULT_METRICS
  return args
}

function usage() {
  return `Usage: node measure.mjs [--metrics <jsonl>] [--lint <report.json>] [--days <n>] [--rollout [--db <opencode.db>]]

  --metrics  plugin metrics file (default $OPENCODE_PLUGIN_LOG or ${DEFAULT_METRICS})
  --lint     opencode-lint report.json (default $OPENCODE_LINT_REPORT, optional)
  --days     keep only events from the last n days
  --rollout  compare the sessions with and without each plugin that has a rollout
  --db       OpenCode database, opened read-only (default ${DEFAULT_DB})
`
}

export function readMetrics(file, { days = null, now = Date.now() } = {}) {
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return { lines: [], malformed: 0, missing: true }
  }
  const cutoff = days ? now - days * 86400000 : null
  const lines = []
  let malformed = 0
  for (const raw of text.split('\n')) {
    if (!raw.trim()) continue
    let entry
    try {
      entry = JSON.parse(raw)
    } catch {
      malformed++
      continue
    }
    if (cutoff !== null) {
      const ts = Date.parse(entry.ts ?? '')
      if (!Number.isFinite(ts) || ts < cutoff) continue
    }
    lines.push(entry)
  }
  return { lines, malformed, missing: false }
}

function comboKey(entry) {
  return Object.keys(entry)
    .filter((k) => k !== 'ts' && k !== 'plugin' && k !== 'event')
    .sort()
    .map((k) => `${k}=${typeof entry[k] === 'object' ? JSON.stringify(entry[k]) : entry[k]}`)
    .join(', ')
}

export function summarize(lines) {
  const plugins = new Map()
  for (const entry of lines) {
    if (!entry || typeof entry.plugin !== 'string') continue
    const plugin = entry.plugin.replace(/^@vasilvestre\//, '')
    const event = String(entry.event ?? 'unknown')
    if (!plugins.has(plugin)) plugins.set(plugin, new Map())
    const events = plugins.get(plugin)
    if (!events.has(event)) events.set(event, { count: 0, combos: new Map() })
    const stat = events.get(event)
    stat.count++
    const key = comboKey(entry)
    stat.combos.set(key, (stat.combos.get(key) ?? 0) + 1)
  }
  return plugins
}

export function renderMetrics(summary, { file, malformed = 0, missing = false, total = 0 }) {
  const out = []
  out.push(`Metrics: ${file}`)
  if (missing) {
    out.push('  file not found: turn on "log": true in the harness, or set OPENCODE_PLUGIN_LOG')
  } else {
    out.push(`  ${total} events, ${malformed} malformed lines`)
  }
  const present = [...summary.keys()].sort()
  if (!present.length && !missing) out.push('  no plugin events yet')
  for (const plugin of present) {
    const events = summary.get(plugin)
    const pluginTotal = [...events.values()].reduce((n, s) => n + s.count, 0)
    out.push(`${plugin}  (${pluginTotal})`)
    const sorted = [...events.entries()].sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))
    for (const [event, stat] of sorted) {
      const top = [...stat.combos.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 4)
        .map(([key, count]) => (key ? `${key} x${count}` : `x${count}`))
        .join('; ')
      out.push(`  ${event}: ${stat.count}${top ? `  (${top})` : ''}`)
    }
  }
  const missingPlugins = EXPECTED.filter((p) => !summary.has(p))
  const measured = EXPECTED.length - missingPlugins.length
  out.push(`Measured plugins: ${measured}/${EXPECTED.length}${missingPlugins.length ? `, silent: ${missingPlugins.join(', ')}` : ''}`)
  return out
}

export function renderLint(report) {
  const out = []
  out.push(`Lint: ${report.generatedAt ?? 'unknown date'}`)
  const totals = report.totals ?? {}
  out.push(`  ${totals.calls ?? '?'} calls, ${totals.sessions ?? '?'} sessions`)
  const findings = Array.isArray(report.findings) ? report.findings : []
  for (const f of findings.slice(0, 8)) {
    const count = f.bare !== undefined ? `${f.bare} bare of ${f.count ?? '?'} calls` : `${f.count ?? '?'} calls`
    out.push(`  [${f.severity ?? '?'}] ${f.token}: ${count}${f.alternative ? ` -> ${f.alternative}` : ''}`)
  }
  if (!findings.length && Array.isArray(report.histogram)) {
    for (const h of report.histogram.slice(0, 8)) {
      out.push(`  ${h.token}: bare ${h.bare ?? '?'} of ${h.count ?? '?'}${h.alternative ? ` -> ${h.alternative}` : ''}`)
    }
  }
  return out
}

// One group per plugin, model and side of the draw. A session counts with its
// subagents. The database has what OpenCode records for every session, so the
// side without the plugin is measured the same way.
export function compareRollout(lines, db) {
  const drawn = new Map()
  for (const e of lines) {
    if (e.event === 'rollout' && e.root) drawn.set(`${e.plugin} ${e.sessionID}`, e)
  }
  const session = db.prepare('SELECT model, tokens_input + tokens_cache_read + tokens_cache_write AS input, tokens_output AS output, cost FROM session_v2 WHERE id = ?')
  const edits = db.prepare(`SELECT count(*) AS calls, coalesce(sum(json_extract(data, '$.state.status') = 'error'), 0) AS failed
    FROM session_part WHERE session_id = ? AND type = 'tool'
    AND json_extract(data, '$.name') IN ('edit', 'hashline_edit', 'write', 'patch')`)
  const skills = db.prepare(`SELECT count(*) AS loads FROM session_part WHERE session_id = ? AND type = 'tool'
    AND json_extract(data, '$.name') = 'skill' AND json_extract(data, '$.state.status') = 'completed'`)
  const roots = new Map()
  for (const e of drawn.values()) {
    const row = session.get(e.sessionID)
    if (!row) continue
    const key = `${e.plugin} ${e.root}`
    const root = roots.get(key) ?? { plugin: e.plugin, on: e.on, model: 'unknown', input: 0, output: 0, cost: 0, calls: 0, failed: 0, loads: 0 }
    if (e.sessionID === e.root && row.model) root.model = JSON.parse(row.model).id
    const { calls, failed } = edits.get(e.sessionID)
    root.input += row.input
    root.output += row.output
    root.loads += skills.get(e.sessionID).loads
    root.cost += row.cost
    root.calls += calls
    root.failed += failed
    roots.set(key, root)
  }
  const groups = new Map()
  for (const root of roots.values()) {
    const key = [root.plugin, root.model, root.on ? 'on' : 'off'].join(' ')
    groups.set(key, [...(groups.get(key) ?? []), root])
  }
  return groups
}

const median = (values) => {
  const s = [...values].sort((a, b) => a - b)
  return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2
}

export function renderRollout(groups) {
  if (!groups.size) return ['Rollout: no session drawn yet. Set "rollout" and "log": true on a plugin.']
  const out = ['Rollout: sessions with (on) and without (off) the plugin, medians per session']
  for (const [key, roots] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    const total = (k) => roots.reduce((n, r) => n + r[k], 0)
    const rate = total('calls') ? `${((100 * total('failed')) / total('calls')).toFixed(1)}%` : 'n/a'
    out.push(
      `  ${key}: ${roots.length} sessions, ${total('calls')} edits, ${rate} failed, ${total('loads')} skill loads, ` +
        `${Math.round(median(roots.map((r) => r.input)))} input tokens, ${Math.round(median(roots.map((r) => r.output)))} output tokens, $${median(roots.map((r) => r.cost)).toFixed(4)}`,
    )
  }
  return out
}

async function main() {
  let args
  try {
    args = parseArgs(process.argv.slice(2))
  } catch (error) {
    console.error(`measure: ${error.message}\n${usage()}`)
    process.exit(2)
  }
  if (args.help) {
    process.stdout.write(usage())
    return
  }
  const { lines, malformed, missing } = readMetrics(args.metrics, { days: args.days })
  if (args.rollout) {
    // Imported here: node:sqlite needs Node 22.5, the rest of the script does not.
    const { DatabaseSync } = await import('node:sqlite')
    console.log(renderRollout(compareRollout(lines, new DatabaseSync(args.db, { readOnly: true }))).join('\n'))
    return
  }
  console.log(renderMetrics(summarize(lines), { file: args.metrics, malformed, missing, total: lines.length }).join('\n'))
  if (args.lint) {
    let report
    try {
      report = JSON.parse(readFileSync(args.lint, 'utf8'))
    } catch (error) {
      console.error(`measure: cannot read lint report ${args.lint}: ${error.message}`)
      process.exit(1)
    }
    console.log('')
    console.log(renderLint(report).join('\n'))
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
