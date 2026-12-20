// Picks the frozen subset of a public suite from a calibration run of plain
// OpenCode. A task that plain OpenCode always passes or always fails cannot
// show a quality difference in either direction, so only tasks it passes
// sometimes go into the frozen subset. Tasks it always passes are still listed:
// they show the harness's token overhead and nothing else.
//
// Usage:
//   node harness/bench/harbor/public/calibrate.mjs <suite> <run-dir>... [--min 0.2] [--max 0.8] [--write]
//
// --write stores the frozen list in suites.json and regenerates the jobs.
// Freeze once, then leave the list alone: changing it breaks comparison with
// every earlier record.

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { findTrials, groupBy, parseTrial } from './lib.mjs'

const HERE = path.dirname(new URL(import.meta.url).pathname)
const SPEC = path.join(HERE, 'suites.json')
const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const i = args.indexOf(name)
  return i >= 0 ? Number(args[i + 1]) : fallback
}
const positional = args.filter((a, i) => !a.startsWith('--') && !['--min', '--max'].includes(args[i - 1]))
const [suiteName, ...roots] = positional
const spec = JSON.parse(fs.readFileSync(SPEC, 'utf8'))
const suite = spec.suites[suiteName]
if (!suite || roots.length === 0) {
  console.error('usage: calibrate.mjs <suite> <run-dir>... [--min 0.2] [--max 0.8] [--write]')
  process.exit(2)
}
const min = flag('--min', 0.2)
const max = flag('--max', 0.8)

const SCORED = new Set(['pass', 'fail', 'timeout', 'agent-error'])
const trials = findTrials(roots)
  .map(parseTrial)
  .filter((t) => t.arm === 'bare')
const byTask = groupBy(
  trials.filter((t) => SCORED.has(t.outcome)),
  (t) => t.task,
)

const rows = suite.pool.map((task) => {
  const list = byTask.get(task) ?? []
  const passes = list.filter((t) => t.pass).length
  return { task, passes, n: list.length, rate: list.length ? passes / list.length : null }
})
const missing = rows.filter((r) => r.n < suite.calibrationSamples)
const headroom = rows.filter((r) => r.n > 0 && r.rate >= min && r.rate <= max && r.rate > 0 && r.rate < 1)
const always = rows.filter((r) => r.n > 0 && r.rate === 1)
const never = rows.filter((r) => r.n > 0 && r.rate === 0)

for (const r of rows) {
  const tag = headroom.includes(r) ? 'frozen' : r.rate === 1 ? 'always passes' : r.rate === 0 ? 'never passes' : r.n ? 'outside band' : 'no scored trial'
  console.log(`${r.task.padEnd(32)} ${String(r.passes).padStart(2)}/${String(r.n).padEnd(2)} ${tag}`)
}
console.log(`\n${headroom.length} task(s) with headroom, ${always.length} always pass, ${never.length} never pass.`)
if (missing.length) {
  console.log(`${missing.length} task(s) have fewer than ${suite.calibrationSamples} scored trials: ${missing.map((r) => r.task).join(', ')}. Rerun them before freezing.`)
}
if (headroom.length < 8) {
  console.log('Fewer than 8 tasks with headroom: a pass-rate difference will not be measurable. Widen the pool or use a weaker model before freezing.')
}

if (args.includes('--write')) {
  if (missing.length) {
    console.error('calibrate.mjs: not writing, some tasks lack calibration trials')
    process.exit(1)
  }
  suite.frozen = headroom.map((r) => r.task)
  fs.writeFileSync(SPEC, `${JSON.stringify(spec, null, 2)}\n`)
  execFileSync(process.execPath, [path.join(HERE, 'make-jobs.mjs')], { stdio: 'inherit' })
  console.log(`calibrate.mjs: froze ${suite.frozen.length} task(s) in suites.json`)
}
