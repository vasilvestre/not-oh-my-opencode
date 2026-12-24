// Runs one subset of a public suite with every arm interleaved: each sample
// runs all arms once, in a fresh shuffled order, so drift in the provider's
// latency or the model's behaviour during the run spreads over the arms
// instead of landing on one of them.
//
// Usage:
//   node harness/bench/harbor/public/run.mjs <suite> <subset> [--samples N] [--arms a,b] [--seed S] [--run-id ID] [--model provider/model] [--tasks ablation|a,b,c] [--print]
//
// --model runs the subset on another model than suites.json's, for example a
// free one. The run gets its own copy of each job with that model, under
// <run-dir>/configs/, and run.json records it; a resumed run keeps it.
//
// --tasks runs the subset on part of its tasks: `ablation` for the suite's
// short list, or task names separated by commas. It suits cost, time and
// weak-model runs; a pass-rate verdict needs the whole frozen list. The task
// set is recorded, and reports file such a run as its own series.
//
// Every job lands in harness/bench/harbor/jobs/public/<run-id>/<arm>-s<N>.
// --print lists the commands without running them. Run from the repository
// root with OPENCODE_API_KEY set.

import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { readyImages } from './ready-images.mjs'

const HERE = path.dirname(new URL(import.meta.url).pathname)
const ROOT = path.resolve(HERE, '../../../..')
const spec = JSON.parse(fs.readFileSync(path.join(HERE, 'suites.json'), 'utf8'))

const args = process.argv.slice(2)
const flag = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const jobConcurrencyFlag = flag('--job-concurrency')
if (jobConcurrencyFlag !== undefined && !/^[1-9]\d*$/.test(jobConcurrencyFlag)) {
  console.error('run.mjs: --job-concurrency must be a positive integer')
  process.exit(2)
}
// --slots N: a pool of N places shared by every run started with --slots on
// this machine. Each place runs one job, one trial at a time, so N trials run
// at once in total, whichever runs they belong to, and a run that ends hands
// its places to the others instead of leaving them empty.
const slotsFlag = flag('--slots')
if (slotsFlag !== undefined && !/^[1-9]\d*$/.test(slotsFlag)) {
  console.error('run.mjs: --slots must be a positive integer')
  process.exit(2)
}
const [suiteName, subset] = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'))
const suite = spec.suites[suiteName]
if (!suite || !['smoke', 'calibrate', 'main', 'ablation', 'factorial'].includes(subset)) {
  console.error('usage: run.mjs <suite> <smoke|calibrate|main|ablation|factorial> [--samples N] [--arms a,b] [--seed S] [--run-id ID] [--model provider/model] [--tasks ablation|a,b,c] [--job-concurrency N | --slots N] [--print]')
  process.exit(2)
}

const jobFiles = fs
  .readdirSync(path.join(HERE, 'jobs'))
  .filter((f) => f.startsWith(`${suiteName}-${subset}-`) && f.endsWith('.json'))
let arms = jobFiles.map((f) => f.slice(`${suiteName}-${subset}-`.length, -'.json'.length)).sort()
if (flag('--arms')) arms = flag('--arms').split(',').filter((a) => arms.includes(a))
if (arms.length === 0) {
  console.error(`run.mjs: no job files for ${suiteName}-${subset}; run make-jobs.mjs, and calibrate before main or ablation`)
  process.exit(2)
}

const defaultSamples =
  subset === 'calibrate'
    ? suite.calibrationSamples
    : subset === 'main'
      ? suite.samples
      : subset === 'ablation'
        ? (suite.ablationSamples ?? suite.samples)
        : subset === 'factorial'
          ? (suite.factorialSamples ?? 2)
          : 1
const samples = Number(flag('--samples') ?? defaultSamples)
const modelOverride = flag('--model')
if (modelOverride && !/^[A-Za-z0-9][A-Za-z0-9._+-]*\/[A-Za-z0-9][A-Za-z0-9._:+/@-]*$/.test(modelOverride)) {
  console.error(`run.mjs: --model must look like provider/model, got ${modelOverride}`)
  process.exit(2)
}
const runId = flag('--run-id') ?? `${suiteName}-${subset}-${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}`
const jobsDir = path.join('harness/bench/harbor/jobs/public', runId)

// Small seeded PRNG (mulberry32) so a run's arm order can be replayed.
let seed = Number(flag('--seed') ?? Date.now() % 2 ** 32) >>> 0
const seedUsed = seed
function random() {
  seed = (seed + 0x6d2b79f5) >>> 0
  let t = seed
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
}
function shuffled(list) {
  const out = [...list]
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

let plan = []
for (let s = 1; s <= samples; s += 1) {
  for (const arm of shuffled(arms)) plan.push({ sample: s, arm })
}

// Resuming a run (same --run-id) keeps its original order and settings.
const previous = path.join(ROOT, jobsDir, 'run.json')
let resumed = null
if (fs.existsSync(previous)) {
  resumed = JSON.parse(fs.readFileSync(previous, 'utf8'))
  if (resumed.suite !== suiteName || resumed.subset !== subset) {
    console.error(`run.mjs: ${jobsDir} holds ${resumed.suite}/${resumed.subset}, not ${suiteName}/${subset}`)
    process.exit(2)
  }
  plan = resumed.plan
}

const totalConcurrency = Math.max(1, Number(spec.concurrentTrials ?? 1))
const requestedJobConcurrency = Math.min(
  Number(jobConcurrencyFlag ?? resumed?.jobConcurrency ?? 1),
  totalConcurrency,
)
const slots = slotsFlag ? Number(slotsFlag) : null
const jobConcurrency = slots ?? Math.max(1, Math.floor(requestedJobConcurrency))
const perJobConcurrency = slots
  ? 1
  : (resumed?.perJobConcurrency ?? Math.max(1, Math.floor(totalConcurrency / jobConcurrency)))

// Which tasks this run keeps: every task of the job files, or part of them.
const tasksFlag = flag('--tasks')
let taskSet = null
if (tasksFlag) {
  const wanted = tasksFlag === 'ablation' ? (suite.ablation ?? []) : tasksFlag.split(',').map((t) => t.trim()).filter(Boolean)
  const sample = JSON.parse(fs.readFileSync(path.join(HERE, 'jobs', jobFiles.find((f) => f.endsWith(`-${arms[0]}.json`))), 'utf8'))
  const available = sample.datasets[0].task_names.map((t) => t.replace(/^.*\//, ''))
  const unknown = wanted.filter((t) => !available.includes(t))
  if (wanted.length === 0 || unknown.length) {
    console.error(`run.mjs: --tasks ${tasksFlag}: ${wanted.length === 0 ? 'no task' : `not in ${suiteName}-${subset}: ${unknown.join(', ')}`}`)
    process.exit(2)
  }
  taskSet = { name: tasksFlag === 'ablation' ? 'ablation' : `custom-${wanted.length}`, tasks: wanted }
}

const manifest = resumed ?? {
  runId,
  suite: suiteName,
  subset,
  arms,
  samples,
  seed: seedUsed,
  model: modelOverride ?? spec.model,
  taskSet,
  opencodeVersion: spec.opencodeVersion,
  dataset: suite.dataset,
  jobConcurrency,
  perJobConcurrency,
  slots,
  startedAt: new Date().toISOString(),
  plan,
}

// The job file an arm runs: the generated one, or the run's own copy with
// the run's model and tasks.
if (resumed && modelOverride && modelOverride !== resumed.model) {
  console.error(`run.mjs: ${jobsDir} runs ${resumed.model}, not ${modelOverride}; start a new --run-id for another model`)
  process.exit(2)
}
if (resumed && tasksFlag && JSON.stringify(taskSet) !== JSON.stringify(resumed.taskSet ?? null)) {
  console.error(`run.mjs: ${jobsDir} runs another task set; start a new --run-id for --tasks ${tasksFlag}`)
  process.exit(2)
}
const runModel = manifest.model
const runTasks = manifest.taskSet ?? null
const ownCopy = runModel !== spec.model || runTasks !== null
function configFor(arm) {
  const generated = `harness/bench/harbor/public/jobs/${suiteName}-${subset}-${arm}.json`
  if (!ownCopy) return generated
  const job = JSON.parse(fs.readFileSync(path.join(ROOT, generated), 'utf8'))
  for (const agent of job.agents) agent.model_name = runModel
  if (runTasks) {
    for (const dataset of job.datasets) {
      dataset.task_names = dataset.task_names.filter((t) => runTasks.tasks.includes(t.replace(/^.*\//, '')))
    }
  }
  const copy = path.join(jobsDir, 'configs', `${arm}.json`)
  fs.mkdirSync(path.join(ROOT, path.dirname(copy)), { recursive: true })
  fs.writeFileSync(path.join(ROOT, copy), `${JSON.stringify(job, null, 2)}\n`)
  return copy
}

if (args.includes('--print')) {
  for (const step of plan) {
    console.log(
      `harness/bench/harbor/run-harbor.sh run -c ${ownCopy ? `${jobsDir}/configs/${step.arm}.json` : `harness/bench/harbor/public/jobs/${suiteName}-${subset}-${step.arm}.json`} -o ${jobsDir} --job-name ${step.arm}-s${step.sample} --n-concurrent ${perJobConcurrency}`,
    )
  }
  process.exit(0)
}

// Which harness each arm runs: the version is the arm name's suffix. Record
// each version's image ID and labels, and refuse to start when an image or
// its skills copy is missing.
function harnessVersions() {
  const out = {}
  for (const version of spec.harnessVersions) {
    if (!manifest.arms.some((arm) => arm.endsWith(`-${version}`))) continue
    const image = `${spec.bundleRepository}:${version}`
    const skills = path.join(HERE, '..', '.skills', version)
    let inspect
    try {
      inspect = JSON.parse(execFileSync('docker', ['image', 'inspect', image], { encoding: 'utf8' }))[0]
    } catch {
      throw new Error(`missing image ${image}: build it, or tag an existing bench image with that version`)
    }
    if (!fs.existsSync(skills)) {
      throw new Error(`missing ${path.relative(ROOT, skills)}: run harness/bench/harbor/snapshot-skills.sh ${image} ${version}`)
    }
    const labels = inspect?.Config?.Labels ?? {}
    out[version] = {
      image,
      id: String(inspect.Id ?? '').replace(/^sha256:/, '').slice(0, 12),
      commit: labels['org.vasilvestre.harness.commit'] ?? null,
      content: labels['org.vasilvestre.harness.content'] ?? null,
    }
  }
  return out
}

const requiredEnv = [
  ...new Set([...JSON.stringify(spec.providers ?? {}).matchAll(/\{env:([A-Z0-9_]+)\}/g)].map((match) => match[1])),
]
if (!requiredEnv.length) requiredEnv.push('OPENCODE_API_KEY')
for (const name of requiredEnv) {
  if (!process.env[name]) {
    console.error(`run.mjs: set ${name} first`)
    process.exit(2)
  }
}

// The job files mount uv from this image, and Docker does not pull a mount.
const uvImage = 'ghcr.io/astral-sh/uv:0.9.5'
try {
  execFileSync('docker', ['image', 'inspect', uvImage], { stdio: 'ignore' })
} catch {
  execFileSync('docker', ['pull', uvImage], { stdio: 'inherit' })
}

try {
  const current = harnessVersions()
  if (manifest.harness) {
    // A resumed run must keep the images it started with.
    for (const [version, info] of Object.entries(manifest.harness)) {
      if (current[version] && current[version].id !== info.id) {
        throw new Error(`${info.image} changed since this run started (${info.id} -> ${current[version].id}); finish it on the same image or start a new --run-id`)
      }
    }
  } else manifest.harness = current

  const firstJob = JSON.parse(fs.readFileSync(path.join(HERE, 'jobs', `${suiteName}-${subset}-${plan[0].arm}.json`), 'utf8'))
  const taskImages = await readyImages(spec, suiteName, manifest.taskSet?.tasks ?? firstJob.datasets[0].task_names.map((t) => t.replace(/^.*\//, '')))
  const changed = Object.keys(manifest.taskImages ?? {}).filter((task) => manifest.taskImages[task] !== taskImages[task])
  if (changed.length) throw new Error(`the image of ${changed.join(', ')} changed since this run started; start a new --run-id`)
  manifest.taskImages = taskImages
} catch (error) {
  console.error(`run.mjs: ${error.message}`)
  process.exit(2)
}

fs.mkdirSync(path.join(ROOT, jobsDir), { recursive: true })
fs.writeFileSync(path.join(ROOT, jobsDir, 'run.json'), `${JSON.stringify(manifest, null, 2)}\n`)
console.log(`run ${runId}: ${plan.length} job(s), seed ${seedUsed}`)
console.log(`Follow it: node harness/bench/harbor/public/live.mjs, then http://127.0.0.1:8790/run/${runId}`)

const missingJobs = [...new Set(plan.map((step) => step.arm))].filter(
  (arm) => !fs.existsSync(path.join(HERE, 'jobs', `${suiteName}-${subset}-${arm}.json`)),
)
if (missingJobs.length) {
  console.error(`run.mjs: no job file for arm(s) ${missingJobs.join(', ')}; the job files changed since this run started`)
  process.exit(2)
}

// The shared pool: one lock file per place, holding the owner's pid. A file
// whose process is gone is a place freed by a crash.
const SLOTS_DIR = path.join(ROOT, 'harness/bench/harbor/jobs/public/.slots')
const held = new Set()
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}
async function acquireSlot(jobName) {
  fs.mkdirSync(SLOTS_DIR, { recursive: true })
  for (;;) {
    for (let i = 0; i < slots; i += 1) {
      const file = path.join(SLOTS_DIR, `slot-${i}`)
      try {
        fs.writeFileSync(file, JSON.stringify({ pid: process.pid, runId, job: jobName, since: new Date().toISOString() }), { flag: 'wx' })
        held.add(file)
        return file
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
        let owner = null
        try {
          owner = JSON.parse(fs.readFileSync(file, 'utf8'))
        } catch {}
        if (owner && Number.isInteger(owner.pid) && !alive(owner.pid)) fs.rmSync(file, { force: true })
      }
    }
    await sleep(5000)
  }
}
function releaseSlot(file) {
  if (!file) return
  held.delete(file)
  fs.rmSync(file, { force: true })
}
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    for (const file of held) fs.rmSync(file, { force: true })
    process.exit(130)
  })
}

let next = 0
async function worker() {
  while (next < plan.length) {
    const index = next
    next += 1
    const step = plan[index]
    const jobName = `${step.arm}-s${step.sample}`
    if (fs.existsSync(path.join(ROOT, jobsDir, jobName, 'result.json'))) {
      console.log(`[${index + 1}/${plan.length}] ${jobName}: already done, skipping`)
      continue
    }
    const slot = slots ? await acquireSlot(jobName) : null
    console.log(`[${index + 1}/${plan.length}] ${jobName}${slot ? ` (${path.basename(slot)})` : ''}`)
    await new Promise((resolve) => {
      const child = spawn(
        path.join(ROOT, 'harness/bench/harbor/run-harbor.sh'),
        ['run', '-c', configFor(step.arm), '-o', jobsDir, '--job-name', jobName, '--n-concurrent', String(perJobConcurrency)],
        { cwd: ROOT, stdio: 'inherit', env: process.env },
      )
      let settled = false
      const done = (code) => {
        if (settled) return
        settled = true
        releaseSlot(slot)
        if (code !== 0) console.error(`run.mjs: ${jobName} exited ${code}; continuing`)
        resolve()
      }
      child.on('error', (error) => {
        console.error(`run.mjs: ${jobName} failed to start: ${error.message}; continuing`)
        done(null)
      })
      child.on('close', (code) => done(code))
    })
  }
}
await Promise.all(Array.from({ length: Math.min(jobConcurrency, plan.length) }, () => worker()))

manifest.finishedAt = new Date().toISOString()
fs.writeFileSync(path.join(ROOT, jobsDir, 'run.json'), `${JSON.stringify(manifest, null, 2)}\n`)
console.log(`run ${runId} done. Report: node harness/bench/harbor/public/report.mjs ${jobsDir}`)
