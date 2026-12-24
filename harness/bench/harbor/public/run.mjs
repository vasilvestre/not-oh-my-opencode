// Runs one subset of a public suite with pearl (https://github.com/vasilvestre/pearl),
// a runner that reads Harbor's job files and writes Harbor's result folders.
// Its queue keeps the arms side by side, sample by sample, so drift in the
// provider's latency or the model's behaviour spreads over the arms instead of
// landing on one of them.
//
// Usage:
//   node harness/bench/harbor/public/run.mjs <suite> <subset> [--samples N] [--arms a,b] [--slots N] [--run-id ID] [--model provider/model] [--tasks ablation|a,b,c] [--print]
//
// --slots is the number of trials at the same time, concurrentTrials of
// suites.json by default.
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
// --print shows the pearl command without running it. PEARL names another
// binary than the `pearl` on the PATH.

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
// Trials at the same time, every arm together.
const slotsFlag = flag('--slots')
if (slotsFlag !== undefined && !/^[1-9]\d*$/.test(slotsFlag)) {
  console.error('run.mjs: --slots must be a positive integer')
  process.exit(2)
}
const [suiteName, subset] = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'))
const suite = spec.suites[suiteName]
if (!suite || !['smoke', 'calibrate', 'main', 'ablation', 'factorial'].includes(subset)) {
  console.error('usage: run.mjs <suite> <smoke|calibrate|main|ablation|factorial> [--samples N] [--arms a,b] [--slots N] [--run-id ID] [--model provider/model] [--tasks ablation|a,b,c] [--print]')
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

const plan = []
for (let s = 1; s <= samples; s += 1) for (const arm of arms) plan.push({ sample: s, arm })

// Resuming a run (same --run-id) keeps its original settings.
const previous = path.join(ROOT, jobsDir, 'run.json')
let resumed = null
if (fs.existsSync(previous)) {
  resumed = JSON.parse(fs.readFileSync(previous, 'utf8'))
  if (resumed.suite !== suiteName || resumed.subset !== subset) {
    console.error(`run.mjs: ${jobsDir} holds ${resumed.suite}/${resumed.subset}, not ${suiteName}/${subset}`)
    process.exit(2)
  }
  // pearl does not see the trials of an older run as done: it would run them again.
  if (resumed.runner !== 'pearl') {
    console.error(`run.mjs: ${jobsDir} was run by Harbor; start a new --run-id`)
    process.exit(2)
  }
}
const slots = Number(slotsFlag ?? resumed?.slots ?? spec.concurrentTrials ?? 4)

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
  runner: 'pearl',
  model: modelOverride ?? spec.model,
  taskSet,
  opencodeVersion: spec.opencodeVersion,
  dataset: suite.dataset,
  slots,
  startedAt: new Date().toISOString(),
  plan,
}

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
// The run's own copy of an arm's job file, with the run's model and tasks.
function configFor(arm) {
  const generated = `harness/bench/harbor/public/jobs/${suiteName}-${subset}-${arm}.json`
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

const PEARL = process.env.PEARL || 'pearl'
const pearlArgs = [
  'run',
  ...manifest.arms.map((arm) => path.join(jobsDir, 'configs', `${arm}.json`)),
  '--name', runId, '--out', path.dirname(jobsDir), '--samples', String(manifest.samples), '--slots', String(slots),
]
if (args.includes('--print')) {
  console.log([PEARL, ...pearlArgs].join(' '))
  process.exit(0)
}
try {
  manifest.pearl = execFileSync(PEARL, ['--version'], { encoding: 'utf8' }).trim()
} catch {
  console.error('run.mjs: pearl is not on the PATH; see https://github.com/vasilvestre/pearl#install, or set PEARL')
  process.exit(2)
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

  const firstJob = JSON.parse(fs.readFileSync(path.join(HERE, 'jobs', `${suiteName}-${subset}-${manifest.arms[0]}.json`), 'utf8'))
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
console.log(`run ${runId}: ${manifest.plan.length} job(s), ${slots} trial(s) at a time, ${manifest.pearl}`)
console.log(`Follow it: pearl view ${path.dirname(jobsDir)}, then http://127.0.0.1:8791/${runId}`)

const missingJobs = manifest.arms.filter(
  (arm) => !fs.existsSync(path.join(HERE, 'jobs', `${suiteName}-${subset}-${arm}.json`)),
)
if (missingJobs.length) {
  console.error(`run.mjs: no job file for arm(s) ${missingJobs.join(', ')}; the job files changed since this run started`)
  process.exit(2)
}

for (const arm of manifest.arms) configFor(arm)
const child = spawn(PEARL, pearlArgs, { cwd: ROOT, stdio: 'inherit' })
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
const code = await new Promise((resolve) => {
  child.on('error', (error) => {
    console.error(`run.mjs: ${error.message}`)
    resolve(1)
  })
  child.on('close', (status) => resolve(status ?? 1))
})
if (code !== 0) {
  console.error(`run.mjs: pearl exited ${code}; the same command resumes the run`)
  process.exit(code)
}

manifest.finishedAt = new Date().toISOString()
fs.writeFileSync(path.join(ROOT, jobsDir, 'run.json'), `${JSON.stringify(manifest, null, 2)}\n`)
console.log(`run ${runId} done. Report: node harness/bench/harbor/public/report.mjs ${jobsDir}`)
