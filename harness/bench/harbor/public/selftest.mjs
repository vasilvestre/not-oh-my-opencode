// Checks the public-suite tooling on synthetic Harbor trials. No model call,
// no Docker, no network.
// Run: node harness/bench/harbor/public/selftest.mjs

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { findTrials, nonInferiority, pairedBootstrap, parseTrial, passDelta, readManifest, tokensPerPassRatio, wilson } from './lib.mjs'

const HERE = path.dirname(new URL(import.meta.url).pathname)
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'public-selftest-'))

function trial(job, name, { arm, task, reward, exception, input = 1000, cache = 0, output = 100, awfRuns = 0, awfSteps = 0, rounds = null, skills = [], factors = null, root: base = root }) {
  const dir = path.join(base, job, name)
  fs.mkdirSync(path.join(dir, 'agent', 'opencode-v2', 'xdg-data', 'opencode'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'verifier'), { recursive: true })
  fs.writeFileSync(
    path.join(dir, 'result.json'),
    JSON.stringify({
      task_name: `terminal-bench/${task}`,
      verifier_result: reward === null ? null : { rewards: { reward } },
      exception_info: exception ? { exception_type: exception, exception_message: 'x' } : null,
      agent_execution: { started_at: '2026-12-20T10:00:00Z', finished_at: '2026-12-20T10:01:40Z' },
    }),
  )
  fs.writeFileSync(
    path.join(dir, 'config.json'),
    JSON.stringify({ agent: { env: { BENCH_ARM: arm, ...(factors ? { BENCH_FACTORS: JSON.stringify(factors) } : {}) } } }),
  )
  const db = new DatabaseSync(path.join(dir, 'agent', 'opencode-v2', 'xdg-data', 'opencode', 'opencode.db'))
  db.exec('create table session_v2 (id text, tokens_input int, tokens_output int, tokens_cache_read int, tokens_cache_write int, time_created int)')
  db.exec("create table session_message (session_id text, type text, data text, seq int)")
  db.exec("create table session_part (message_id text, session_id text, type text, data text)")
  for (const skill of skills) {
    db.prepare("insert into session_part values ('m', 's1', 'tool', ?)").run(JSON.stringify({ name: 'skill', state: { status: 'completed', input: { name: skill } } }))
  }
  db.prepare("insert into session_part values ('m', 's1', 'tool', ?)").run(JSON.stringify({ name: 'read', state: { status: 'completed', input: {} } }))
  db.prepare("insert into session_part values ('m', 's1', 'text', ?)").run(JSON.stringify({ text: 'hi' }))
  db.prepare('insert into session_v2 values (?, ?, ?, ?, ?, ?)').run('s1', input, output, cache, 0, 1)
  // A worker session created later must not be taken for the parent.
  db.prepare('insert into session_v2 values (?, ?, ?, ?, ?, ?)').run('w1', 0, 0, 0, 0, 2)
  db.prepare("insert into session_message values ('w1', 'assistant', ?, 1)").run(JSON.stringify({ tokens: { input: 99999, cache: { read: 0, write: 0 } } }))
  // Two requests; the second is the larger prompt: input + cache read + cache write.
  db.prepare("insert into session_message values ('s1', 'assistant', ?, 1)").run(JSON.stringify({ tokens: { input: 10, cache: { read: 0, write: 0 } } }))
  db.prepare("insert into session_message values ('s1', 'assistant', ?, 2)").run(
    JSON.stringify({ tokens: { input: Math.floor(input / 2), cache: { read: cache, write: 5 } } }),
  )
  db.close()
  if (awfRuns) {
    fs.writeFileSync(
      path.join(dir, 'agent', 'harness-metrics.jsonl'),
      [
        { plugin: 'opencode-awf', event: 'run', status: 'started' },
        ...Array.from({ length: awfSteps }, () => ({ plugin: 'opencode-awf', event: 'step', status: 'completed' })),
        { plugin: '@vasilvestre/opencode-shell-guard', event: 'shell', action: 'block', kind: 'repeat' },
        { plugin: '@vasilvestre/opencode-shell-guard', event: 'setup' },
      ]
        .map((e) => `${JSON.stringify(e)}\n`)
        .join(''),
    )
  }
  if (rounds !== null) {
    fs.mkdirSync(path.join(dir, 'agent', 'awf-state', 'bench-task'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'agent', 'awf-state', 'bench-task', 'round'), String(rounds))
  }
  return dir
}

// Job directories also hold result.json; they must not count as trials.
fs.mkdirSync(path.join(root, 'bare-s1'), { recursive: true })
fs.writeFileSync(path.join(root, 'bare-s1', 'result.json'), '{}')

// bare: a passes 1/2, b passes 0/2, c passes 2/2. harness-awf: a 2/2, b 1/2, c 2/2, at twice the tokens.
const plan = [
  ['a', [1, 0], [1, 1]],
  ['b', [0, 0], [1, 0]],
  ['c', [1, 1], [1, 1]],
]
for (const [task, bare, awf] of plan) {
  bare.forEach((reward, i) => trial(`bare-s${i + 1}`, `${task}__b${i}`, { arm: 'bare', task, reward }))
  awf.forEach((reward, i) =>
    trial(`harness-awf-s${i + 1}`, `${task}__h${i}`, { arm: 'harness-awf', task, reward, input: 2000, cache: 1500, output: 200, awfRuns: 1, awfSteps: task === 'a' ? 2 : 0, rounds: 1, skills: task === 'a' ? ['debugging', 'debugging'] : [] }),
  )
}
// Dropped trials: a provider failure with reward 1 must not count as a pass,
// an image pull failure without reward must not count at all.
trial('bare-s3', 'a__p', { arm: 'bare', task: 'a', reward: 1, exception: 'ApiRateLimitError' })
trial('bare-s3', 'b__i', { arm: 'bare', task: 'b', reward: null, exception: 'EnvironmentStartError' })
// Harbor wraps provider and setup failures in NonZeroAgentExitCodeError. The
// cause is read from the exception message or OpenCode's error events only:
// a tool's own output mentioning 502 stays an agent error.
const headers = trial('bare-s3', 'c__h', { arm: 'bare', task: 'c', reward: 0, exception: 'NonZeroAgentExitCodeError' })
fs.writeFileSync(
  path.join(headers, 'agent', 'opencode-v2.txt'),
  `${JSON.stringify({ type: 'tool', output: 'HTTP/1.1 502 Bad Gateway' })}\n${JSON.stringify({ type: 'error', error: { message: 'provider.transport: Timed out waiting for response headers' } })}\n`,
)
const nvm = trial('bare-s3', 'a__n', { arm: 'bare', task: 'a', reward: 0, exception: 'NonZeroAgentExitCodeError' })
const nvmResult = JSON.parse(fs.readFileSync(path.join(nvm, 'result.json'), 'utf8'))
nvmResult.exception_info.exception_message = "nvm install 22 failed: Version '22' not found - try nvm ls-remote"
fs.writeFileSync(path.join(nvm, 'result.json'), JSON.stringify(nvmResult))
const toolOnly = trial('bare-s3', 'b__x', { arm: 'bare', task: 'b', reward: 0, exception: 'NonZeroAgentExitCodeError' })
fs.writeFileSync(path.join(toolOnly, 'agent', 'opencode-v2.txt'), `${JSON.stringify({ type: 'tool', output: '502 Bad Gateway from upstream' })}\n`)

// An agent timeout is a failure unless the verifier still passes it.
trial('harness-awf-s3', 'c__t', { arm: 'harness-awf', task: 'c', reward: 1, exception: 'AgentTimeoutError', input: 2000, cache: 1500 })
trial('harness-awf-s3', 'b__t', { arm: 'harness-awf', task: 'b', reward: 0, exception: 'AgentTimeoutError', input: 2000, cache: 1500 })
// A timeout that ends on a retry of the provider is the provider's, whatever the
// reward; a retry the agent recovered from changes nothing.
const retry = { type: 'retry', error: { type: 'provider.transport', message: 'Timed out waiting for response headers' } }
for (const [name, reward, events] of [
  ['c__w', 0, [{ type: 'text' }, retry]],
  ['c__v', 1, [{ type: 'text' }, retry]],
  ['c__r', 0, [retry, { type: 'text' }]],
]) {
  const dir = trial('bare-s4', name, { arm: 'waiting', task: 'c', reward, exception: 'AgentTimeoutError' })
  fs.writeFileSync(path.join(dir, 'agent', 'opencode-v2.txt'), events.map((e) => `${JSON.stringify(e)}\n`).join(''))
}
for (const [name, want] of [['c__w', 'provider'], ['c__v', 'provider'], ['c__r', 'timeout']]) {
  const dir = path.join(root, 'bare-s4', name)
  assert.equal(parseTrial(dir).outcome, want, name)
  fs.rmSync(dir, { recursive: true })
}
// A zero because uv could not be downloaded is no result. A zero from tests that
// ran, or from a container without curl, stays a failure.
const noUv = 'curl: (6) Could not resolve host: astral.sh\n/tests/test.sh: line 19: uvx: command not found\n'
for (const [name, exception, log, want] of [
  ['c__u', null, noUv, 'infra'],
  ['c__s', 'AgentTimeoutError', noUv, 'infra'],
  ['c__o', null, `${noUv}=== test session starts ===\n1 failed\n`, 'fail'],
  ['c__q', null, 'curl: command not found\nuvx: command not found\n', 'fail'],
]) {
  const dir = trial('bare-s5', name, { arm: 'untested', task: 'c', reward: 0, exception })
  fs.mkdirSync(path.join(dir, 'verifier'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'verifier', 'test-stdout.txt'), log)
  assert.equal(parseTrial(dir).outcome, want, name)
  fs.rmSync(dir, { recursive: true })
}

// run.json records the harness image of each versioned arm.
fs.writeFileSync(
  path.join(root, 'run.json'),
  JSON.stringify({ runId: 'r', suite: 'tb21', subset: 'main', model: 'm', harness: { '0.2.6': { image: 'opencode-harness-bench:0.2.6', id: 'abc123', commit: 'f0102b3', content: 'feed' } } }),
)

const trials = findTrials([root]).map(parseTrial)
assert.equal(trials.length, 19, 'job directories are not trials')
const outcome = (name) => trials.find((t) => t.dir.endsWith(name)).outcome
assert.equal(outcome('a__p'), 'provider')
assert.equal(outcome('b__i'), 'infra')
assert.equal(outcome('c__t'), 'pass')
assert.equal(outcome('b__t'), 'timeout')
assert.equal(outcome('c__h'), 'provider', 'a provider timeout wrapped in NonZeroAgentExitCodeError')
assert.equal(outcome('a__n'), 'infra', 'a Node install failure before the agent starts')
assert.equal(outcome('b__x'), 'agent-error', 'a 502 in tool output is the task, not the provider')
const t0 = trials.find((t) => t.dir.endsWith('a__h0'))
assert.equal(t0.arm, 'harness-awf')
assert.equal(t0.task, 'a')
assert.equal(t0.tokens.input, 3500, 'input counts cache reads')
assert.equal(t0.tokens.requests, 3)
assert.equal(t0.tokens.firstRequest, 10, 'first request comes from the parent session')
assert.equal(t0.agentSec, 100)
assert.equal(t0.awf.runs, 1)
assert.equal(t0.awf.stepsCompleted, 2)
assert.deepEqual(t0.tokens.skills, { debugging: 2 })
assert.deepEqual(t0.tokens.tools, { skill: 2, read: 1 })
assert.deepEqual(t0.activity, { 'awf / run / started': 1, 'awf / step / completed': 2, 'shell-guard / shell / block / repeat': 1 })

const [lo, hi] = wilson(5, 10)
assert.ok(lo > 0.23 && lo < 0.24 && hi > 0.76 && hi < 0.77, `wilson(5,10) = ${lo}, ${hi}`)
assert.deepEqual(wilson(0, 0), [null, null])

const byTask = (arm) => {
  const m = new Map()
  for (const t of trials.filter((x) => x.arm === arm && ['pass', 'fail', 'timeout'].includes(x.outcome))) {
    if (!m.has(t.task)) m.set(t.task, [])
    m.get(t.task).push(t)
  }
  return m
}
const delta = pairedBootstrap(byTask('bare'), byTask('harness-awf'), passDelta, { iterations: 500 })
// bare: a 1/2, b 0/2, c 2/2 -> per-task 0.5, 0, 1. awf: a 1, b 1/3, c 1 -> mean delta (0.5 + 1/3 + 0) / 3.
assert.ok(Math.abs(delta.point - (0.5 + 1 / 3) / 3) < 1e-9, `paired delta ${delta.point}`)
assert.ok(delta.low <= delta.point && delta.point <= delta.high)

// Tokens per solve: bare 1 100 tokens per trial at a 0.5 mean pass rate;
// harness-awf 3 700 per trial (3 600 for the two timed-out trials, which keep
// the default output), task means 3 700, 11 000/3 and 11 000/3, at 7/9.
const perSolve = pairedBootstrap(byTask('bare'), byTask('harness-awf'), tokensPerPassRatio, { iterations: 200 })
const awfTokens = (3700 + 11000 / 3 + 11000 / 3) / 3
assert.ok(Math.abs(perSolve.point - awfTokens / (7 / 9) / 2200) < 1e-9, `tokens per solve ${perSolve.point}`)
assert.equal(nonInferiority({ point: 0, low: -0.05, high: 0.05 }, 0.1), 'not worse')
assert.equal(nonInferiority({ point: -0.3, low: -0.4, high: -0.2 }, 0.1), 'worse')
assert.equal(nonInferiority({ point: -0.05, low: -0.2, high: 0.1 }, 0.1), 'inconclusive')
assert.equal(nonInferiority(null, 0.1), 'no data')

// calibrate.mjs on the bare trials, against a throwaway bench.json.
const benchFile = path.join(root, 'bench.json')
fs.writeFileSync(benchFile, JSON.stringify({ tasks: { hard: ['t/a', 't/b', 't/c'] }, samples: 5 }))
const calibrate = (...extra) => {
  const out = execFileSync(process.execPath, [path.join(HERE, 'calibrate.mjs'), 'hard', root, ...extra], { encoding: 'utf8', env: { ...process.env, PUBLIC_BENCH: benchFile } })
  return JSON.parse(out.slice(out.indexOf('"full": ') + 8))
}
assert.deepEqual(calibrate(), ['t/a', 't/b', 't/c'], 'cost mode keeps every task')
assert.deepEqual(calibrate('--mode', 'headroom'), ['t/a'], 'headroom mode keeps tasks passed sometimes')
assert.deepEqual(calibrate('--max-input', '500'), [], 'the token cap drops costly tasks')

// bench.json: a list replaces a list, so a harness arm must repeat the mounts
// of the base, and the short list stays inside the full one.
const bench = JSON.parse(fs.readFileSync(path.join(HERE, 'bench.json'), 'utf8'))
for (const [arm, { environment }] of Object.entries(bench.arms)) {
  if (!environment) continue
  const mounts = environment.mounts.map((m) => JSON.stringify(m))
  for (const m of bench.base.environment.mounts) assert.ok(mounts.includes(JSON.stringify(m)), `${arm} lacks the base mount ${m.target}`)
}
for (const task of bench.tasks.short) assert.ok(bench.tasks.full.includes(task), `${task} is short but not full`)
for (const task of bench.tasks.full) assert.ok(bench.tasks.hard.includes(task), `${task} is not in the hard pool`)

// pearl's own run.json, read into the same series as the earlier records.
const pearlRun = path.join(root, 'pearl-run')
fs.mkdirSync(pearlRun)
const writePearl = (tasks, arm = 'bare') =>
  fs.writeFileSync(
    path.join(pearlRun, 'run.json'),
    JSON.stringify({ pearl: '0.1.0', started_at: 'x', finished_at: null, samples: 2, arms: { [arm]: { model: 'm', opencode: '2.6.3', images: { 'opencode-harness-bench:9.9.9': 'sha256:0123456789abcdef' }, tasks: Object.fromEntries(tasks.map((t) => [t.replace(/^.*\//, ''), 'sha256:1'])) } } }),
  )
const series = (...from) => {
  writePearl(...from)
  const m = readManifest(pearlRun)
  return [m.suite, m.subset, m.taskSet?.name ?? null]
}
assert.deepEqual(series(bench.tasks.short), ['tb21-hard', 'main', 'ablation'])
assert.deepEqual(series(bench.tasks.full), ['tb21-hard', 'main', null])
assert.deepEqual(series(bench.tasks.short, 'factorial-9.9.9-c01'), ['tb21-hard', 'factorial', null])
assert.deepEqual(series(bench.tasks.short.slice(0, 2)), ['tb21-hard', 'main', 'custom-2'])
const read = readManifest(pearlRun)
assert.deepEqual([read.runId, read.model, read.harness['9.9.9'].id, read.plan.length], ['pearl-run', 'm', '0123456789ab', 2])
fs.rmSync(pearlRun, { recursive: true })

const json = JSON.parse(execFileSync(process.execPath, [path.join(HERE, 'report.mjs'), root, '--json', '--price', 'in=1,cache=0.1,out=2'], { encoding: 'utf8' }))
assert.equal(json.baseline, 'bare')
assert.equal(json.harness['0.2.6'].commit, 'f0102b3')
assert.equal(json.summary.bare.scored, 7)
assert.equal(json.summary.bare.outcomes.provider, 2)
assert.equal(json.summary.bare.outcomes.infra, 2)
assert.equal(json.summary['harness-awf'].passes, 6)
// Prices in=1, cache=0.1, out=2 $/Mtok. bare trial: 1000 raw + 100 out = 0.0012 $.
// harness-awf trial: 2000 raw + 1500 cache + 200 out = 0.00255 $; the timeout
// trials keep 100 output: 0.00235 $. Cache reads make the dollar ratio lower
// than the token ratio.
const awfCost = (0.00255 + (0.00255 * 2 + 0.00235) / 3 + (0.00255 * 2 + 0.00235) / 3) / 3
assert.ok(Math.abs(json.paired['harness-awf'].costPerPass.point - awfCost / (7 / 9) / (0.0012 / 0.5)) < 1e-9, `cost per solve ${json.paired['harness-awf'].costPerPass.point}`)
assert.ok(json.paired['harness-awf'].costPerPass.point < json.paired['harness-awf'].tokensPerPass.point)
assert.equal(json.summary['harness-awf'].scored, 8)
assert.equal(json.summary['harness-awf'].outcomes.timeoutAll, 2)
assert.equal(json.summary['harness-awf'].outcomes.timeoutPassed, 1)
assert.equal(json.summary['harness-awf'].awf.trialsUsingIt, 6)
assert.equal(json.summary['harness-awf'].awf.trialsWithCompletedStep, 2)
assert.ok(Math.abs(json.paired['harness-awf'].inputRatio.point - 3.5) < 1e-9)
assert.equal(json.summary['harness-awf'].peakContext.max, 99999)
assert.equal(json.summary['harness-awf'].firstRequest.median, 10)
// Per task: dropped trials show in the outcomes and stay out of every mean.
assert.deepEqual(Object.keys(json.perTask), ['bare', 'harness-awf'])
assert.deepEqual(Object.keys(json.perTask.bare), ['a', 'b', 'c'])
const { costMean, ...bareA } = json.perTask.bare.a
assert.deepEqual(bareA, { trials: 2, passes: 1, outcomes: { pass: 1, fail: 1, provider: 1, infra: 1 }, inputMean: 1000, outputMean: 100, agentSecMedian: 100 })
assert.ok(Math.abs(costMean - 0.0012) < 1e-12)
assert.deepEqual(json.perTask['harness-awf'].b.outcomes, { pass: 1, fail: 1, timeout: 1 })
const md = execFileSync(process.execPath, [path.join(HERE, 'report.mjs'), root], { encoding: 'utf8' })
assert.match(md, /Harness 0\.2\.6: image `opencode-harness-bench:0\.2\.6` \(abc123\), commit f0102b3, content feed\./)
assert.match(md, /## Scoreboard/)
assert.match(md, /started in 6\/8 trials and completed at least one agent step in 2;/)
assert.match(md, /\*\*Warning:\*\* in 4 trial\(s\)/)
assert.match(md, /## Verdict/)
assert.match(md, /## Skills loaded/)
assert.match(md, /\| debugging \| 25% · 0\.50 · 2\/2 \|/)
assert.deepEqual(json.summary['harness-awf'].skillsLoaded, { debugging: { trials: 2, loads: 4 } })
assert.match(md, /## Where the tokens difference comes from/)
assert.match(md, /\| a \| 1\.1k \| 3\.7k \| \+2\.6k \|/)
assert.match(md, /\| harness-awf \| 3 \| .* \| \*\*(not worse|inconclusive)\*\* \| 2\.15× /)
assert.match(md, /## Fixed prompt cost/)
assert.match(md, /\| shell-guard \/ shell \/ block \/ repeat \| 0\.75 \|/)
assert.match(md, /\| 1 \| `m` \| harness-awf \| \*\*75%\*\*/)
assert.match(md, /## Paired against `bare`/)
assert.match(md, /\| a \| 1\/2 \(\+2 dropped\)/)

const history = path.join(root, 'history.jsonl')
fs.writeFileSync(history, `${JSON.stringify({ ...json, model: 'm', suite: 'tb21', subset: 'main' })}\n`)
const board = execFileSync(process.execPath, [path.join(HERE, 'leaderboard.mjs'), '--history', history], { encoding: 'utf8' })
assert.match(board, /## tb21 \/ main/)
assert.match(board, /\| 1 \| `m` \| harness-awf \| \*\*75\.0%\*\*/)
assert.match(board, /\| 2 \| `m` \| bare \| \*\*42\.9%\*\*/)

// A run on part of the tasks is filed as its own series.
const runJson = path.join(root, 'run.json')
const manifest = JSON.parse(fs.readFileSync(runJson, 'utf8'))
fs.writeFileSync(runJson, JSON.stringify({ ...manifest, taskSet: { name: 'ablation', tasks: ['a', 'b'] } }))
const partial = JSON.parse(execFileSync(process.execPath, [path.join(HERE, 'report.mjs'), root, '--json'], { encoding: 'utf8' }))
assert.equal(partial.subset, 'main (ablation)')
fs.writeFileSync(runJson, JSON.stringify(manifest))

// effects.mjs on a synthetic 2^(7-3) run: only `plain` changes anything, it
// adds 1 000 raw input tokens per trial; every trial passes.
const fact = fs.mkdtempSync(path.join(os.tmpdir(), 'public-factorial-'))
const names = ['plain', 'hygiene', 'routing', 'measuring', 'hint', 'skills', 'agents']
for (let i = 0; i < 16; i += 1) {
  const [a, b, c, d] = [8, 4, 2, 1].map((bit) => (i & bit ? 1 : -1))
  const lv = [a, b, c, d, a * b * c, b * c * d, a * c * d]
  const factors = Object.fromEntries(names.map((n, j) => [n, lv[j] === 1]))
  const arm = `factorial-0.3.0-c${String(i + 1).padStart(2, '0')}`
  for (const task of ['x', 'y']) {
    for (const s of [1, 2]) {
      trial(`${arm}-s${s}`, `${task}__${i}${s}`, { arm, task, reward: 1, input: factors.plain ? 3000 : 2000, factors, root: fact })
    }
  }
}
const effects = JSON.parse(execFileSync(process.execPath, [path.join(HERE, 'effects.mjs'), fact, '--json'], { encoding: 'utf8' }))
assert.equal(effects.arms, 16)
assert.equal(effects.trials, 64)
assert.ok(Math.abs(effects.results.plain.input.point - 1.5) < 1e-9, `plain input ratio ${effects.results.plain.input.point}`)
for (const n of names.slice(1)) {
  assert.ok(Math.abs(effects.results[n].input.point - 1) < 1e-9, `${n} must show no effect, got ${effects.results[n].input.point}`)
  assert.equal(effects.results[n].pass.point, 0)
}
const effectsMd = execFileSync(process.execPath, [path.join(HERE, 'effects.mjs'), fact], { encoding: 'utf8' })
assert.match(effectsMd, /\| plain \| \+0 \| 1\.50× \(1\.50–1\.50\) \|/)
assert.ok(fs.existsSync(path.join(fact, 'factors.json')))
fs.rmSync(fact, { recursive: true, force: true })

// The factorial suite: 16 arms, each switch on in half of them.
const suite = JSON.parse(execFileSync(process.execPath, [path.join(HERE, 'factorial.mjs')], { encoding: 'utf8' }))
const rows = Object.values(suite.arms).map((a) => JSON.parse(a.agents[0].env.BENCH_FACTORS))
assert.equal(new Set(rows.map((r) => JSON.stringify(r))).size, 16)
for (const n of names) assert.equal(rows.filter((r) => r[n]).length, 8, `${n} is on in half the arms`)

if (!process.env.KEEP) fs.rmSync(root, { recursive: true, force: true })
else console.log(root)
console.log('public selftest: ok')
