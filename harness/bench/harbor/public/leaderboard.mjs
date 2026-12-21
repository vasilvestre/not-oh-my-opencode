// Prints a leaderboard from results/history.jsonl: one row per recorded run
// and arm, ranked by score inside each suite and subset. Scores from different
// subsets are never ranked together: a frozen subset is a different exam.
//
// Usage: node harness/bench/harbor/public/leaderboard.mjs [--suite tb21] [--subset main] [--latest] [--history file]
//   --latest keeps only the newest record per model, OpenCode version and arm.

import fs from 'node:fs'
import path from 'node:path'

const HERE = path.dirname(new URL(import.meta.url).pathname)
const args = process.argv.slice(2)
const flag = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const file = flag('--history') ?? path.join(HERE, 'results', 'history.jsonl')
const records = fs.existsSync(file)
  ? fs
      .readFileSync(file, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
  : []
if (records.length === 0) {
  console.log('leaderboard: no record yet. Run report.mjs with --record after a run.')
  process.exit(0)
}

const pct = (x) => (x === null || x === undefined || !Number.isFinite(x) ? '–' : `${(x * 100).toFixed(1)}%`)
const k = (n) =>
  n === null || n === undefined || !Number.isFinite(n)
    ? '–'
    : n >= 1e6
      ? `${(n / 1e6).toFixed(2)}M`
      : n >= 1e3
        ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k`
        : n.toFixed(0)
const money = (x) => (x === null || x === undefined || !Number.isFinite(x) ? '–' : `$${x.toFixed(3)}`)

let rows = []
for (const r of records) {
  if (flag('--suite') && r.suite !== flag('--suite')) continue
  if (flag('--subset') && r.subset !== flag('--subset')) continue
  for (const [arm, s] of Object.entries(r.summary ?? {})) {
    rows.push({
      group: `${r.suite ?? '?'} / ${r.subset ?? '?'}`,
      date: String(r.recordedAt ?? '').slice(0, 10),
      at: r.recordedAt ?? '',
      model: r.model ?? '?',
      opencode: r.opencodeVersion ?? '?',
      commit: r.commit ?? '?',
      arm,
      score: s.passRate,
      ci: s.passCI ?? [null, null],
      trials: s.scored,
      tasks: s.tasks,
      peak: s.peakContext ?? {},
      inputPerTrial: s.input?.mean,
      outputPerTrial: s.output?.mean,
      tokensPerPass: s.passes ? ((s.input?.total ?? 0) + (s.output?.total ?? 0)) / s.passes : null,
      costPerPass: s.costPerPass,
      delta: r.paired?.[arm]?.passDelta ?? null,
      perSolve: r.paired?.[arm]?.tokensPerPass ?? null,
      // The harness commit of a versioned arm, else the report's checkout.
      harnessCommit: Object.entries(r.harness ?? {}).find(([v]) => arm.endsWith(`-${v}`))?.[1]?.commit ?? null,
      costSolve: r.paired?.[arm]?.costPerPass ?? null,
      baseline: r.baseline,
    })
  }
}

if (args.includes('--latest')) {
  const newest = new Map()
  for (const row of rows) {
    const key = `${row.group}|${row.model}|${row.opencode}|${row.arm}`
    if (!newest.has(key) || newest.get(key).at < row.at) newest.set(key, row)
  }
  rows = [...newest.values()]
}

const groups = new Map()
for (const row of rows) {
  if (!groups.has(row.group)) groups.set(row.group, [])
  groups.get(row.group).push(row)
}

const out = ['# Leaderboard', '']
for (const [group, list] of groups) {
  list.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || (a.tokensPerPass ?? Infinity) - (b.tokensPerPass ?? Infinity))
  out.push(`## ${group}`)
  out.push('')
  out.push('| Rank | Model | Arm | Score (95% CI) | vs baseline (95% CI) | Tokens per solve vs baseline | Cost per solve vs baseline | Tasks × trials | Peak context median / max | Input per trial | Output per trial | Tokens per pass | Cost per pass | OpenCode | Commit | Date |')
  out.push('| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- | --- |')
  list.forEach((row, i) => {
    const d = row.delta
    const delta =
      row.arm === row.baseline || !d
        ? '–'
        : `${d.point >= 0 ? '+' : ''}${(d.point * 100).toFixed(1)} pt (${(d.low * 100).toFixed(1)} – ${(d.high * 100).toFixed(1)})`
    const perSolve = row.arm === row.baseline || !row.perSolve ? '–' : `${row.perSolve.point.toFixed(2)}× (${row.perSolve.low.toFixed(2)}–${row.perSolve.high.toFixed(2)})`
    const costSolve = row.arm === row.baseline || !row.costSolve ? '–' : `${row.costSolve.point.toFixed(2)}× (${row.costSolve.low.toFixed(2)}–${row.costSolve.high.toFixed(2)})`
    out.push(
      `| ${i + 1} | \`${row.model}\` | ${row.arm} | **${pct(row.score)}** (${pct(row.ci[0])}–${pct(row.ci[1])}) | ${delta} | ${perSolve} | ${costSolve} | ${row.tasks} × ${row.tasks ? (row.trials / row.tasks).toFixed(1) : '–'} | ${k(row.peak.median)} / ${k(row.peak.max)} | ${k(row.inputPerTrial)} | ${k(row.outputPerTrial)} | ${k(row.tokensPerPass)} | ${money(row.costPerPass)} | ${row.opencode} | ${row.harnessCommit ?? row.commit} | ${row.date} |`,
    )
  })
  out.push('')
}
out.push('Score: share of scored trials the hidden tests accept on that subset. Ties rank the cheaper row first. A delta whose interval crosses 0 is not a measured difference.')
console.log(out.join('\n'))
