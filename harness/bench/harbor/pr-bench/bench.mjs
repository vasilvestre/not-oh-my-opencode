// The pull request bench: one plain request, with and without AWF.
//
//   node bench.mjs sync [--check]          write tasks/ from scenario.py
//   node bench.mjs build [--base IMAGE]    one image per scenario
//   node bench.mjs check                   score the images without a model
//   node bench.mjs run [--samples N] [--arms a,b] [--scenarios a,b] [--run-id ID] [--model M] [--concurrency N]
//   node bench.mjs report RUN_DIR [--price in=USD,cache=USD,out=USD] [--json] [--record]
//
// Every arm gets the same image, model and request, which never names AWF or
// a skill. They differ in what the agent finds: plain OpenCode or the harness,
// each with or without two skills, and the harness with AWF.
// --record appends the summary to results/history.jsonl, which the AWF page of
// the site reads.
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import * as L from '../public/lib.mjs'

const HERE = path.dirname(new URL(import.meta.url).pathname)
const ROOT = path.resolve(HERE, '../../../..')
const REL = path.relative(ROOT, HERE)
const JOBS = 'harness/bench/harbor/jobs/pr'
const spec = JSON.parse(fs.readFileSync(path.join(HERE, '../public/suites.json'), 'utf8'))
const [command, ...args] = process.argv.slice(2)
const flag = (name, fallback) => {
  const at = args.indexOf(`--${name}`)
  return at < 0 ? fallback : args[at + 1]
}
const die = (message) => {
  console.error(`pr-bench: ${message}`)
  process.exit(2)
}
const python = (...rest) => execFileSync('python3', [path.join(HERE, 'scenario.py'), ...rest], { encoding: 'utf8' })
const asks = () => JSON.parse(python('list'))
const imageOf = (scenario) => `opencode-pr-bench:${scenario}`

const HISTORY = path.join(HERE, 'results/history.jsonl')
const SKILLS = ['rebase-pr', 'squash-pr']

const AWF = {
  packsDir: '/opt/awf/workflow-packs',
  dotsHome: '/opt/opencode-dots',
  workflowsDir: '/opt/opencode-dots/workflows',
  stateDir: '/logs/agent/awf-state',
}
const ARMS = {
  bare: null,
  // The steps of the two workflows as plain skills: the model runs them itself.
  'bare-skill': null,
  harness: { disabled: ['awf'] },
  // Against harness-awf, only the runner of the steps differs.
  'harness-skill': { disabled: ['awf'] },
  'harness-awf': { plugins: { awf: AWF } },
}

// Each arm is compared with the ones before it.
const ORDER = Object.keys(ARMS)

// ------------------------------------------------------------------- tasks

function sync(check) {
  const want = new Map()
  for (const [scenario, ask] of Object.entries(asks())) {
    want.set(`${scenario}/instruction.md`, `${ask}\n`)
    want.set(
      `${scenario}/task.toml`,
      `schema_version = "1.4"\n\n[agent]\ntimeout_sec = 900.0\n\n[verifier]\ntimeout_sec = 300.0\n\n[environment]\ndocker_image = "${imageOf(scenario)}"\nworkdir = "/app"\n`,
    )
    want.set(
      `${scenario}/tests/test.sh`,
      `#!/usr/bin/env bash\nset -uo pipefail\nmkdir -p /logs/verifier\npython3 /tests/scenario.py verify ${scenario} | tee /logs/verifier/checks.json\n` +
        `if jq -e .pass /logs/verifier/checks.json >/dev/null; then echo 1; else echo 0; fi > /logs/verifier/reward.txt\n`,
    )
    want.set(`${scenario}/tests/scenario.py`, fs.readFileSync(path.join(HERE, 'scenario.py'), 'utf8'))
    // Harbor wants the directory. The image already holds the environment.
    want.set(`${scenario}/environment/.gitkeep`, '')
  }
  const dir = path.join(HERE, 'tasks')
  const have = fs.existsSync(dir)
    ? fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(dir, path.join(e.parentPath, e.name)))
    : []
  const drift = [
    ...have.filter((file) => !want.has(file)),
    ...[...want].filter(([file, text]) => !have.includes(file) || fs.readFileSync(path.join(dir, file), 'utf8') !== text).map(([file]) => file),
  ]
  if (check) {
    if (drift.length) die(`tasks/ is out of date: ${drift.join(', ')}. Run node ${REL}/bench.mjs sync`)
    return console.log(`pr-bench: ${want.size} task files match scenario.py`)
  }
  fs.rmSync(dir, { recursive: true, force: true })
  for (const [file, text] of want) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), text, { mode: file.endsWith('.sh') ? 0o755 : 0o644 })
  }
  console.log(`pr-bench: wrote ${want.size} task files`)
}

// ------------------------------------------------------------------ images

const inspect = (image) => {
  const out = spawnSync('docker', ['image', 'inspect', image], { encoding: 'utf8' })
  return out.status === 0 ? JSON.parse(out.stdout)[0] : null
}

function build(base) {
  if (!inspect(base)) die(`missing image ${base}: run harness/bench/harbor/build.sh`)
  for (const scenario of Object.keys(asks())) {
    const out = spawnSync('docker', ['build', '--quiet', '--build-arg', `BASE_IMAGE=${base}`, '--build-arg', `SCENARIO=${scenario}`, '--tag', imageOf(scenario), HERE], { encoding: 'utf8' })
    if (out.status !== 0) die(`building ${scenario} failed:\n${out.stderr}`)
  }
  console.log(`pr-bench: built ${Object.keys(asks()).length} images on ${base}`)
}

// The workflows the plugin turns into skills, seen as in a trial: Harbor moves
// the XDG directories, so AWF no longer finds the packs of the home directory.
function offeredWorkflows(image) {
  const code = `const lib = '/opt/opencode-harness/node_modules/@vasilvestre/opencode-awf/lib/'
const { resolveConfig } = await import(lib + 'config.js')
const { discoverCatalog } = await import(lib + 'catalog.js')
const catalog = await discoverCatalog(resolveConfig({ options: ${JSON.stringify(AWF)} }))
console.log(JSON.stringify(catalog.workflows.map((w) => w.name)))`
  const out = spawnSync('docker', ['run', '--rm', '-e', 'XDG_DATA_HOME=/tmp/xdg/data', '-e', 'XDG_CONFIG_HOME=/tmp/xdg/config', image, 'node', '--input-type=module', '-e', code], { encoding: 'utf8' })
  if (out.status !== 0) die(`cannot read the AWF catalog of ${image}: ${out.stderr.slice(-600)}`)
  return JSON.parse(out.stdout)
}

// Runs each scenario's image twice, untouched and with the reference
// solution, then lets AWF run the shell-only workflow. No model call.
function check() {
  const inside = (scenario, script) => {
    const out = spawnSync('docker', ['run', '--rm', '-v', `${HERE}/scenario.py:/tests/scenario.py:ro`, imageOf(scenario), 'bash', '-c', `${script}\npython3 /tests/scenario.py verify ${scenario}`], { encoding: 'utf8' })
    try {
      return JSON.parse(out.stdout.slice(out.stdout.indexOf('{')))
    } catch {
      die(`${scenario}: the check did not run: ${(out.stderr || out.stdout).slice(-600)}`)
    }
  }
  let bad = 0
  const report = (scenario, label, result, want) => {
    if (result.pass === want) return
    bad += 1
    console.error(`${scenario}: ${label} scored ${result.pass ? 'pass' : 'fail'}: ${JSON.stringify(result.checks.filter((c) => !c.ok))}`)
  }
  for (const scenario of Object.keys(asks())) {
    if (!inspect(imageOf(scenario))) die(`missing image ${imageOf(scenario)}: run bench.mjs build`)
    report(scenario, 'doing nothing', inside(scenario, ''), scenario === 'squash-already-done')
    report(scenario, 'the reference solution', inside(scenario, `python3 /tests/scenario.py solve ${scenario}`), true)
    if (scenario.startsWith('squash')) {
      const workflow = `mkdir -p "$STATE_DIR"; (cd "$STATE_DIR"; awf run ${AWF.workflowsDir}/squash-pr.yaml --input repo=acme/widgets --input pr=12) >/dev/null 2>&1`
      report(scenario, 'the squash-pr workflow alone', inside(scenario, workflow), true)
    }
  }
  const [image] = Object.keys(asks()).map(imageOf)
  const offered = offeredWorkflows(image)
  for (const name of ['squash-pr', 'rebase-pr']) {
    if (offered.includes(name)) continue
    bad += 1
    console.error(`the plugin offers no awf-${name} skill in a trial, only: ${offered.join(', ') || 'none'}`)
  }
  if (bad) process.exit(1)
  console.log(`pr-bench: every image scores as expected, and the plugin offers ${offered.length} workflows`)
}

// --------------------------------------------------------------------- run

function jobFor(arm, scenarios, model, concurrency) {
  const providers = spec.providers
  const names = [...new Set([...JSON.stringify(providers ?? {}).matchAll(/\{env:([A-Z0-9_]+)\}/g)].map((m) => m[1]))]
  const required = names.length ? names : ['OPENCODE_API_KEY']
  for (const name of required) if (!process.env[name]) die(`set ${name} first`)
  const compose = (spec.extraDockerCompose ?? []).filter((file) => fs.existsSync(path.join(ROOT, file)))
  return {
    schema_version: 2,
    jobs_dir: JOBS,
    n_samples: 1,
    n_concurrent_trials: concurrency,
    quiet: true,
    retry: { max_retries: 2 },
    agents: [
      {
        name: 'opencode-v2',
        model_name: model,
        ...(arm.endsWith('-skill') ? { skills: [`./${REL}/skills`] } : {}),
        kwargs: {
          skip_install: true,
          disable_web_search: true,
          opencode_config: {
            permissions: ['read', 'glob', 'grep', 'list', 'edit', 'write', 'shell', 'mcp.use'].map((action) => ({ action, resource: '*', effect: 'allow' })),
            policies: [{ action: 'mcp.use', resource: '*', effect: 'allow' }],
            plugins: ARMS[arm] === null ? [] : [{ package: '/opt/opencode-harness', options: { log: '/logs/agent/harness-metrics.jsonl', ...ARMS[arm] } }],
            ...(providers ? { providers } : {}),
          },
        },
        env: { ...Object.fromEntries(required.map((name) => [name, `\${${name}}`])), BENCH_ARM: arm },
      },
    ],
    ...(compose.length ? { environment: { extra_docker_compose: compose } } : {}),
    tasks: scenarios.map((scenario) => ({ path: `${REL}/tasks/${scenario}` })),
  }
}

function run() {
  const known = Object.keys(asks())
  const arms = flag('arms', Object.keys(ARMS).join(',')).split(',')
  const scenarios = flag('scenarios', known.join(',')).split(',')
  const samples = Number(flag('samples', 5))
  const model = flag('model', spec.model)
  for (const arm of arms) if (!(arm in ARMS)) die(`unknown arm ${arm}: ${Object.keys(ARMS).join(', ')}`)
  for (const name of scenarios) if (!known.includes(name)) die(`unknown scenario ${name}: ${known.join(', ')}`)
  if (!Number.isInteger(samples) || samples < 1) die('--samples must be a positive integer')
  sync(true)
  const images = Object.fromEntries(scenarios.map((name) => [name, inspect(imageOf(name)) ?? die(`missing image ${imageOf(name)}: run bench.mjs build`)]))
  const runId = flag('run-id', `pr-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}`)
  const dir = path.join(ROOT, JOBS, runId)
  const labels = images[scenarios[0]].Config?.Labels ?? {}
  const manifest = {
    runId, arms, scenarios, samples, model,
    harness: { version: labels['org.vasilvestre.harness.version'] ?? null, commit: labels['org.vasilvestre.harness.commit'] ?? null, content: labels['org.vasilvestre.harness.content'] ?? null },
    images: Object.fromEntries(Object.entries(images).map(([name, info]) => [name, info.Id])),
    startedAt: new Date().toISOString(),
  }
  const file = path.join(dir, 'run.json')
  if (fs.existsSync(file)) {
    const old = JSON.parse(fs.readFileSync(file, 'utf8'))
    for (const key of ['arms', 'scenarios', 'model', 'images']) {
      if (JSON.stringify(old[key]) !== JSON.stringify(manifest[key])) die(`${runId} started with other ${key}: use a new --run-id`)
    }
    manifest.startedAt = old.startedAt
  }
  const configs = arms.map((arm) => [arm, jobFor(arm, scenarios, model, Number(flag('concurrency', 6)))])
  fs.mkdirSync(path.join(dir, 'configs'), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`)
  for (const [arm, job] of configs) fs.writeFileSync(path.join(dir, 'configs', `${arm}.json`), `${JSON.stringify(job, null, 2)}\n`)
  for (let sample = 1; sample <= samples; sample += 1) {
    // Alternate which arm goes first, so provider drift does not favour one.
    for (const arm of sample % 2 ? arms : [...arms].reverse()) {
      const name = `${arm}-s${sample}`
      const done = path.join(dir, name, 'result.json')
      if (fs.existsSync(done) && JSON.parse(fs.readFileSync(done, 'utf8')).finished_at) {
        console.log(`${name}: already done`)
        continue
      }
      if (fs.existsSync(path.join(dir, name))) die(`${name} stopped halfway: move ${JOBS}/${runId}/${name} away, then run again`)
      console.log(`${name}: ${scenarios.length} trial(s)`)
      const out = spawnSync(path.join(HERE, '../run-harbor.sh'), ['run', '-c', `${JOBS}/${runId}/configs/${arm}.json`, '-o', `${JOBS}/${runId}`, '--job-name', name], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, IMAGE: imageOf(scenarios[0]) } })
      if (out.status !== 0) console.error(`pr-bench: ${name} exited ${out.status}; continuing`)
    }
  }
  console.log(`Report: node ${REL}/bench.mjs report ${JOBS}/${runId}`)
}

// ------------------------------------------------------------------ report

const readLines = (file) => {
  if (!fs.existsSync(file)) return []
  return fs.readFileSync(file, 'utf8').split('\n').flatMap((line) => {
    try {
      return [JSON.parse(line)]
    } catch {
      return []
    }
  })
}

export function readTrial(dir) {
  const trial = L.parseTrial(dir)
  const awf = readLines(path.join(dir, 'agent/harness-metrics.jsonl')).filter((e) => e.plugin === 'opencode-awf')
  const ended = awf.filter((e) => e.event === 'run' && e.status !== 'started')
  let checks = []
  try {
    checks = JSON.parse(fs.readFileSync(path.join(dir, 'verifier/checks.json'), 'utf8')).checks
  } catch {}
  return {
    ...trial,
    // The pack holds rebase-pr. Without it the agent has nothing to choose.
    packMissing: awf.some((e) => e.event === 'setup' && !e.activePack),
    workflows: awf.filter((e) => e.event === 'run' && e.status === 'started').map((e) => e.workflow),
    workflowDone: ended.some((e) => e.status === 'completed' && !e.failedSteps?.length),
    skillLoaded: SKILLS.some((name) => trial.tokens.skills?.[name]),
    opencodeVersion: JSON.parse(fs.readFileSync(path.join(dir, 'result.json'), 'utf8')).agent_info?.version ?? null,
    agentSteps: awf.filter((e) => e.event === 'step' && e.status === 'completed').length,
    failedChecks: checks.filter((c) => !c.ok).map((c) => c.check),
    unsupported: readLines(path.join(dir, 'agent/gh.jsonl')).filter((e) => e.status === 'unsupported').map((e) => e.args.slice(0, 2).join(' ')),
  }
}

export function summarize(trials, price) {
  const cost = (t) => (price ? ((t.tokens.rawInput ?? t.tokens.input - t.tokens.cacheRead) * price.in + t.tokens.cacheRead * price.cache + t.tokens.output * price.out) / 1e6 : null)
  const tokens = (t) => t.tokens.input + t.tokens.output
  const scored = trials.filter((t) => !['provider', 'infra'].includes(t.outcome))
  const of = (list) => ({
    trials: list.length,
    passes: list.filter((t) => t.pass).length,
    tokensMedian: L.quantile(list.map(tokens), 0.5),
    tokensMean: L.mean(list.map(tokens)),
    requestsMedian: L.quantile(list.map((t) => t.tokens.requests), 0.5),
    secondsMedian: L.quantile(list.map((t) => t.agentSec), 0.5),
    cost: price && list.length ? L.mean(list.map(cost)) : null,
    // The agent picked the tool made for the job: a workflow, or the skill.
    routed: list.filter((t) => t.workflows.length || t.skillLoaded).length,
    workflowDone: list.filter((t) => t.workflowDone).length,
    packMissing: list.filter((t) => t.packMissing).length,
    agentSteps: list.reduce((sum, t) => sum + t.agentSteps, 0),
  })
  // Regularity: how far the trials of one scenario spread around their mean.
  const spread = (list, value) => {
    const cvs = [...L.groupBy(list, (t) => t.task).values()].filter((group) => group.length > 1).map((group) => {
      const mean = L.mean(group.map(value))
      return mean ? Math.sqrt(group.reduce((sum, t) => sum + (value(t) - mean) ** 2, 0) / (group.length - 1)) / mean : null
    })
    return L.mean(cvs)
  }
  const arms = {}
  const byArm = [...L.groupBy(scored, (t) => t.arm)].sort(([a], [b]) => ORDER.indexOf(a) - ORDER.indexOf(b))
  for (const [arm, list] of byArm) {
    arms[arm] = {
      ...of(list),
      passCI: L.wilson(list.filter((t) => t.pass).length, list.length),
      dropped: trials.filter((t) => t.arm === arm).length - list.length,
      timeouts: list.filter((t) => t.exceptionType === 'AgentTimeoutError').length,
      tokenSpread: spread(list, tokens),
      timeSpread: spread(list, (t) => t.agentSec ?? 0),
      scenarios: Object.fromEntries([...L.groupBy(list, (t) => t.task)].map(([task, group]) => [task, of(group)])),
      failedChecks: count(list.flatMap((t) => t.failedChecks.map((c) => `${t.task}: ${c}`))),
      workflows: count(list.flatMap((t) => t.workflows)),
      // The workflow said it was done, and the pushed state is wrong.
      falseDone: list.filter((t) => t.workflowDone && !t.pass).length,
    }
  }
  const names = Object.keys(arms)
  const paired = {}
  for (let i = 0; i < names.length; i += 1) {
    for (let j = i + 1; j < names.length; j += 1) {
      const side = (arm) => L.groupBy(scored.filter((t) => t.arm === arm), (t) => t.task)
      const pair = (statistic) => L.pairedBootstrap(side(names[i]), side(names[j]), statistic)
      paired[`${names[j]} against ${names[i]}`] = {
        pass: pair(L.passDelta),
        tokens: pair(L.tokenRatio('input')),
        tokensPerPass: pair(L.tokensPerPassRatio),
        timePerPass: pair(L.perPassRatio((t) => t.agentSec ?? 0)),
        ...(price ? { costPerPass: pair(L.perPassRatio(cost)) } : {}),
      }
    }
  }
  return { arms, paired, unsupported: count(trials.flatMap((t) => t.unsupported)) }
}

const count = (list) => {
  const out = {}
  for (const item of list) out[item] = (out[item] ?? 0) + 1
  return out
}

export function render(summary, manifest = {}) {
  const k = (n) => (n === null || n === undefined ? '–' : n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : `${Math.round(n / 1000)}k`)
  const pct = (n) => (n === null ? '–' : `${Math.round(100 * n)}%`)
  const range = (p, scale = 1, digits = 2, unit = '') => (p ? `${(p.point * scale).toFixed(digits)}${unit} (${(p.low * scale).toFixed(digits)} – ${(p.high * scale).toFixed(digits)})` : 'no data')
  const arms = Object.entries(summary.arms)
  const out = [
    `# Pull request bench: ${manifest.runId ?? ''}`, '',
    `Model \`${manifest.model}\`, harness ${manifest.harness?.version ?? '?'} (${manifest.harness?.commit ?? '?'}). Every arm gets the same request, which never names AWF.`, '',
    '| Arm | Score | Tokens median | Tokens mean | Requests | Time | Token spread | Time spread | Timeouts | Dropped |' + (arms.some(([, a]) => a.cost !== null) ? ' Cost |' : ''),
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |' + (arms.some(([, a]) => a.cost !== null) ? ' ---: |' : ''),
    ...arms.map(([arm, a]) => `| ${arm} | ${a.passes}/${a.trials} (${pct(a.passes / a.trials)}) | ${k(a.tokensMedian)} | ${k(a.tokensMean)} | ${a.requestsMedian ?? '–'} | ${Math.round(a.secondsMedian)} s | ${pct(a.tokenSpread)} | ${pct(a.timeSpread)} | ${a.timeouts} | ${a.dropped} |${a.cost === null ? '' : ` $${a.cost.toFixed(4)} |`}`),
    '', 'Spread is the standard deviation over the mean, inside each scenario: lower is more regular.', '',
  ]
  for (const [label, p] of Object.entries(summary.paired ?? {})) {
    out.push(
      `## ${label}`, '', '| Measure | Value (95% CI) |', '| --- | ---: |',
      `| Score | ${range(p.pass, 100, 1, ' pt')} |`,
      `| Input tokens | ${range(p.tokens)}× |`,
      `| Tokens per solve | ${range(p.tokensPerPass)}× |`,
      `| Time per solve | ${range(p.timePerPass)}× |`,
      ...(p.costPerPass ? [`| Cost per solve | ${range(p.costPerPass)}× |`] : []), '',
    )
  }
  const scenarios = [...new Set(arms.flatMap(([, a]) => Object.keys(a.scenarios)))].sort()
  out.push('## Per scenario', '', `| Scenario | ${arms.map(([arm]) => arm).join(' | ')} | Skill loaded | AWF chosen | Workflow done |`, `| --- | ${arms.map(() => '---:').join(' | ')} | ---: | ---: | ---: |`)
  for (const name of scenarios) {
    const awf = summary.arms['harness-awf']?.scenarios[name]
    const skills = ['bare-skill', 'harness-skill'].map((arm) => summary.arms[arm]?.scenarios[name]).filter(Boolean)
    const sum = (key) => skills.reduce((n, s) => n + s[key], 0)
    out.push(`| ${name} | ${arms.map(([, a]) => (a.scenarios[name] ? `${a.scenarios[name].passes}/${a.scenarios[name].trials} · ${k(a.scenarios[name].tokensMedian)} · ${Math.round(a.scenarios[name].secondsMedian)} s` : '–')).join(' | ')} | ${skills.length ? `${sum('routed')}/${sum('trials')}` : '–'} | ${awf ? `${awf.routed}/${awf.trials}` : '–'} | ${awf ? `${awf.workflowDone}/${awf.trials}` : '–'} |`)
  }
  const awf = summary.arms['harness-awf']
  if (awf) {
    out.push('', '## AWF', '', `- The agent chose a workflow by itself in ${awf.routed}/${awf.trials} trials: ${Object.entries(awf.workflows).map(([name, n]) => `${name} ${n}`).join(', ') || 'none'}.`, `- ${awf.workflowDone} trial(s) had a workflow that ended well, with ${awf.agentSteps} model step(s) in all.`)
    if (awf.packMissing) out.push(`- **Warning:** in ${awf.packMissing} trial(s) the plugin did not find the workflow pack, so the agent had no \`awf-rebase-pr\` skill.`)
    if (awf.falseDone) out.push(`- **Warning:** in ${awf.falseDone} trial(s) the workflow ended well and the pushed state is still wrong.`)
  }
  out.push('', '## Failed checks', '')
  for (const [arm, a] of arms) out.push(`- ${arm}: ${Object.entries(a.failedChecks).map(([name, n]) => `${name} (${n})`).join('; ') || 'none'}`)
  const gaps = Object.entries(summary.unsupported)
  if (gaps.length) out.push('', `The local \`gh\` refused: ${gaps.map(([name, n]) => `\`gh ${name}\` (${n})`).join(', ')}. A frequent one can bias a trial.`)
  return `${out.join('\n')}\n`
}

// What a record keeps. It is published, so each field is named here.
export function recordOf(summary, manifest, trials, price) {
  const pick = (from, keys) => Object.fromEntries(keys.map((key) => [key, from[key] ?? null]))
  const cell = ['trials', 'passes', 'tokensMedian', 'secondsMedian', 'routed', 'workflowDone']
  return {
    recordedAt: new Date().toISOString(),
    ...pick(manifest, ['runId', 'model', 'startedAt']),
    opencodeVersion: [...new Set(trials.map((t) => t.opencodeVersion).filter(Boolean))].join(', ') || null,
    harness: pick(manifest.harness ?? {}, ['version', 'commit']),
    price: price ? pick(price, ['in', 'cache', 'out']) : null,
    arms: Object.fromEntries(Object.entries(summary.arms).map(([arm, a]) => [arm, {
      ...pick(a, [...cell, 'passCI', 'tokensMean', 'requestsMedian', 'cost', 'tokenSpread', 'timeSpread', 'dropped', 'timeouts', 'falseDone']),
      scenarios: Object.fromEntries(Object.entries(a.scenarios).map(([name, s]) => [name, pick(s, cell)])),
    }])),
    paired: Object.fromEntries(Object.entries(summary.paired).map(([label, p]) => [label, pick(p, ['pass', 'tokensPerPass', 'timePerPass', 'costPerPass'])])),
  }
}

function report() {
  const dir = args.find((arg) => !arg.startsWith('--')) ?? die('report needs a run directory')
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'run.json'), 'utf8'))
  const price = flag('price') && Object.fromEntries(flag('price').split(',').map((part) => [part.split('=')[0], Number(part.split('=')[1])]))
  const trials = fs.readdirSync(dir).filter((job) => /-s\d+$/.test(job)).flatMap((job) =>
    fs.readdirSync(path.join(dir, job)).filter((name) => name.includes('__') && fs.existsSync(path.join(dir, job, name, 'result.json'))).map((name) => readTrial(path.join(dir, job, name))),
  )
  if (!trials.length) die(`no finished trial in ${dir}`)
  const summary = summarize(trials, price)
  if (args.includes('--record')) {
    fs.mkdirSync(path.dirname(HISTORY), { recursive: true })
    fs.appendFileSync(HISTORY, `${JSON.stringify(recordOf(summary, manifest, trials, price))}\n`)
    console.error(`pr-bench: appended to ${path.relative(process.cwd(), HISTORY)}`)
  }
  console.log(args.includes('--json') ? JSON.stringify({ manifest, ...summary }, null, 2) : render(summary, manifest))
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url).pathname)) {
  if (command === 'sync') sync(args.includes('--check'))
  else if (command === 'build') build(flag('base', 'opencode-harness-bench:local'))
  else if (command === 'check') check()
  else if (command === 'run') run()
  else if (command === 'report') report()
  else die('use sync, build, check, run or report')
}
