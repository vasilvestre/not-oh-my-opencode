// Estimates each harness switch's effect from a factorial run: what turning
// it on changes in the first request, in input and cost per trial, and in the
// pass rate.
//
// In the 2^(7-3) design each switch is on in 8 configurations and off in the
// other 8, and the other switches are balanced across both halves. A switch's
// effect is the on half against the off half, task by task, every task
// weighing the same. The 95% intervals resample tasks, then trials inside each
// task and configuration.
//
// Usage:
//   node harness/bench/harbor/public/effects.mjs <run-dir>... [--price in=,cache=,out=] [--margin 10] [--json]

import fs from 'node:fs'
import path from 'node:path'
import { findTrials, mean, parseTrial, quantile, rng } from './lib.mjs'

const args = process.argv.slice(2)
const VALUE_FLAGS = ['--price', '--margin']
const flag = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const roots = args.filter((a, i) => !a.startsWith('--') && !VALUE_FLAGS.includes(args[i - 1]))
if (roots.length === 0) {
  console.error('usage: effects.mjs <run-dir>... [--price in=,cache=,out=] [--margin 10] [--json]')
  process.exit(2)
}
const price = flag('--price')
  ? Object.fromEntries(
      flag('--price')
        .split(',')
        .map((kv) => kv.split('='))
        .map(([key, value]) => [key, Number(value)]),
    )
  : null
const margin = Number(flag('--margin') ?? 10) / 100

const SCORED = new Set(['pass', 'fail', 'timeout', 'agent-error'])
const trials = findTrials(roots)
  .map(parseTrial)
  .filter((t) => t.factors && SCORED.has(t.outcome))
if (trials.length === 0) {
  console.error(`effects.mjs: no scored factorial trial under ${roots.join(', ')}`)
  process.exit(1)
}

const cost = (t) =>
  price && Number.isFinite(t.tokens.rawInput)
    ? (t.tokens.rawInput * (price.in ?? 0) + t.tokens.cacheRead * (price.cache ?? 0) + t.tokens.output * (price.out ?? 0)) / 1e6
    : null
const METRICS = {
  firstRequest: (t) => t.tokens.firstRequest,
  input: (t) => t.tokens.input,
  cost,
  pass: (t) => (t.pass ? 1 : 0),
}

// cells: task -> arm -> trials. Every arm keeps its switch levels.
const factorNames = Object.keys(trials[0].factors)
const levels = new Map()
const cells = new Map()
for (const t of trials) {
  levels.set(t.arm, t.factors)
  if (!cells.has(t.task)) cells.set(t.task, new Map())
  const byArm = cells.get(t.task)
  if (!byArm.has(t.arm)) byArm.set(t.arm, [])
  byArm.get(t.arm).push(t)
}
const tasks = [...cells.keys()].sort()
const arms = [...levels.keys()].sort()

// For one switch and one metric: per task, the mean over the "on" arms of each
// arm's mean, and the same for "off". Returns [on, off] averaged over tasks.
function halves(sample, factor, metric) {
  const on = []
  const off = []
  for (const [task, byArm] of sample) {
    const side = { on: [], off: [] }
    for (const [arm, list] of byArm) {
      const value = mean(list.map(METRICS[metric]))
      if (Number.isFinite(value)) side[levels.get(arm)[factor] ? 'on' : 'off'].push(value)
    }
    if (side.on.length && side.off.length) {
      on.push(mean(side.on))
      off.push(mean(side.off))
    }
    void task
  }
  return [mean(on), mean(off)]
}

const statistic = {
  firstRequest: ([on, off]) => on - off,
  input: ([on, off]) => (off ? on / off : null),
  cost: ([on, off]) => (off ? on / off : null),
  pass: ([on, off]) => on - off,
}

const sampleOf = (pick) =>
  new Map(
    pick(tasks).map((task, i) => {
      const byArm = cells.get(task)
      return [`${task}#${i}`, new Map([...byArm].map(([arm, list]) => [arm, pick(list)]))]
    }),
  )

const random = rng(7)
const draw = (list) => list.map(() => list[Math.floor(random() * list.length)])
const ITERATIONS = 2000
const metrics = Object.keys(METRICS).filter((m) => m !== 'cost' || price)
const results = {}
for (const factor of factorNames) {
  results[factor] = {}
  for (const metric of metrics) {
    const point = statistic[metric](halves(sampleOf((x) => x), factor, metric))
    const draws = []
    for (let i = 0; i < ITERATIONS; i += 1) {
      const value = statistic[metric](halves(sampleOf(draw), factor, metric))
      if (Number.isFinite(value)) draws.push(value)
    }
    results[factor][metric] = { point, low: quantile(draws, 0.025), high: quantile(draws, 0.975) }
  }
}

function reading(r) {
  const p = r.pass
  const c = r.cost ?? r.input
  if (p && Number.isFinite(p.low) && p.low > 0) return 'raises the pass rate'
  if (p && Number.isFinite(p.high) && p.high < -margin) return 'lowers the pass rate'
  if (c && Number.isFinite(c.low) && c.low > 1) {
    return p && Number.isFinite(p.high) && p.high < margin ? 'costs more, no score gain above the margin' : 'costs more; score gain not ruled out'
  }
  if (c && Number.isFinite(c.high) && c.high < 1) return 'saves cost'
  return 'no measured effect'
}

if (args.includes('--json')) {
  console.log(JSON.stringify({ tasks: tasks.length, arms: arms.length, trials: trials.length, margin, price, results }, null, 2))
  process.exit(0)
}

const fmt = (n, d = 2) => (n === null || n === undefined || !Number.isFinite(n) ? '–' : n.toFixed(d))
const ratio = (r) => (r ? `${fmt(r.point)}× (${fmt(r.low)}–${fmt(r.high)})` : '–')
const pts = (r) =>
  r ? `${r.point >= 0 ? '+' : ''}${fmt(r.point * 100, 1)} pt (${fmt(r.low * 100, 1)} – ${fmt(r.high * 100, 1)})` : '–'
const tok = (r) => (r ? `${r.point >= 0 ? '+' : ''}${Math.round(r.point)}` : '–')

const lines = []
lines.push(`# Harness switch effects: ${roots.map((r) => path.basename(path.resolve(r))).join(', ')}`)
lines.push('')
lines.push(
  `${trials.length} scored trials, ${tasks.length} tasks, ${arms.length} configurations. Each switch: the 8 configurations with it on against the 8 with it off, task by task. Ratios below 1× save; an interval that crosses 1× or 0 is not a measured effect. Score margin: ${fmt(margin * 100, 0)} points.`,
)
lines.push('')
lines.push(`| Switch | First request (tokens) | Input per trial | ${price ? 'Cost per trial | ' : ''}Pass rate | Reading |`)
lines.push(`| --- | ---: | ---: | ${price ? '---: | ' : ''}---: | --- |`)
for (const factor of factorNames) {
  const r = results[factor]
  lines.push(`| ${factor} | ${tok(r.firstRequest)} | ${ratio(r.input)} | ${price ? `${ratio(r.cost)} | ` : ''}${pts(r.pass)} | ${reading(r)} |`)
}
lines.push('')
lines.push('A switch that costs more with no score gain is a candidate to drop. Check the winner on the frozen list with `run.mjs <suite> main` before adopting it.')
console.log(lines.join('\n'))

// Keep the arm-to-switch table next to the run, for later reading.
for (const root of roots) {
  try {
    fs.writeFileSync(
      path.join(root, 'factors.json'),
      `${JSON.stringify(Object.fromEntries(arms.map((arm) => [arm, levels.get(arm)])), null, 2)}\n`,
    )
  } catch {}
}
