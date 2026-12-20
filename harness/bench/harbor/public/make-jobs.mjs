// Generates the Harbor job files for the public suites from suites.json.
// One file per suite, subset and arm, so every arm of a subset runs the same
// tasks with the same model, OpenCode version and permissions. Only the
// harness differs.
//
// Run: node harness/bench/harbor/public/make-jobs.mjs          (rewrite jobs/)
//      node harness/bench/harbor/public/make-jobs.mjs --check  (fail on drift)

import fs from 'node:fs'
import path from 'node:path'

const HERE = path.dirname(new URL(import.meta.url).pathname)
const JOBS = path.join(HERE, 'jobs')
const spec = JSON.parse(fs.readFileSync(path.join(HERE, 'suites.json'), 'utf8'))
const check = process.argv.includes('--check')

// The harness lives in the bench image. Public tasks bring their own images,
// so the arms that use the harness mount it from the bench image, read-only.
// /usr/local/sbin is on root's PATH in Debian, Ubuntu and python images and is
// empty there; check-images.sh verifies both for every task image.
function bundleMounts(image) {
  const mount = (subpath, target) => ({
    type: 'image',
    source: image,
    target,
    read_only: true,
    image: { subpath },
  })
  return [
    mount('opt/opencode-harness', '/opt/opencode-harness'),
    mount('opt/awf', '/opt/awf'),
    mount('opt/opencode-dots', '/opt/opencode-dots'),
    mount('opt/harness-bin', '/usr/local/sbin'),
  ]
}

const PERMISSIONS = ['read', 'glob', 'grep', 'list', 'edit', 'write', 'shell', 'mcp.use'].map((action) => ({
  action,
  resource: '*',
  effect: 'allow',
}))

// Harbor installs OpenCode for root under this prefix when skip_install is off.
const OPENCODE_BIN = '/root/.harbor/agents/opencode-v2/node_modules/.bin/opencode'

function awfRoute(model) {
  return [
    '## Route the task through the bench-task workflow',
    '',
    'This run measures the `bench-task` workflow. If you have the `awf_run` tool, use it for the task above:',
    '',
    '1. Write the task text above, verbatim and complete, to `/tmp/bench-task.md`.',
    `2. Call \`awf_run\` with \`{"workflow": "bench-task", "inputs": {"dir": "<the task's working directory, /app when the task names none>", "task_file": "/tmp/bench-task.md", "model": "${model}"}, "wait": true}\`. The call blocks until the workflow ends. Do not call \`awf_follow\` in a loop and do not end your turn while it runs.`,
    '3. When it returns, read `/logs/agent/awf-state/bench-task/review.md` if it exists. If the workflow failed, or the review still lists unmet requirements, finish the task yourself and check it.',
    '',
    'If `awf_run` is not available, do the task directly.',
  ].join('\n')
}

const ARMS = {
  // Plain OpenCode: no plugin, no skill, no mount.
  bare: () => ({ plugins: [], mounts: null, skills: [], extra: [] }),
  // Every harness plugin and skill except AWF.
  harness: () => ({
    plugins: [
      {
        package: '/opt/opencode-harness',
        options: { log: '/logs/agent/harness-metrics.jsonl', disabled: ['awf'] },
      },
    ],
    mounts: bundleMounts(spec.bundleImage),
    skills: ['./skills'],
    extra: [],
  }),
  // The harness arm without plain-style, the largest fixed prompt cost
  // (about 2.2k tokens per request on the local overhead task). Paired with
  // `harness`, it prices plain-style in tokens and in score.
  'harness-no-plain-style': () => ({
    plugins: [
      {
        package: '/opt/opencode-harness',
        options: { log: '/logs/agent/harness-metrics.jsonl', disabled: ['awf', 'plain-style'] },
      },
    ],
    mounts: bundleMounts(spec.bundleImage),
    skills: ['./skills'],
    extra: [],
  }),
  // The harness arm without shell-guard's system prompt hint. Paired with
  // `harness`, it shows whether the hint prevents refused shell reads (the
  // shell-guard / block / read row) and what that saves.
  'harness-no-hint': () => ({
    plugins: [
      {
        package: '/opt/opencode-harness',
        options: {
          log: '/logs/agent/harness-metrics.jsonl',
          disabled: ['awf'],
          plugins: { 'shell-guard': { hint: false } },
        },
      },
    ],
    mounts: bundleMounts(spec.bundleImage),
    skills: ['./skills'],
    extra: [],
  }),
  // The full harness, with the task routed through bench-task.
  'harness-awf': () => ({
    plugins: [
      {
        package: '/opt/opencode-harness',
        options: {
          log: '/logs/agent/harness-metrics.jsonl',
          plugins: {
            awf: {
              awfBin: '/usr/local/sbin/awf',
              opencodeBin: OPENCODE_BIN,
              packsDir: '/opt/awf/workflow-packs',
              dotsHome: '/opt/opencode-dots',
              workflowsDir: '/opt/opencode-dots/workflows',
              stateDir: '/logs/agent/awf-state',
            },
          },
        },
      },
    ],
    mounts: bundleMounts(spec.bundleImage),
    skills: ['./skills'],
    extra: [awfRoute(spec.model)],
  }),
}

function job(suiteName, suite, subset, arm, tasks) {
  const parts = ARMS[arm]()
  // Harbor names registry tasks with the dataset namespace, while suites.json
  // and the image map use the short name.
  const namespace = suite.dataset.name.split('/')[0]
  const taskNames = tasks.map((task) => `${namespace}/${task}`)
  const config = {
    schema_version: 2,
    job_name: `${suiteName}-${subset}-${arm}`,
    jobs_dir: 'harness/bench/harbor/jobs/public',
    n_samples: 1,
    n_concurrent_trials: spec.concurrentTrials,
    quiet: true,
    // Retry only infrastructure failures; Harbor's default exclusions keep
    // agent timeouts and wrong answers as results.
    retry: { max_retries: 2 },
    agents: [
      {
        name: 'opencode-v2',
        model_name: spec.model,
        ...(parts.skills.length ? { skills: parts.skills } : {}),
        kwargs: {
          version: spec.opencodeVersion,
          // OpenCode's web tools ask for approval, and a headless run cannot
          // answer: the run then ends in an error event (seen on extract-elf).
          // In these runs the search never worked anyway. A hard deny makes the
          // tool fail cleanly, the same in every arm, and keeps the agent off
          // pages that publish benchmark solutions.
          disable_web_search: true,
          opencode_config: {
            permissions: PERMISSIONS,
            policies: [{ action: 'mcp.use', resource: '*', effect: 'allow' }],
            plugins: parts.plugins,
          },
        },
        env: { OPENCODE_API_KEY: '${OPENCODE_API_KEY}', BENCH_ARM: arm },
      },
    ],
    datasets: [{ name: suite.dataset.name, ref: suite.dataset.ref, task_names: taskNames }],
  }
  if (parts.mounts) config.environment = { mounts: parts.mounts }
  if (parts.extra.length) config.extra_instructions = parts.extra
  return config
}

const want = new Map()
for (const [suiteName, suite] of Object.entries(spec.suites)) {
  const subsets = [
    ['smoke', suite.smoke, Object.keys(ARMS)],
    // Calibration measures headroom on plain OpenCode only.
    ['calibrate', suite.pool, ['bare']],
    // The verdict: plain OpenCode, the harness, the harness with AWF.
    ['main', suite.frozen, ['bare', 'harness', 'harness-awf']],
    // One component removed at a time, on short frozen tasks where a fixed
    // prompt difference shows with few trials. Paired with `harness`.
    // Generated once the frozen list exists, like main.
    ['ablation', suite.frozen?.length ? suite.ablation : [], ['harness', 'harness-no-hint', 'harness-no-plain-style']],
  ]
  for (const [subset, tasks, arms] of subsets) {
    if (!tasks?.length) continue
    for (const task of tasks) {
      if (!suite.pool.includes(task)) throw new Error(`${suiteName}.${subset}: ${task} is not in the pool`)
      if (subset === 'ablation' && !suite.frozen.includes(task)) throw new Error(`${suiteName}.ablation: ${task} is not frozen`)
    }
    for (const arm of arms) {
      const file = `${suiteName}-${subset}-${arm}.json`
      want.set(file, `${JSON.stringify(job(suiteName, suite, subset, arm, tasks), null, 2)}\n`)
    }
  }
}

const drift = []
const have = fs.existsSync(JOBS) ? fs.readdirSync(JOBS).filter((f) => f.endsWith('.json')) : []
for (const file of have) {
  if (want.has(file)) continue
  drift.push(`${file}: no longer generated`)
  if (!check) fs.rmSync(path.join(JOBS, file))
}
for (const [file, body] of want) {
  const target = path.join(JOBS, file)
  if (fs.existsSync(target) && fs.readFileSync(target, 'utf8') === body) continue
  drift.push(`${file}: differs from suites.json`)
  if (!check) {
    fs.mkdirSync(JOBS, { recursive: true })
    fs.writeFileSync(target, body)
  }
}

if (drift.length === 0) console.log(`make-jobs: ${want.size} job file(s) match suites.json`)
else if (check) {
  console.error(drift.join('\n'))
  console.error('make-jobs: run node harness/bench/harbor/public/make-jobs.mjs to regenerate')
  process.exit(1)
} else console.log(`${drift.join('\n')}\nmake-jobs: wrote ${drift.length} change(s)`)
