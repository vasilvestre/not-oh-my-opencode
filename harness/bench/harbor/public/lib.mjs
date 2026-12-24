// Reads Harbor trial directories and computes the statistics the public
// reports rely on. No model call, no network.

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

const readJsonl = (file) => {
  try {
    return fs
      .readFileSync(file, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line)
        } catch {
          return null
        }
      })
      .filter(Boolean)
  } catch {
    return []
  }
}

const readText = (file) => {
  try {
    return fs.readFileSync(file, 'utf8').trim()
  } catch {
    return null
  }
}

// What a run was. pearl writes a run.json of its own; runs made before it
// have ours. Both come out in the older shape. The series keeps its first name,
// so new records rank beside the earlier ones.
const bench = JSON.parse(fs.readFileSync(new URL('./bench.json', import.meta.url), 'utf8'))
const short = (task) => task.replace(/^.*\//, '')
export function readManifest(dir) {
  const run = readJson(path.join(dir, 'run.json'))
  if (!run?.pearl) return run
  const arms = Object.keys(run.arms)
  const [first] = Object.values(run.arms)
  const tasks = [...new Set(arms.flatMap((arm) => Object.keys(run.arms[arm].tasks ?? {})))].sort()
  const list = Object.keys(bench.tasks).find((name) => String(bench.tasks[name].map(short).sort()) === String(tasks))
  const factorial = arms.every((arm) => arm.startsWith('factorial-'))
  const harness = {}
  for (const arm of arms) {
    const [image, id] = Object.entries(run.arms[arm].images ?? {}).find(([name]) => name.startsWith('opencode-harness-bench:')) ?? []
    if (image) harness[image.split(':')[1]] = { image, id: id.replace(/^sha256:/, '').slice(0, 12), ...imageLabels(id) }
  }
  return {
    runId: path.basename(path.resolve(dir)),
    suite: list === 'easy' ? 'tb21' : 'tb21-hard',
    subset: factorial ? 'factorial' : list === 'easy' || list === 'hard' ? 'calibrate' : 'main',
    taskSet: factorial && list ? null : list === 'short' ? { name: 'ablation', tasks } : list ? null : { name: `custom-${tasks.length}`, tasks },
    tasks,
    arms,
    samples: run.samples,
    model: first?.model ?? null,
    opencodeVersion: first?.opencode ?? null,
    harness,
    startedAt: run.started_at,
    finishedAt: run.finished_at,
    plan: Array.from({ length: run.samples }, (_, i) => arms.map((arm) => ({ sample: i + 1, arm }))).flat(),
  }
}
const labels = new Map()
function imageLabels(id) {
  if (!labels.has(id)) {
    let found = {}
    try {
      found = JSON.parse(execFileSync('docker', ['image', 'inspect', '-f', '{{json .Config.Labels}}', id], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) ?? {}
    } catch {} // The image is gone: its ID still says which one it was.
    labels.set(id, { commit: found['org.vasilvestre.harness.commit'] ?? null, content: found['org.vasilvestre.harness.content'] ?? null })
  }
  return labels.get(id)
}

// A trial directory holds result.json and an agent/ or verifier/ directory.
// A job directory holds result.json too, but no agent/.
export function findTrials(roots) {
  const out = []
  const walk = (dir, depth) => {
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    const names = new Set(entries.map((e) => e.name))
    if (names.has('result.json') && (names.has('agent') || names.has('verifier'))) {
      out.push(dir)
      return
    }
    if (depth <= 0) return
    for (const e of entries) if (e.isDirectory()) walk(path.join(dir, e.name), depth - 1)
  }
  for (const root of roots) walk(path.resolve(root), 3)
  return out.sort()
}

// Agent-side failures are results: the agent ran out of time, overflowed its
// context or crashed (a plugin crash is the harness's fault). They count as
// failures, and the verifier's reward still decides a timed-out trial.
const AGENT_EXCEPTIONS = new Set([
  'AgentTimeoutError',
  'NonZeroAgentExitCodeError',
  'ContextWindowExceededError',
  'OutputTokenExceededError',
  'AgentSafetyRefusalError',
])
// Provider failures say nothing about the harness. They are dropped from every
// rate whatever the reward, so dropping them cannot favour an arm, and they are
// counted per arm: an arm that sends more requests may hit more of them.
const PROVIDER_EXCEPTIONS = new Set([
  'ApiError',
  'ApiRateLimitError',
  'ApiUsageLimitError',
  'ApiInternalServerError',
  'ApiOverloadedError',
  'ApiConnectionClosedError',
  'ApiResponseStalledError',
  'UnknownApiError',
  'ApiProviderResourceNotFoundError',
  'NetworkConnectionError',
  'AgentAuthenticationError',
  'ModelNotFoundError',
  'UnsupportedModelParametersError',
])
// Anything else (image pull, container start, agent setup, verifier crash) is
// infrastructure, dropped and counted the same way.

// Harbor wraps some provider and setup failures in NonZeroAgentExitCodeError,
// so the exception type alone counts them as agent errors: a 502 from a
// proxy being redeployed, a provider that never sends headers, a Node
// install that fails before the agent starts. The cause is in the exception
// message or in OpenCode's own error events. Tool output is not searched: a
// task about a web server can print "502" itself.
const WRAPPED_CAUSES = [
  ['provider', /provider\.transport|Timed out waiting for response headers/i],
  ['provider', /\b(429|502|503|504)\b.{0,40}(Too Many Requests|Bad Gateway|Service Unavailable|Gateway Time-?out)/i],
  ['provider', /rate.?limit|ECONNREFUSED|ECONNRESET|socket hang up|fetch failed/i],
  ['infra', /nvm install|try nvm ls-remote|npm ERR! (code|network)/i],
]

function wrappedCause(trialDir, exception) {
  const sources = [String(exception?.exception_message ?? '')]
  try {
    const log = fs.readFileSync(path.join(trialDir, 'agent', 'opencode-v2.txt'), 'utf8')
    for (const line of log.split('\n')) if (line.includes('"type":"error"')) sources.push(line)
  } catch {}
  for (const text of sources) {
    for (const [cause, pattern] of WRAPPED_CAUSES) if (pattern.test(text)) return cause
  }
  return null
}

// A trial can also hit the agent timeout while OpenCode retries a request the
// provider never answered. Its last event is then that retry: the clock ran out
// on the provider, not on the agent. A retry the agent recovered from does not
// count, since other events follow it.
function timedOutOnProvider(trialDir) {
  try {
    const log = fs.readFileSync(path.join(trialDir, 'agent', 'opencode-v2.txt'), 'utf8')
    const last = JSON.parse(log.trimEnd().split('\n').at(-1))
    return last?.type === 'retry' && /^provider\./.test(last.error?.type ?? '')
  } catch {
    return false
  }
}

// The tasks' test.sh downloads uv to run pytest, and writes reward 0 when that
// fails: a zero without a single test run. All three signs are needed, so an
// agent that broke its own container (no curl, say) still fails.
function testsNeverRan(trialDir) {
  const log = readText(path.join(trialDir, 'verifier', 'test-stdout.txt')) ?? ''
  return /curl: \(\d+\)/.test(log) && /uvx?: command not found/.test(log) && !log.includes('test session starts')
}

function sessionTokens(trialDir) {
  const source = path.join(trialDir, 'agent', 'opencode-v2', 'xdg-data', 'opencode', 'opencode.db')
  if (!fs.existsSync(source)) return null
  // Opening a WAL database touches its -shm file; work on a copy so saved
  // trials stay byte-identical.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'public-report-'))
  try {
    const copy = path.join(tmp, 'opencode.db')
    fs.copyFileSync(source, copy)
    for (const s of ['-wal', '-shm']) if (fs.existsSync(source + s)) fs.copyFileSync(source + s, copy + s)
    const db = new DatabaseSync(copy)
    try {
      const sessions = db
        .prepare('select id, tokens_input, tokens_output, tokens_cache_read, tokens_cache_write from session_v2')
        .all()
      // Each assistant message is one model request. Its prompt size (fresh
      // input + cache read + cache write) is the context that request used;
      // the largest one is the trial's peak context.
      let requests = 0
      let peakContext = null
      try {
        for (const row of db.prepare("select data from session_message where type = 'assistant'").all()) {
          requests += 1
          let tokens
          try {
            tokens = JSON.parse(row.data)?.tokens
          } catch {
            continue
          }
          if (!tokens) continue
          const context =
            (Number(tokens.input) || 0) + (Number(tokens.cache?.read) || 0) + (Number(tokens.cache?.write) || 0)
          if (context > 0 && (peakContext === null || context > peakContext)) peakContext = context
        }
      } catch {}
      // The parent session's first request carries the system prompt, the
      // tool list, the skill list and the task, before any work: what the
      // harness adds to every request. It barely varies between trials, so a
      // few trials measure it.
      // Tool calls per tool, and skills loaded by name. A skill's description
      // sits in every request; its body enters the context only when the agent
      // loads it, so loads say which skills earn their place.
      const tools = {}
      const skills = {}
      try {
        for (const row of db.prepare("select data from session_part where type = 'tool'").all()) {
          let part
          try {
            part = JSON.parse(row.data)
          } catch {
            continue
          }
          const name = typeof part?.name === 'string' ? part.name : null
          if (!name) continue
          tools[name] = (tools[name] ?? 0) + 1
          if (name === 'skill') {
            const input = part?.state?.input ?? {}
            const skill = input.name ?? input.skill ?? input.id
            if (typeof skill === 'string' && skill) skills[skill] = (skills[skill] ?? 0) + 1
          }
        }
      } catch {}
      let firstRequest = null
      try {
        let parent
        try {
          parent = db.prepare('select id from session_v2 order by time_created limit 1').get()
        } catch {
          parent = db.prepare('select id from session_v2 order by rowid limit 1').get()
        }
        const row = parent
          ? db
              .prepare("select data from session_message where session_id = ? and type = 'assistant' order by seq limit 1")
              .get(parent.id)
          : null
        const tokens = row ? JSON.parse(row.data)?.tokens : null
        if (tokens) {
          firstRequest =
            (Number(tokens.input) || 0) + (Number(tokens.cache?.read) || 0) + (Number(tokens.cache?.write) || 0) || null
        }
      } catch {}
      const sum = (key) => sessions.reduce((t, s) => t + (Number(s[key]) || 0), 0)
      const raw = sum('tokens_input')
      const cacheRead = sum('tokens_cache_read')
      return {
        source: 'opencode.db',
        sessions: sessions.length,
        requests,
        peakContext,
        firstRequest,
        tools,
        skills,
        input: raw + cacheRead,
        rawInput: raw,
        cacheRead,
        cacheWrite: sum('tokens_cache_write'),
        output: sum('tokens_output'),
      }
    } finally {
      db.close()
    }
  } catch {
    return null
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

export function parseTrial(trialDir) {
  const result = readJson(path.join(trialDir, 'result.json')) ?? {}
  const config = readJson(path.join(trialDir, 'config.json')) ?? result.config ?? {}
  const jobName = path.basename(path.dirname(trialDir))
  const arm = config?.agent?.env?.BENCH_ARM ?? jobName.replace(/-s\d+$/, '')
  // A factorial arm records which harness switches were on.
  let factors = null
  try {
    factors = config?.agent?.env?.BENCH_FACTORS ? JSON.parse(config.agent.env.BENCH_FACTORS) : null
  } catch {}
  const task = String(result.task_name ?? path.basename(trialDir).split('__')[0]).replace(/^.*\//, '')

  let reward = result?.verifier_result?.rewards?.reward
  if (reward === undefined || reward === null) {
    const text = readText(path.join(trialDir, 'verifier', 'reward.txt'))
    reward = text === null ? null : Number(text)
  }
  const exception = result.exception_info ?? null
  const exceptionType = exception?.exception_type ?? null

  const hasReward = reward !== null && reward !== undefined && !Number.isNaN(Number(reward))
  let wrapped = null
  if (exceptionType === 'NonZeroAgentExitCodeError') wrapped = wrappedCause(trialDir, exception)
  else if (exceptionType === 'AgentTimeoutError' && timedOutOnProvider(trialDir)) wrapped = 'provider'
  let outcome
  if (exception && PROVIDER_EXCEPTIONS.has(exceptionType)) outcome = 'provider'
  else if (wrapped) outcome = wrapped
  else if (exception && !AGENT_EXCEPTIONS.has(exceptionType)) outcome = hasReward ? (Number(reward) >= 1 ? 'pass' : 'fail') : 'infra'
  else if (!hasReward && !exception) outcome = 'infra'
  else if (Number(reward) >= 1) outcome = 'pass'
  else if (exceptionType === 'AgentTimeoutError') outcome = 'timeout'
  else if (exception) outcome = 'agent-error'
  else outcome = 'fail'
  if (['fail', 'timeout', 'agent-error'].includes(outcome) && testsNeverRan(trialDir)) outcome = 'infra'

  const harbor = result.agent_result ?? {}
  const tokens = sessionTokens(trialDir) ?? {
    source: 'harbor',
    sessions: null,
    requests: null,
    peakContext: null,
    firstRequest: null,
    tools: {},
    skills: {},
    input: Number(harbor.n_input_tokens ?? 0) || 0,
    rawInput: null,
    cacheRead: Number(harbor.n_cache_tokens ?? 0) || 0,
    cacheWrite: null,
    output: Number(harbor.n_output_tokens ?? 0) || 0,
  }

  const t0 = Date.parse(result.agent_execution?.started_at ?? result.started_at ?? '')
  const t1 = Date.parse(result.agent_execution?.finished_at ?? result.finished_at ?? '')
  const agentSec = Number.isFinite(t0) && Number.isFinite(t1) ? (t1 - t0) / 1000 : null

  const metrics = readJsonl(path.join(trialDir, 'agent', 'harness-metrics.jsonl'))
  const awfRuns = metrics.filter((e) => e.plugin === 'opencode-awf' && e.event === 'run' && e.status === 'started').length
  // A started run proves nothing: the workflow can end without one agent step
  // having answered. Count the answers.
  const awfSteps = metrics.filter((e) => e.plugin === 'opencode-awf' && e.event === 'step' && e.status === 'completed').length
  // Every plugin event, keyed plugin / event / what it did. A block, a refusal
  // or a resume makes the model send more requests, so these counts explain
  // the input growth the fixed prompt does not.
  const activity = {}
  for (const e of metrics) {
    if (typeof e.plugin !== 'string' || e.event === 'setup') continue
    const plugin = e.plugin.replace(/^@vasilvestre\/(opencode-)?/, '').replace(/^opencode-/, '')
    // What the plugin did, then why: shell-guard's kind (sed, read, repeat),
    // tool-guard's rule, lsp-suggest's reason. `mode` is the plugin's setting,
    // not an effect, so it stays out.
    const what = e.action ?? e.outcome ?? e.status ?? ''
    const why = e.kind ?? e.rule ?? e.reason ?? ''
    const key = [plugin, e.event, what, why].filter(Boolean).join(' / ')
    activity[key] = (activity[key] ?? 0) + 1
  }
  const stateDir = path.join(trialDir, 'agent', 'awf-state', 'bench-task')
  const reviewRounds = readText(path.join(stateDir, 'round'))
  const verdict = readText(path.join(stateDir, 'review.verdict'))

  return {
    dir: trialDir,
    job: jobName,
    arm,
    factors,
    task,
    outcome,
    // Set when the cause of an agent exception was found elsewhere: the message
    // of a NonZeroAgentExitCodeError, or the last event of a timed-out trial.
    wrappedCause: wrapped,
    pass: outcome === 'pass',
    reward,
    exceptionType,
    tokens,
    agentSec,
    activity,
    awf: { runs: awfRuns, stepsCompleted: awfSteps, reviewRounds: reviewRounds === null ? null : Number(reviewRounds), verdict },
  }
}

// Prices are dollars per million tokens: `in=<usd>,cache=<usd>,out=<usd>`.
export const parsePrice = (text) =>
  text ? Object.fromEntries(text.split(',').map((kv) => kv.split('=')).map(([key, value]) => [key, Number(value)])) : null

export const trialCost = (t, price) =>
  price && Number.isFinite(t.tokens.rawInput)
    ? (t.tokens.rawInput * (price.in ?? 0) + t.tokens.cacheRead * (price.cache ?? 0) + t.tokens.output * (price.out ?? 0)) / 1e6
    : null

// ----------------------------------------------------------------- statistics

export function wilson(passes, n, z = 1.96) {
  if (n === 0) return [null, null]
  const p = passes / n
  const denom = 1 + (z * z) / n
  const centre = (p + (z * z) / (2 * n)) / denom
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom
  return [Math.max(0, centre - half), Math.min(1, centre + half)]
}

export function quantile(values, q) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b)
  if (v.length === 0) return null
  const pos = (v.length - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  return v[lo] + (v[hi] - v[lo]) * (pos - lo)
}

export const mean = (values) => {
  const v = values.filter((x) => Number.isFinite(x))
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null
}

export function rng(seed) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}

// Paired comparison of two arms over the tasks both ran. The statistic is
// computed per task, then averaged, so every task weighs the same however many
// trials it kept. The 95% interval comes from a two-level bootstrap: resample
// tasks, then trials inside each task, which keeps both task-to-task and
// trial-to-trial variance in the interval.
export function pairedBootstrap(byTaskA, byTaskB, statistic, { iterations = 5000, seed = 1 } = {}) {
  const tasks = [...byTaskA.keys()].filter((t) => byTaskB.has(t) && byTaskA.get(t).length && byTaskB.get(t).length)
  if (tasks.length === 0) return null
  const point = statistic(tasks.map((t) => [byTaskA.get(t), byTaskB.get(t)]))
  const random = rng(seed)
  const pick = (list) => list[Math.floor(random() * list.length)]
  const resample = (list) => list.map(() => pick(list))
  const draws = []
  for (let i = 0; i < iterations; i += 1) {
    const sample = resample(tasks).map((t) => [resample(byTaskA.get(t)), resample(byTaskB.get(t))])
    const value = statistic(sample)
    if (Number.isFinite(value)) draws.push(value)
  }
  return { tasks: tasks.length, point, low: quantile(draws, 0.025), high: quantile(draws, 0.975) }
}

// Mean over tasks of (pass rate B - pass rate A).
export const passDelta = (pairs) =>
  mean(pairs.map(([a, b]) => mean(b.map((t) => (t.pass ? 1 : 0))) - mean(a.map((t) => (t.pass ? 1 : 0)))))

// Ratio of mean tokens B / A, with each task's mean weighted equally.
export const tokenRatio = (key) => (pairs) => {
  const a = mean(pairs.map(([x]) => mean(x.map((t) => t.tokens[key]))))
  const b = mean(pairs.map(([, y]) => mean(y.map((t) => t.tokens[key]))))
  return a ? b / a : null
}

// Ratio of tokens per solved task, B / A: each arm's mean tokens per trial
// over its mean pass rate, every task weighing the same. Below 1, B solves
// tasks for fewer tokens; a lower pass rate raises B's cost per solve.
export const perPassRatio = (value) => (pairs) => {
  const perPass = (side) => {
    const spent = mean(pairs.map((p) => mean(p[side].map(value))))
    const rate = mean(pairs.map((p) => mean(p[side].map((t) => (t.pass ? 1 : 0)))))
    return rate && Number.isFinite(spent) ? spent / rate : null
  }
  const a = perPass(0)
  const b = perPass(1)
  return a && b ? b / a : null
}
export const tokensPerPassRatio = perPassRatio((t) => t.tokens.input + t.tokens.output)
// The same ratio in dollars. Cache reads cost a fraction of fresh input, and
// most of the harness's extra prompt is read from the cache, so the dollar
// ratio can sit near 1x while the token ratio does not.

// Non-inferiority on the pass rate: the arm is no worse than the baseline when
// the lower bound of the paired 95% interval stays above -margin, and worse
// when the whole interval sits below it. Anything else needs more trials.
export function nonInferiority(delta, margin) {
  if (!delta || !Number.isFinite(delta.low)) return 'no data'
  if (delta.low > -margin) return 'not worse'
  if (delta.high < -margin) return 'worse'
  return 'inconclusive'
}

export function groupBy(items, key) {
  const map = new Map()
  for (const item of items) {
    const k = key(item)
    if (!map.has(k)) map.set(k, [])
    map.get(k).push(item)
  }
  return map
}
