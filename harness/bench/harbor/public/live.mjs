// Serves local pages that follow the runs of this machine: every run, the
// outcome of each trial so far, and what each agent is doing.
//
// Usage: node harness/bench/harbor/public/live.mjs [--port 8790] [--price <model>:in=<usd>,cache=<usd>,out=<usd>]...
//
// --price gives a model's price in dollars per million tokens, once per model.
// Without it the pages show no cost.
//
// It only reads: the job files under harness/bench/harbor/jobs/public and
// jobs/pr, the process list, and `docker exec … tail` for a trial whose output is still in
// its container. It listens on 127.0.0.1 only, since a transcript can hold
// anything an agent printed. Nothing here is published.

import { execFile } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { promisify } from 'node:util'
import { livePage } from './board.mjs'
import { groupBy, mean, parsePrice, parseTrial, quantile, readManifest, trialCost } from './lib.mjs'

const HERE = path.dirname(new URL(import.meta.url).pathname)
// The public suites and the pull request bench.
// ponytail: two runs with one name open the public one; put the bench in the URL if that happens.
const JOBS = ['../jobs/public', '../jobs/pr'].map((dir) => path.resolve(HERE, dir))
const PR_BENCH = path.resolve(HERE, '../pr-bench/bench.mjs')
const TAIL = 400_000
const EVENTS = 80
const exec = promisify(execFile)

const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}
const dirs = (dir) => {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
  } catch {
    return []
  }
}
const cut = (text, max) => (text.length > max ? `${text.slice(0, max)}\n… ${text.length - max} more characters` : text)
const secondsSince = (from, to = Date.now()) => (Number.isFinite(from) ? Math.max(0, (to - from) / 1000) : null)

// run.json has no pid, so the process list says whether a run is alive.
async function processes() {
  try {
    const { stdout } = await exec('ps', ['-eo', 'args'], { maxBuffer: 1 << 26 })
    return stdout.split('\n')
  } catch {
    return []
  }
}
// Only the runner itself counts: a shell or a tmux session left open keeps the
// same words in its own command line.
const RUNNER = /^\S*node(\s+-\S+)*\s+\S*(run\.mjs|bench\.mjs\s+run)\s|^\S*python\S*\s+\S*harbor\s+run\s|^\S*pearl\s+run\s/
const isAlive = (name, lines) => lines.some((line) => RUNNER.test(line) && line.split(/[\s/]+/).includes(name))

function readRun(root, name, lines) {
  const manifest = readManifest(path.join(root, name))
  if (!manifest) return null
  const jobs = dirs(path.join(root, name))
    .map((job) => ({ job, result: readJson(path.join(root, name, job, 'result.json')) }))
    .filter((j) => j.result?.stats)
  const sum = (key) => jobs.reduce((t, j) => t + (j.result.stats[key] ?? 0), 0)
  // The manifest of the pull request bench has scenarios, and no end time.
  const { scenarios } = manifest
  // pearl writes no result per job: its trials are counted from their folders.
  const trials = jobs.length ? [] : dirs(path.join(root, name)).filter((job) => /-s\d+$/.test(job)).flatMap((job) => dirs(path.join(root, name, job)).filter((t) => t.includes('__')).map((t) => path.join(root, name, job, t)))
  const ended = trials.filter((dir) => fs.existsSync(path.join(dir, 'result.json'))).length
  const perJob = manifest.taskSet?.tasks?.length ?? scenarios?.length ?? manifest.tasks?.length ?? Math.max(0, ...jobs.map((j) => j.result.n_total_trials ?? 0))
  const alive = isAlive(name, lines)
  const active = alive ? sum('n_running_trials') + trials.length - ended : 0
  const plan = scenarios
    ? Array.from({ length: manifest.samples }, (_, i) => manifest.arms.map((arm) => ({ sample: i + 1, arm }))).flat()
    : (manifest.plan ?? [])
  const done = sum('n_completed_trials') + ended
  const total = plan.length * perJob
  const finishedAt = manifest.finishedAt ?? (scenarios && done >= total ? jobs.map((j) => j.result.finished_at ?? '').sort().at(-1) : null)
  // A resumed run keeps the finishedAt of its first pass, so a live process wins.
  const state = alive ? (active || jobs.length || trials.length ? 'running' : 'waiting') : finishedAt ? 'finished' : 'stopped'
  const end = alive ? Date.now() : Date.parse(finishedAt ?? '')
  return {
    name,
    state,
    series: scenarios ? 'pull requests' : `${manifest.suite} / ${manifest.subset}${manifest.taskSet ? ` (${manifest.taskSet.name})` : ''}`,
    model: manifest.model ?? '',
    opencode: manifest.opencodeVersion ?? '–',
    started: String(manifest.startedAt ?? '').slice(0, 16).replace('T', ' '),
    sec: Number.isFinite(end) ? secondsSince(Date.parse(manifest.startedAt), end) : null,
    done,
    total,
    active,
    plan,
    manifest,
  }
}

export async function listRuns(root = JOBS, lines) {
  lines ??= await processes()
  return [root]
    .flat()
    .flatMap((dir) => dirs(dir).map((name) => readRun(dir, name, lines)))
    .filter(Boolean)
    .sort((a, b) => (b.state === 'running') - (a.state === 'running') || (a.started < b.started ? 1 : -1))
}

// parseTrial copies the trial's database, so a finished trial is read once.
const parsed = new Map()
function readTrial(root, run, job, name, prices) {
  const dir = path.join(root, run.name, job, name)
  const base = { job, name, arm: job.replace(/-s\d+$/, ''), task: name.split('__')[0], sample: job.match(/s\d+$/)?.[0] ?? '' }
  let stamp
  try {
    stamp = fs.statSync(path.join(dir, 'result.json')).mtimeMs
  } catch {}
  if (stamp === undefined || !readJson(path.join(dir, 'result.json'))?.finished_at) {
    let since = NaN
    try {
      since = fs.statSync(path.join(dir, 'config.json')).mtimeMs
    } catch {}
    const running = run.state === 'running'
    return { ...base, state: running ? 'running' : 'stopped', sec: running ? secondsSince(since) : null }
  }
  if (parsed.get(dir)?.stamp !== stamp) {
    const t = parseTrial(dir)
    parsed.set(dir, { stamp, tokens: t.tokens, trial: { ...base, task: t.task, state: t.outcome, sec: t.agentSec, input: t.tokens.input, output: t.tokens.output, context: t.tokens.peakContext } })
  }
  const { trial, tokens } = parsed.get(dir)
  return { ...trial, cost: trialCost({ tokens }, prices[run.model]) }
}

// What the agent printed so far. Harbor copies it out of the container when
// the trial ends.
async function transcript(root, run, trial) {
  const file = path.join(root, run.name, trial.job, trial.name, 'agent', 'opencode-v2.txt')
  try {
    const handle = await fs.promises.open(file)
    try {
      const { size } = await handle.stat()
      const buffer = Buffer.alloc(Math.min(size, TAIL))
      await handle.read(buffer, 0, buffer.length, size - buffer.length)
      return buffer.toString('utf8')
    } finally {
      await handle.close()
    }
  } catch {}
  if (trial.state !== 'running') return ''
  try {
    const container = `${trial.name.toLowerCase()}__env-main-1`
    const { stdout } = await exec('docker', ['exec', container, 'tail', '-c', String(TAIL), '/logs/agent/opencode-v2.txt'], { timeout: 4000, maxBuffer: TAIL * 2 })
    return stdout
  } catch {
    return ''
  }
}

export function events(text) {
  const out = []
  let context = null
  for (const line of text.split('\n')) {
    let e
    try {
      e = JSON.parse(line)
    } catch {
      continue // The tail can start in the middle of a line.
    }
    const at = Number.isFinite(e?.timestamp) ? new Date(e.timestamp).toTimeString().slice(0, 8) : ''
    const part = e?.part ?? {}
    const key = `e-${part.id ?? out.length}`
    if (e?.type === 'step_finish') {
      const t = part.tokens ?? {}
      context = (t.input ?? 0) + (t.cache?.read ?? 0) + (t.cache?.write ?? 0) || context
    } else if (e?.type === 'error') {
      out.push({ key, kind: 'error', at, text: cut(String(e.error?.message ?? e.error?.type ?? 'error'), 2000) })
    } else if (part.type === 'tool') {
      const input = part.state?.input ?? {}
      const result = part.state?.output ?? part.state?.error ?? ''
      out.push({
        key,
        kind: 'tool',
        name: String(part.tool ?? ''),
        state: String(part.state?.status ?? ''),
        at,
        text: cut(typeof input.command === 'string' ? input.command : JSON.stringify(input, null, 2), 3000),
        result: cut(typeof result === 'string' ? result : JSON.stringify(result), 6000),
      })
    } else if ((part.type === 'text' || part.type === 'reasoning') && part.text) {
      out.push({ key, kind: part.type, at, text: cut(String(part.text), 3000) })
    }
  }
  return { list: out, context }
}

const oneLine = (e) => (e ? `${e.kind === 'tool' ? e.name : e.kind}: ${e.text.replace(/\s+/g, ' ').slice(0, 120)}` : 'starting')

const SCORED = new Set(['pass', 'fail', 'timeout', 'agent-error'])
function byTask(trials) {
  const ended = trials.filter((t) => t.state !== 'running' && t.state !== 'stopped')
  return [...groupBy(ended, (t) => t.task)]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([task, all]) => {
      const scored = all.filter((t) => SCORED.has(t.state))
      const of = (key) => scored.map((t) => t[key])
      return {
        task,
        passes: scored.filter((t) => t.state === 'pass').length,
        scored: scored.length,
        dropped: all.length - scored.length,
        context: quantile(of('context'), 0.5),
        context_max: quantile(of('context'), 1),
        sec: quantile(of('sec'), 0.5),
        input: mean(of('input')),
        output: mean(of('output')),
        cost: mean(of('cost')),
      }
    })
}

// The report and effects tools do the statistics. They take seconds on a large
// run, so each result is kept until another trial ends.
const analyses = new Map()
function analyse(root, run, price) {
  const key = JSON.stringify([root, run.name, run.done, price ?? null])
  if (!analyses.has(key)) {
    const priceArgs = price ? ['--price', Object.entries(price).map(([k, v]) => `${k}=${v}`).join(',')] : []
    const tool = async (...command) =>
      JSON.parse((await exec(process.execPath, [...command, path.join(root, run.name), '--json', ...priceArgs], { maxBuffer: 1 << 26 })).stdout)
    const work = run.manifest.scenarios
      ? tool(PR_BENCH, 'report')
      : Promise.all([tool(path.join(HERE, 'report.mjs')), run.manifest.subset === 'factorial' ? tool(path.join(HERE, 'effects.mjs')) : null])
    work.catch(() => analyses.delete(key))
    analyses.set(key, work)
  }
  return analyses.get(key)
}
async function analysisPage(root, run, price) {
  const note = run.done < run.total ? `This run stopped early: ${run.done} of ${run.total} trials ended. The arms may not cover the same tasks.` : ''
  const result = await analyse(root, run, price)
  if (run.manifest.scenarios) return livePage({ view: 'analysis', runs: [run], pr: [{ arms: result.arms, paired: result.paired }], note })
  const [record, effects] = result
  const switches = Object.entries(effects?.results ?? {}).map(([name, r]) => ({ name, first_request: r.firstRequest, input: r.input, cost: r.cost, pass: r.pass }))
  return livePage({ view: 'analysis', runs: [run], records: [record], switches, note })
}

// The page for a path, or null. Names are matched against directory listings,
// so a path can only name something that is there.
export async function render(pathname, { root: roots = JOBS, lines, prices = {} } = {}) {
  const parts = pathname.split('/').filter(Boolean)
  if (!parts.length) return livePage({ view: 'runs', runs: await listRuns(roots, lines) })
  const [kind, name, job, trialName] = parts
  const root = [roots].flat().find((dir) => dirs(dir).includes(name))
  if (kind !== 'run' || !root || ![2, 3, 4].includes(parts.length)) return null
  const run = readRun(root, name, lines ?? (await processes()))
  if (!run) return null
  if (parts.length === 3) return job === 'analysis' && run.state !== 'running' && run.state !== 'waiting' ? analysisPage(root, run, prices[run.model]) : null

  if (parts.length === 4) {
    if (!dirs(path.join(root, name)).includes(job) || !dirs(path.join(root, name, job)).includes(trialName)) return null
    const trial = readTrial(root, run, job, trialName, prices)
    const { list, context } = events(await transcript(root, run, trial))
    const note = list.length > EVENTS ? `Only the last ${EVENTS} steps are shown.` : ''
    return livePage({ view: 'trial', runs: [run], trials: [{ ...trial, context: trial.context ?? context }], events: list.slice(-EVENTS).reverse(), note })
  }

  const planned = run.manifest.taskSet?.tasks ?? run.manifest.tasks ?? run.manifest.scenarios ?? []
  const trials = dirs(path.join(root, name)).flatMap((j) =>
    dirs(path.join(root, name, j)).filter((t) => t.includes('__')).map((t) => readTrial(root, run, j, t, prices)),
  )
  const shown = await Promise.all(
    trials.map(async (t) => {
      if (t.state !== 'running') return t
      const { list, context } = events(await transcript(root, run, t))
      return { ...t, context, last: oneLine(list.at(-1)) }
    }),
  )
  // Harbor cuts a long task name in the folder of a trial that has not ended.
  for (const t of shown) if (!planned.includes(t.task)) t.task = planned.find((task) => task.startsWith(t.task)) ?? t.task
  const tasks = [...new Set([...planned, ...shown.map((t) => t.task)])].sort()
  const live = run.state === 'running' || run.state === 'waiting'
  const jobs = run.plan.map(({ arm, sample }) => {
    const id = `${arm}-s${sample}`
    const mine = shown.filter((t) => t.job === id)
    const missing = tasks.filter((task) => !mine.some((t) => t.task === task))
    shown.push(...missing.map((task) => ({ job: id, name: '', arm, task, sample: `s${sample}`, state: live ? 'to run' : 'not run' })))
    const ended = mine.filter((t) => t.state !== 'running' && t.state !== 'stopped').length
    const finished = readJson(path.join(root, name, id, 'result.json'))?.finished_at || ended === tasks.length
    const started = dirs(path.join(root, name)).includes(id)
    return {
      arm,
      sample: `s${sample}`,
      state: finished ? 'done' : live ? (started ? 'running' : 'to run') : started ? 'stopped' : 'not run',
      done: ended,
      total: tasks.length,
    }
  })
  shown.sort((a, b) => a.sample.localeCompare(b.sample, 'en', { numeric: true }))
  const scored = trials.filter((t) => SCORED.has(t.state))
  const sum = (key) => {
    const values = scored.map((t) => t[key]).filter(Number.isFinite)
    return values.length ? values.reduce((a, b) => a + b, 0) : null
  }
  const totals = { agent_sec: sum('sec'), input: sum('input'), output: sum('output'), cost: sum('cost') }
  const flags = { priced: Boolean(prices[run.model]), analysis: scored.length > 0 && run.state !== 'running' && run.state !== 'waiting' }
  return livePage({ view: 'run', runs: [{ ...run, ...totals, ...flags }], by_task: byTask(trials), arms: run.manifest.arms ?? [], tasks, jobs, trials: shown })
}

const FILES = { '/style.css': 'text/css', '/live.js': 'text/javascript' }

export function serve(port, options) {
  const server = http.createServer(async (req, res) => {
    const send = (code, type, body) => {
      res.writeHead(code, {
        'content-type': `${type}; charset=utf-8`,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      })
      res.end(body)
    }
    try {
      // A foreign Host is another site reaching this port through DNS.
      if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? '')) return send(403, 'text/plain', 'Open this page on 127.0.0.1.')
      if (req.method !== 'GET') return send(405, 'text/plain', 'Read only.')
      const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname)
      if (FILES[pathname]) return send(200, FILES[pathname], fs.readFileSync(path.join(HERE, 'board', pathname.slice(1))))
      const page = await render(pathname, options)
      return page ? send(200, 'text/html', page) : send(404, 'text/plain', 'No such run or trial.')
    } catch (error) {
      console.error(`live.mjs: ${error.message}`)
      return send(500, 'text/plain', 'This page failed. The terminal of live.mjs says why.')
    }
  })
  return new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', () => resolve(server)))
}

if (process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  const i = process.argv.indexOf('--port')
  const port = Number(i >= 0 ? process.argv[i + 1] : 8790)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('live.mjs: --port must be a port number')
    process.exit(2)
  }
  const prices = {}
  process.argv.forEach((arg, n) => {
    if (process.argv[n - 1] !== '--price') return
    const at = arg.lastIndexOf(':')
    const price = parsePrice(arg.slice(at + 1))
    if (at < 1 || !['in', 'cache', 'out'].every((k) => price[k] >= 0)) {
      console.error('live.mjs: --price must look like provider/model:in=1,cache=0.1,out=2')
      process.exit(2)
    }
    prices[arg.slice(0, at)] = price
  })
  try {
    await serve(port, { prices })
    console.log(`live runs: http://127.0.0.1:${port}/`)
  } catch (error) {
    console.error(`live.mjs: ${error.message}`)
    process.exit(1)
  }
}
