// Reports one or more public-suite runs: quality and cost per arm, then each
// arm paired against a baseline arm task by task, with 95% intervals.
//
// Usage:
//   node harness/bench/harbor/public/report.mjs <run-dir>... [--baseline bare]
//        [--price in=<usd>,cache=<usd>,out=<usd>] [--json] [--record]
//
// Prices are dollars per million tokens: raw input, cache read, output.
// --record appends the summary to public/results/history.jsonl, the durable
// record that later runs are compared against.

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {
  findTrials,
  groupBy,
  mean,
  nonInferiority,
  pairedBootstrap,
  parseTrial,
  passDelta,
  quantile,
  tokenRatio,
  perPassRatio,
  tokensPerPassRatio,
  wilson,
} from './lib.mjs'

const HERE = path.dirname(new URL(import.meta.url).pathname)
const args = process.argv.slice(2)
const flag = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const roots = args.filter((a, i) => !a.startsWith('--') && !['--baseline', '--price', '--margin'].includes(args[i - 1]))
// Non-inferiority margin in pass-rate points: how much worse than the
// baseline still counts as the same.
const margin = Number(flag('--margin') ?? 10) / 100
if (roots.length === 0) {
  console.error('usage: report.mjs <run-dir>... [--baseline bare] [--price in=,cache=,out=] [--json] [--record]')
  process.exit(2)
}

const price = flag('--price')
  ? Object.fromEntries(
      flag('--price')
        .split(',')
        .map((kv) => kv.split('='))
        .map(([k, v]) => [k, Number(v)]),
    )
  : null
const cost = (t) =>
  price && Number.isFinite(t.tokens.rawInput)
    ? ((t.tokens.rawInput * (price.in ?? 0) + t.tokens.cacheRead * (price.cache ?? 0) + t.tokens.output * (price.out ?? 0)) /
      1e6)
    : null

const trials = findTrials(roots).map(parseTrial)
if (trials.length === 0) {
  console.error(`report.mjs: no trial under ${roots.join(', ')}`)
  process.exit(1)
}
// run.json sits in the run directory; a report on one job directory finds it
// one level up.
const manifests = roots.map((r) => {
  for (const dir of [r, path.dirname(path.resolve(r))]) {
    try {
      return JSON.parse(fs.readFileSync(path.join(dir, 'run.json'), 'utf8'))
    } catch {}
  }
  return null
})

const SCORED = new Set(['pass', 'fail', 'timeout', 'agent-error'])
const byArm = groupBy(trials, (t) => t.arm)
const arms = [...byArm.keys()].sort()
const baseline = flag('--baseline') ?? (arms.includes('bare') ? 'bare' : arms[0])

const fmt = (n, digits = 0) => (n === null || n === undefined || !Number.isFinite(n) ? '–' : n.toFixed(digits))
const k = (n) => (n === null || !Number.isFinite(n) ? '–' : n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e4 ? `${(n / 1e3).toFixed(0)}k` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : n.toFixed(0))
const pct = (x) => (x === null || !Number.isFinite(x) ? '–' : `${(x * 100).toFixed(0)}%`)
const signed = (x, unit = 'pt') => (x === null || !Number.isFinite(x) ? '–' : `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)} ${unit}`)

const summary = {}
for (const arm of arms) {
  const all = byArm.get(arm)
  const scored = all.filter((t) => SCORED.has(t.outcome))
  const passes = scored.filter((t) => t.pass).length
  const tasks = groupBy(scored, (t) => t.task)
  const counts = Object.fromEntries(['pass', 'fail', 'timeout', 'agent-error', 'provider', 'infra'].map((o) => [o, all.filter((t) => t.outcome === o).length]))
  // A trial can hit the agent timeout and still pass: the verifier grades the
  // state the agent left. Count every timeout, and how many still passed.
  counts.timeoutAll = scored.filter((t) => t.exceptionType === 'AgentTimeoutError').length
  counts.timeoutPassed = scored.filter((t) => t.exceptionType === 'AgentTimeoutError' && t.pass).length
  const input = scored.map((t) => t.tokens.input)
  const output = scored.map((t) => t.tokens.output)
  const costs = scored.map(cost)
  summary[arm] = {
    trials: all.length,
    scored: scored.length,
    passes,
    passRate: scored.length ? passes / scored.length : null,
    passCI: wilson(passes, scored.length),
    taskMeanPassRate: mean([...tasks.values()].map((list) => mean(list.map((t) => (t.pass ? 1 : 0))))),
    tasks: tasks.size,
    outcomes: counts,
    input: { median: quantile(input, 0.5), p25: quantile(input, 0.25), p75: quantile(input, 0.75), mean: mean(input), total: input.reduce((a, b) => a + b, 0) },
    output: { median: quantile(output, 0.5), mean: mean(output), total: output.reduce((a, b) => a + b, 0) },
    cacheReadShare: mean(scored.map((t) => (t.tokens.input ? t.tokens.cacheRead / t.tokens.input : null))),
    requests: { median: quantile(scored.map((t) => t.tokens.requests), 0.5) },
    peakContext: {
      median: quantile(scored.map((t) => t.tokens.peakContext), 0.5),
      p90: quantile(scored.map((t) => t.tokens.peakContext), 0.9),
      max: quantile(scored.map((t) => t.tokens.peakContext), 1),
    },
    costTotal: price ? costs.reduce((a, b) => a + (b ?? 0), 0) : null,
    // Every trial counts here, failed or dropped: the first request is sent
    // before the outcome is known.
    firstRequest: {
      median: quantile(all.map((t) => t.tokens.firstRequest), 0.5),
      min: quantile(all.map((t) => t.tokens.firstRequest), 0),
      max: quantile(all.map((t) => t.tokens.firstRequest), 1),
    },
    agentSec: { median: quantile(scored.map((t) => t.agentSec), 0.5) },
    inputPerPass: passes ? input.reduce((a, b) => a + b, 0) / passes : null,
    costMean: price ? mean(costs) : null,
    costPerPass: price && passes ? costs.reduce((a, b) => a + (b ?? 0), 0) / passes : null,
    skillsLoaded: Object.fromEntries(
      [...new Set(scored.flatMap((t) => Object.keys(t.tokens.skills ?? {})))].sort().map((n) => [
        n,
        { trials: scored.filter((t) => (t.tokens.skills?.[n] ?? 0) > 0).length, loads: scored.reduce((a, t) => a + (t.tokens.skills?.[n] ?? 0), 0) },
      ]),
    ),
    toolsPerTrial: Object.fromEntries(
      [...new Set(scored.flatMap((t) => Object.keys(t.tokens.tools ?? {})))].sort().map((n) => [n, mean(scored.map((t) => t.tokens.tools?.[n] ?? 0))]),
    ),
    awf: {
      trialsUsingIt: scored.filter((t) => t.awf.runs > 0).length,
      trialsWithCompletedStep: scored.filter((t) => t.awf.stepsCompleted > 0).length,
      reviewFailRounds: mean(scored.filter((t) => t.awf.reviewRounds !== null).map((t) => t.awf.reviewRounds)),
    },
  }
}

// Per arm and task: what the detail page's grid shows. Trials count scored
// ones, as every rate does; outcomes also count the dropped ones.
const perTask = {}
for (const arm of arms) {
  perTask[arm] = {}
  for (const [task, all] of [...groupBy(byArm.get(arm), (t) => t.task)].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const scored = all.filter((t) => SCORED.has(t.outcome))
    const outcomes = {}
    for (const t of all) outcomes[t.outcome] = (outcomes[t.outcome] ?? 0) + 1
    perTask[arm][task] = {
      trials: scored.length,
      passes: scored.filter((t) => t.pass).length,
      outcomes,
      inputMean: mean(scored.map((t) => t.tokens.input)),
      outputMean: mean(scored.map((t) => t.tokens.output)),
      costMean: price ? mean(scored.map(cost)) : null,
      agentSecMedian: quantile(scored.map((t) => t.agentSec), 0.5),
    }
  }
}

const paired = {}
const baseTasks = groupBy((byArm.get(baseline) ?? []).filter((t) => SCORED.has(t.outcome)), (t) => t.task)
for (const arm of arms) {
  if (arm === baseline) continue
  const armTasks = groupBy(byArm.get(arm).filter((t) => SCORED.has(t.outcome)), (t) => t.task)
  paired[arm] = {
    passDelta: pairedBootstrap(baseTasks, armTasks, passDelta, { seed: 11 }),
    inputRatio: pairedBootstrap(baseTasks, armTasks, tokenRatio('input'), { seed: 12 }),
    outputRatio: pairedBootstrap(baseTasks, armTasks, tokenRatio('output'), { seed: 13 }),
    tokensPerPass: pairedBootstrap(baseTasks, armTasks, tokensPerPassRatio, { seed: 14 }),
    costPerPass: price ? pairedBootstrap(baseTasks, armTasks, perPassRatio(cost), { seed: 15 }) : null,
  }
}

let commit = null
try {
  commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: HERE, encoding: 'utf8' }).trim()
} catch {}
const record = {
  recordedAt: new Date().toISOString(),
  commit,
  runs: manifests.map((m, i) => m?.runId ?? path.basename(roots[i])),
  suite: manifests.find(Boolean)?.suite ?? null,
  // A run on part of the tasks is its own series: the leaderboard groups by
  // subset, so the task set goes into it.
  subset: (() => {
    const m = manifests.find(Boolean)
    if (!m) return null
    return m.taskSet ? `${m.subset} (${m.taskSet.name})` : m.subset
  })(),
  taskSet: manifests.find(Boolean)?.taskSet ?? null,
  model: manifests.find(Boolean)?.model ?? null,
  opencodeVersion: manifests.find(Boolean)?.opencodeVersion ?? null,
  baseline,
  margin,
  // Which harness each versioned arm ran, from run.mjs: image ID, commit and
  // content hash per version.
  harness: Object.assign({}, ...manifests.map((m) => m?.harness ?? {})),
  price,
  summary,
  paired,
  perTask,
}

if (args.includes('--json')) {
  console.log(JSON.stringify(record, null, 2))
} else {
  const lines = []
  lines.push(`# ${record.suite ?? 'public'} ${record.subset ?? ''}: ${record.runs.join(', ')}`)
  lines.push('')
  lines.push(`Model \`${record.model}\`, OpenCode ${record.opencodeVersion}, commit ${commit ?? '?'}. Rates count scored trials only: provider and infrastructure failures are listed apart.`)
  lines.push('')
  for (const [version, h] of Object.entries(record.harness)) {
    lines.push(`Harness ${version}: image \`${h.image}\` (${h.id}), commit ${h.commit ?? 'unlabelled'}, content ${h.content ?? 'unlabelled'}.`)
  }
  if (Object.keys(record.harness).length) lines.push('')
  lines.push('## Scoreboard')
  lines.push('')
  lines.push('Score: share of scored trials the hidden tests accept, on this subset only. It ranks the arms against each other; it is not comparable with the public leaderboard, which runs every task.')
  lines.push('')
  lines.push(`| Rank | Model | Arm | Score (95% CI) | Trials | First request | Peak context median / max | Input per trial mean / median | Output per trial | Tokens per pass${price ? ' | Cost per pass | Total cost' : ''} | Agent time median |`)
  lines.push(`| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |${price ? ' ---: | ---: |' : ''} ---: |`)
  const ranked = [...arms].sort((a, b) => (summary[b].passRate ?? -1) - (summary[a].passRate ?? -1))
  ranked.forEach((arm, i) => {
    const s = summary[arm]
    const perPass = s.passes ? (s.input.total + s.output.total) / s.passes : null
    lines.push(
      `| ${i + 1} | \`${record.model}\` | ${arm} | **${pct(s.passRate)}** (${pct(s.passCI[0])}–${pct(s.passCI[1])}) | ${s.scored} | ${k(s.firstRequest.median)} | ${k(s.peakContext.median)} / ${k(s.peakContext.max)} | ${k(s.input.mean)} / ${k(s.input.median)} | ${k(s.output.mean)} | ${k(perPass)}${price ? ` | $${fmt(s.costPerPass, 3)} | $${fmt(s.costTotal, 2)}` : ''} | ${fmt(s.agentSec.median)} s |`,
    )
  })
  lines.push('')
  if (Object.keys(paired).length) {
    lines.push('## Verdict')
    lines.push('')
    lines.push(
      `Each arm against \`${baseline}\`, task by task. **Not worse** means the pass rate's 95% interval stays above −${(margin * 100).toFixed(0)} points (\`--margin\`). **Tokens per solve** is input plus output per solved task, and **cost per solve** the same in dollars with \`--price\`: below 1× the arm solves tasks for less. Cache reads are cheap, so the two can differ.`,
    )
    lines.push('')
    lines.push(`| Arm | Tasks | Pass rate change (95% CI) | Score verdict | Tokens per solve (95% CI) |${price ? ' Cost per solve (95% CI) |' : ''}`)
    lines.push(`| --- | ---: | ---: | --- | ---: |${price ? ' ---: |' : ''}`)
    for (const [arm, p] of Object.entries(paired)) {
      const d = p.passDelta
      const t = p.tokensPerPass
      lines.push(
        `| ${arm} | ${d?.tasks ?? 0} | ${d ? `${signed(d.point)} (${signed(d.low)} – ${signed(d.high)})` : '–'} | **${nonInferiority(d, margin)}** | ${t ? `${fmt(t.point, 2)}× (${fmt(t.low, 2)}–${fmt(t.high, 2)})` : '–'} |${price ? ` ${p.costPerPass ? `${fmt(p.costPerPass.point, 2)}× (${fmt(p.costPerPass.low, 2)}–${fmt(p.costPerPass.high, 2)})` : '–'} |` : ''}`,
      )
    }
    lines.push('')
  }
  lines.push('## Quality and cost per arm')
  lines.push('')
  lines.push(`| Arm | Pass | Pass rate (95% CI) | Task-mean | Timeout (passed anyway) | Agent error | Provider | Infra | Input median (p25–p75) | Output median | Input per pass | Agent time median${price ? ' | Cost per pass' : ''} |`)
  lines.push(`| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |${price ? ' ---: |' : ''}`)
  for (const arm of arms) {
    const s = summary[arm]
    lines.push(
      `| ${arm} | ${s.passes}/${s.scored} | ${pct(s.passRate)} (${pct(s.passCI[0])}–${pct(s.passCI[1])}) | ${pct(s.taskMeanPassRate)} | ${s.outcomes.timeoutAll} (${s.outcomes.timeoutPassed}) | ${s.outcomes['agent-error']} | ${s.outcomes.provider} | ${s.outcomes.infra} | ${k(s.input.median)} (${k(s.input.p25)}–${k(s.input.p75)}) | ${k(s.output.median)} | ${k(s.inputPerPass)} | ${fmt(s.agentSec.median)} s |${price ? ` $${fmt(s.costPerPass, 3)} |` : ''}`,
    )
  }
  if (Object.keys(paired).length) {
    lines.push('')
    lines.push(`## Paired against \`${baseline}\``)
    lines.push('')
    lines.push('Each task weighs the same. Intervals: two-level bootstrap over tasks, then trials, 5 000 draws. An interval that crosses 0 (pass) or 1× (tokens) is not a measured difference.')
    lines.push('')
    lines.push('| Arm | Tasks | Pass rate change (95% CI) | Input tokens (95% CI) | Output tokens (95% CI) |')
    lines.push('| --- | ---: | ---: | ---: | ---: |')
    for (const [arm, p] of Object.entries(paired)) {
      const r = (x) => (x ? `${fmt(x.point, 2)}× (${fmt(x.low, 2)}–${fmt(x.high, 2)})` : '–')
      lines.push(
        `| ${arm} | ${p.passDelta?.tasks ?? 0} | ${p.passDelta ? `${signed(p.passDelta.point)} (${signed(p.passDelta.low)} – ${signed(p.passDelta.high)})` : '–'} | ${r(p.inputRatio)} | ${r(p.outputRatio)} |`,
      )
    }
  }
  const base = summary[baseline]?.firstRequest?.median
  if (Number.isFinite(base) && arms.length > 1) {
    lines.push('')
    lines.push('## Fixed prompt cost')
    lines.push('')
    lines.push(`The first request of a trial holds the system prompt, tools, skills and task before any work. Its growth over \`${baseline}\` is what the harness adds to every request; providers cache most of it, so it costs mostly as cache reads.`)
    lines.push('')
    lines.push('| Arm | First request median (min–max) | Added per request | Requests per trial median | Added input per trial, estimate |')
    lines.push('| --- | ---: | ---: | ---: | ---: |')
    for (const arm of arms) {
      const f = summary[arm].firstRequest
      const added = Number.isFinite(f.median) ? f.median - base : null
      const reqs = summary[arm].requests.median
      lines.push(
        `| ${arm} | ${k(f.median)} (${k(f.min)}–${k(f.max)}) | ${arm === baseline ? '–' : `${added >= 0 ? '+' : ''}${k(added)}`} | ${fmt(reqs)} | ${arm === baseline || !Number.isFinite(reqs) ? '–' : k(added * reqs)} |`,
      )
    }
  }
  const activityArms = arms.filter((arm) => byArm.get(arm).some((t) => Object.keys(t.activity).length))
  if (activityArms.length) {
    const keys = new Set()
    for (const arm of activityArms) for (const t of byArm.get(arm)) for (const key of Object.keys(t.activity)) keys.add(key)
    const perTrial = (arm, key) => mean(byArm.get(arm).map((t) => t.activity[key] ?? 0))
    const ranked = [...keys].sort((a, b) => Math.max(...activityArms.map((arm) => perTrial(arm, b))) - Math.max(...activityArms.map((arm) => perTrial(arm, a))))
    lines.push('')
    lines.push('## Plugin activity')
    lines.push('')
    lines.push('Events per trial from `harness-metrics.jsonl`, setup excluded. A block, a refusal or a resume makes the model send more requests: these rows explain input growth the fixed prompt does not.')
    lines.push('')
    lines.push(`| Plugin / event / effect | ${activityArms.join(' | ')} |`)
    lines.push(`| --- | ${activityArms.map(() => '---:').join(' | ')} |`)
    for (const key of ranked.slice(0, 25)) lines.push(`| ${key} | ${activityArms.map((arm) => fmt(perTrial(arm, key), 2)).join(' | ')} |`)
  }
  // Which tasks carry an arm's cost difference: a ratio over the whole
  // subset can come from one long exploration on one task.
  const spend = (t) => (price ? cost(t) : t.tokens.input + t.tokens.output)
  const unit = price ? 'cost' : 'tokens'
  const showSpend = (x) => (price ? `$${fmt(x, 3)}` : k(x))
  const drivers = []
  for (const arm of arms) {
    if (arm === baseline) continue
    const armTasks = groupBy(byArm.get(arm).filter((t) => SCORED.has(t.outcome)), (t) => t.task)
    for (const [task, list] of armTasks) {
      const base = baseTasks.get(task)
      if (!base?.length) continue
      const a = mean(base.map(spend))
      const b = mean(list.map(spend))
      if (Number.isFinite(a) && Number.isFinite(b)) drivers.push({ arm, task, a, b, diff: b - a })
    }
  }
  if (drivers.length) {
    lines.push('')
    lines.push(`## Where the ${unit} difference comes from`)
    lines.push('')
    lines.push(`Mean ${unit} per trial on each task, against \`${baseline}\`, largest differences first. One task far above the rest means the subset ratio rests on it.`)
    for (const arm of arms.filter((a) => a !== baseline)) {
      const rows = drivers.filter((d) => d.arm === arm).sort((x, y) => Math.abs(y.diff) - Math.abs(x.diff))
      if (!rows.length) continue
      const total = rows.reduce((t, d) => t + d.diff, 0)
      lines.push('')
      lines.push(`**${arm}**: total difference ${total >= 0 ? '+' : ''}${showSpend(total)} per pass through the subset.`)
      lines.push('')
      lines.push(`| Task | ${baseline} | ${arm} | Difference | Share of total |`)
      lines.push('| --- | ---: | ---: | ---: | ---: |')
      for (const d of rows.slice(0, 8)) {
        lines.push(
          `| ${d.task} | ${showSpend(d.a)} | ${showSpend(d.b)} | ${d.diff >= 0 ? '+' : ''}${showSpend(d.diff)} | ${total ? pct(d.diff / total) : '–'} |`,
        )
      }
    }
  }
  // Skills the agent loaded. A skill nobody loads costs its description in
  // every request for nothing; one loaded often on tasks it does not help
  // costs its whole body.
  const skillArms = arms.filter((arm) => byArm.get(arm).some((t) => Object.keys(t.tokens.skills ?? {}).length))
  if (skillArms.length) {
    const names = new Set()
    for (const arm of skillArms) for (const t of byArm.get(arm)) for (const n of Object.keys(t.tokens.skills ?? {})) names.add(n)
    lines.push('')
    lines.push('## Skills loaded')
    lines.push('')
    lines.push('Share of trials that loaded each skill, then loads per trial, and the pass rate of the trials that loaded it. A skill missing here was never loaded: its description is pure prompt cost.')
    lines.push('')
    lines.push(`| Skill | ${skillArms.join(' | ')} |`)
    lines.push(`| --- | ${skillArms.map(() => '---:').join(' | ')} |`)
    for (const name of [...names].sort()) {
      const cells = skillArms.map((arm) => {
        const scored = byArm.get(arm).filter((t) => SCORED.has(t.outcome))
        const loaded = scored.filter((t) => (t.tokens.skills?.[name] ?? 0) > 0)
        if (!loaded.length) return '–'
        const loads = mean(scored.map((t) => t.tokens.skills?.[name] ?? 0))
        const passed = loaded.filter((t) => t.pass).length
        return `${pct(loaded.length / scored.length)} · ${fmt(loads, 2)} · ${passed}/${loaded.length}`
      })
      lines.push(`| ${name} | ${cells.join(' | ')} |`)
    }
  }
  lines.push('')
  lines.push('## Per task')
  lines.push('')
  lines.push(`| Task | ${arms.join(' | ')} |`)
  lines.push(`| --- | ${arms.map(() => '---:').join(' | ')} |`)
  const tasks = [...new Set(trials.map((t) => t.task))].sort()
  for (const task of tasks) {
    const cells = arms.map((arm) => {
      const list = (byArm.get(arm) ?? []).filter((t) => t.task === task)
      const scored = list.filter((t) => SCORED.has(t.outcome))
      const dropped = list.length - scored.length
      const tokens = mean(scored.map((t) => t.tokens.input))
      return list.length ? `${scored.filter((t) => t.pass).length}/${scored.length}${dropped ? ` (+${dropped} dropped)` : ''} · ${k(tokens)}` : '–'
    })
    lines.push(`| ${task} | ${cells.join(' | ')} |`)
  }
  const awfArms = arms.filter((a) => summary[a].awf.trialsUsingIt > 0)
  if (awfArms.length) {
    lines.push('')
    lines.push('## AWF')
    lines.push('')
    for (const arm of awfArms) {
      const s = summary[arm]
      lines.push(`- \`${arm}\`: the workflow started in ${s.awf.trialsUsingIt}/${s.scored} trials and completed at least one agent step in ${s.awf.trialsWithCompletedStep}; mean review rounds sent back ${fmt(s.awf.reviewFailRounds, 2)}.`)
      const idle = s.awf.trialsUsingIt - s.awf.trialsWithCompletedStep
      if (idle > 0) lines.push(`  **Warning:** in ${idle} trial(s) the workflow started but no agent step completed, so the parent agent did the task. These trials do not measure AWF.`)
    }
  }
  console.log(lines.join('\n'))
}

if (args.includes('--record')) {
  const file = path.join(HERE, 'results', 'history.jsonl')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.appendFileSync(file, `${JSON.stringify(record)}\n`)
  console.error(`report.mjs: appended to ${path.relative(process.cwd(), file)}`)
}
