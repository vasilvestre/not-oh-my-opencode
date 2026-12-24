// Picks the frozen subset of a public suite from a calibration run of plain
// OpenCode.
//
// Two modes:
// - `headroom` keeps the tasks plain OpenCode passes only sometimes. Only those
//   can show the harness raising the pass rate. It needs a model that fails
//   often enough to leave at least 8 such tasks.
// - `cost` (the default) keeps every task, whatever plain OpenCode scored,
//   except the ones whose median input exceeds --max-input. With a model that
//   passes nearly everything, the measurable claims are that the harness keeps
//   the pass rate (non-inferiority) and what it changes in tokens per solved
//   task. Every task informs both, and a task plain OpenCode never passes is
//   where the harness could still win. The token cap drops tasks that would
//   dominate the budget and the means, like one 12M-token trial.
//
// Usage:
//   node harness/bench/harbor/public/calibrate.mjs <hard|easy> <run-dir>...
//        [--mode cost|headroom] [--max-input 4000000] [--min 0.2] [--max 0.8]
//        [--arms 3]
//
// The first argument is a list of bench.json, the pool. --arms only sizes the
// budget estimate of the main run. It prints the list to paste as `full` in
// bench.json. Freeze once, then leave the list alone: changing it breaks
// comparison with every earlier record.

import fs from 'node:fs'
import { findTrials, groupBy, parseTrial, quantile } from './lib.mjs'

const bench = JSON.parse(fs.readFileSync(process.env.PUBLIC_BENCH ?? new URL('./bench.json', import.meta.url), 'utf8'))
const CALIBRATION_SAMPLES = 3
const args = process.argv.slice(2)
const VALUE_FLAGS = ['--min', '--max', '--mode', '--max-input', '--arms']
const flag = (name, fallback) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : fallback
}
const positional = args.filter((a, i) => !a.startsWith('--') && !VALUE_FLAGS.includes(args[i - 1]))
const [listName, ...roots] = positional
const pool = bench.tasks[listName]
const mode = flag('--mode', 'cost')
if (!pool || roots.length === 0 || !['cost', 'headroom'].includes(mode)) {
  console.error('usage: calibrate.mjs <hard|easy> <run-dir>... [--mode cost|headroom] [--max-input N] [--min 0.2] [--max 0.8] [--arms 3]')
  process.exit(2)
}
const min = Number(flag('--min', 0.2))
const max = Number(flag('--max', 0.8))
const maxInput = Number(flag('--max-input', 4_000_000))
const arms = Number(flag('--arms', 3))

const SCORED = new Set(['pass', 'fail', 'timeout', 'agent-error'])
const trials = findTrials(roots)
  .map(parseTrial)
  .filter((t) => t.arm === 'bare')
const byTask = groupBy(
  trials.filter((t) => SCORED.has(t.outcome)),
  (t) => t.task,
)

const k = (n) => (n === null || !Number.isFinite(n) ? '–' : n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : `${Math.round(n / 1e3)}k`)

const rows = pool.map((full) => {
  const task = full.replace(/^.*\//, '')
  const list = byTask.get(task) ?? []
  const passes = list.filter((t) => t.pass).length
  return {
    full,
    task,
    passes,
    n: list.length,
    rate: list.length ? passes / list.length : null,
    input: quantile(
      list.map((t) => t.tokens.input),
      0.5,
    ),
  }
})
const missing = rows.filter((r) => r.n < CALIBRATION_SAMPLES)
const tooBig = (r) => Number.isFinite(r.input) && r.input > maxInput
const headroom = (r) => r.n > 0 && r.rate > 0 && r.rate < 1 && r.rate >= min && r.rate <= max
const frozen = rows.filter((r) => r.n > 0 && !tooBig(r) && (mode === 'cost' || headroom(r)))

for (const r of rows) {
  const why = tooBig(r)
    ? `dropped, median input over ${k(maxInput)}`
    : r.n === 0
      ? 'no scored trial'
      : mode === 'headroom' && !headroom(r)
        ? 'dropped, no headroom'
        : r.rate === 1
          ? 'frozen, always passes (cost and non-inferiority)'
          : r.rate === 0
            ? 'frozen, never passes (room for the harness)'
            : 'frozen, passes sometimes (headroom)'
  console.log(`${r.task.padEnd(34)} ${String(r.passes).padStart(2)}/${String(r.n).padEnd(2)} ${k(r.input).padStart(7)}  ${why}`)
}

const sometimes = frozen.filter((r) => r.rate > 0 && r.rate < 1).length
const budget = frozen.reduce((total, r) => total + (r.input ?? 0), 0) * bench.samples * arms
console.log(
  `\n${mode} mode: ${frozen.length} task(s) frozen, ${sometimes} with headroom. ` +
    `Main run estimate: ${bench.samples} samples × ${arms} arms ≈ ${k(budget)} input tokens at plain OpenCode's medians; harness arms send more.`,
)
if (missing.length) {
  console.log(`${missing.length} task(s) have fewer than ${CALIBRATION_SAMPLES} scored trials: ${missing.map((r) => r.task).join(', ')}.`)
}
if (mode === 'headroom' && frozen.length < 8) {
  console.log('Fewer than 8 tasks with headroom: a pass-rate gain will not be measurable. Use --mode cost, or a weaker model.')
}

console.log(`\n"full": ${JSON.stringify(frozen.map((r) => r.full), null, 2)}`)
