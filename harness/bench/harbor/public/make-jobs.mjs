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
if (!Array.isArray(spec.harnessVersions) || spec.harnessVersions.length === 0) {
  throw new Error('suites.json: harnessVersions must list at least one harness version, oldest first')
}
for (const v of spec.harnessVersions) {
  if (!/^[A-Za-z0-9._-]+$/.test(v)) throw new Error(`suites.json: bad harness version ${v}`)
}
const check = process.argv.includes('--check')
const providers = spec.providers ?? null
const providerEnv = [
  ...new Set([...JSON.stringify(providers ?? {}).matchAll(/\{env:([A-Z0-9_]+)\}/g)].map((match) => match[1])),
]

// The harness lives in the bench image. Public tasks bring their own images,
// so the arms that use the harness mount it from the bench image, read-only.
// /usr/local/sbin is on root's PATH in Debian, Ubuntu and python images and is
// empty there; check-images.sh verifies both for every task image.
const mount = (image, subpath, target) => ({
  type: 'image',
  source: image,
  target,
  read_only: true,
  image: { subpath },
})
function bundleMounts(image) {
  return [
    mount(image, 'opt/opencode-harness', '/opt/opencode-harness'),
    mount(image, 'opt/awf', '/opt/awf'),
    mount(image, 'opt/opencode-dots', '/opt/opencode-dots'),
    mount(image, 'opt/harness-bin', '/usr/local/sbin'),
  ]
}

// Node, OpenCode and uv, the same in every arm (see Dockerfile.tools). Harbor
// finds the pinned OpenCode in place and downloads nothing. The task tests
// still try to install uv; when that fails, they find this one on PATH.
const TOOLS_IMAGE = `opencode-bench-tools:${spec.opencodeVersion}`
const TOOLS_MOUNTS = [
  mount(TOOLS_IMAGE, 'opt/bench-tools/nvm', '/root/.nvm'),
  mount(TOOLS_IMAGE, 'opt/bench-tools/opencode-v2', '/root/.harbor/agents/opencode-v2'),
  mount(TOOLS_IMAGE, 'opt/bench-tools/uv/uv', '/usr/local/bin/uv'),
  mount(TOOLS_IMAGE, 'opt/bench-tools/uv/uvx', '/usr/local/bin/uvx'),
]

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

// Arm kinds. Every kind but `bare` runs one harness version: it mounts that
// version's bench image and injects that version's skills, copied from the
// image by snapshot-skills.sh. The arm name carries the version, for example
// `harness-0.2.6`, so reports and the leaderboard say which harness ran.
const ARMS = {
  // Plain OpenCode: no plugin, no skill, no harness mount.
  bare: () => ({ plugins: [], mounts: null, skills: [], extra: [] }),
  // Every harness plugin and skill except AWF.
  harness: (v) => ({
    plugins: [
      {
        package: '/opt/opencode-harness',
        options: { log: '/logs/agent/harness-metrics.jsonl', disabled: ['awf'] },
      },
    ],
    mounts: bundleMounts(imageFor(v)),
    skills: [skillsFor(v)],
    extra: [],
  }),
  // The harness arm without plain-style, the largest fixed prompt cost
  // (about 2.2k tokens per request on the local overhead task). Paired with
  // `harness`, it prices plain-style in tokens and in score.
  'harness-no-plain-style': (v) => ({
    plugins: [
      {
        package: '/opt/opencode-harness',
        options: { log: '/logs/agent/harness-metrics.jsonl', disabled: ['awf', 'plain-style'] },
      },
    ],
    mounts: bundleMounts(imageFor(v)),
    skills: [skillsFor(v)],
    extra: [],
  }),
  // The harness arm without shell-guard's system prompt hint. Paired with
  // `harness`, it shows whether the hint prevents refused shell reads (the
  // shell-guard / block / read row) and what that saves.
  'harness-no-hint': (v) => ({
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
    mounts: bundleMounts(imageFor(v)),
    skills: [skillsFor(v)],
    extra: [],
  }),
  // The full harness, with the task routed through bench-task.
  'harness-awf': (v) => ({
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
    mounts: bundleMounts(imageFor(v)),
    skills: [skillsFor(v)],
    extra: [awfRoute(spec.model)],
  }),
}

function imageFor(version) {
  return `${spec.bundleRepository}:${version}`
}
function skillsFor(version) {
  return `./harness/bench/harbor/.skills/${version}`
}
function armName(kind, version) {
  return kind === 'bare' ? 'bare' : `${kind}-${version}`
}

function job(suiteName, suite, subset, kind, version, tasks) {
  return jobFor(suiteName, suite, subset, armName(kind, version), ARMS[kind](version), tasks, {})
}

function jobFor(suiteName, suite, subset, arm, parts, tasks, env) {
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
            ...(providers ? { providers } : {}),
          },
        },
        env: {
          ...(providerEnv.length
            ? Object.fromEntries(providerEnv.map((name) => [name, `\${${name}}`]))
            : { OPENCODE_API_KEY: '${OPENCODE_API_KEY}' }),
          BENCH_ARM: arm,
          ...env,
        },
      },
    ],
    datasets: [{ name: suite.dataset.name, ref: suite.dataset.ref, task_names: taskNames }],
  }
  const environment = { mounts: [...TOOLS_MOUNTS, ...(parts.mounts ?? [])] }
  if (spec.extraDockerCompose?.length) environment.extra_docker_compose = spec.extraDockerCompose
  config.environment = environment
  if (parts.extra.length) config.extra_instructions = parts.extra
  return config
}

// ------------------------------------------------------------ factorial
// Seven switches of the harness, each on or off, in a 2^(7-3) fractional
// factorial design: 16 configurations instead of 128. A, B, C and D take all
// 16 combinations; E = ABC, F = BCD and G = ACD. That is a resolution IV
// design: no switch's main effect is confounded with another switch or with a
// two-switch interaction, so each switch's effect on tokens, cost and pass
// rate comes out of the same 16 configurations.
// The switches need a harness that installs its own instructions and skills
// (0.3.0 and later), so Harbor injects no skill in these arms.
const FACTORS = [
  ['plain', 'plain-style plugin'],
  ['hygiene', 'workspace-hygiene instruction'],
  ['routing', 'tool-routing instruction'],
  ['measuring', 'measuring instruction'],
  ['hint', "shell-guard's read and edit hint"],
  ['skills', 'harness skills'],
  ['agents', 'agents plugin (subagents)'],
]

function factorialDesign() {
  const rows = []
  for (let i = 0; i < 16; i += 1) {
    // Levels as +1 / -1, A the slowest-changing switch.
    const [a, b, c, d] = [8, 4, 2, 1].map((bit) => (i & bit ? 1 : -1))
    rows.push([a, b, c, d, a * b * c, b * c * d, a * c * d])
  }
  return rows
}

function factorialParts(version, levels) {
  const on = Object.fromEntries(FACTORS.map(([name], i) => [name, levels[i] === 1]))
  const disabled = ['awf']
  if (!on.plain) disabled.push('plain-style')
  if (!on.agents) disabled.push('agents')
  const instructions = [
    on.hygiene && 'workspace-hygiene',
    on.routing && 'tool-routing',
    on.measuring && 'measuring',
  ].filter(Boolean)
  return {
    on,
    parts: {
      plugins: [
        {
          package: '/opt/opencode-harness',
          options: {
            log: '/logs/agent/harness-metrics.jsonl',
            disabled,
            instructions: instructions.length ? instructions : false,
            skills: on.skills,
            plugins: { 'shell-guard': { hint: on.hint } },
          },
        },
      ],
      mounts: bundleMounts(imageFor(version)),
      skills: [],
      extra: [],
    },
  }
}

function versionAtLeast(version, floor) {
  const a = version.split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0)
  const b = floor.split('.').map(Number)
  for (let i = 0; i < b.length; i += 1) if ((a[i] ?? 0) !== b[i]) return (a[i] ?? 0) > b[i]
  return true
}

const want = new Map()
for (const [suiteName, suite] of Object.entries(spec.suites)) {
  // The factorial runs on the ablation tasks, on the newest version.
  const factorialVersion = spec.harnessVersions.at(-1)
  if (suite.frozen?.length && suite.ablation?.length && suite.factorial !== false && versionAtLeast(factorialVersion, '0.3.0')) {
    factorialDesign().forEach((levels, i) => {
      const { on, parts } = factorialParts(factorialVersion, levels)
      const arm = `factorial-${factorialVersion}-c${String(i + 1).padStart(2, '0')}`
      const file = `${suiteName}-factorial-${arm}.json`
      const env = { BENCH_FACTORS: JSON.stringify(on) }
      want.set(file, `${JSON.stringify(jobFor(suiteName, suite, 'factorial', arm, parts, suite.ablation, env), null, 2)}\n`)
    })
  }
  const versions = spec.harnessVersions
  const latest = versions.at(-1)
  const subsets = [
    // Every kind on the newest version, to check the setup.
    ['smoke', suite.smoke, Object.keys(ARMS).map((kind) => [kind, latest])],
    // Calibration measures headroom on plain OpenCode only.
    ['calibrate', suite.pool, [['bare', null]]],
    // The verdict: plain OpenCode, then the harness and the harness with AWF
    // for every version listed, so versions compare inside one run.
    ['main', suite.frozen, [['bare', null], ...versions.flatMap((v) => [['harness', v], ['harness-awf', v]])]],
    // One component removed at a time on the newest version, on short frozen
    // tasks where a fixed prompt difference shows with few trials.
    [
      'ablation',
      suite.frozen?.length ? suite.ablation : [],
      ['harness', 'harness-no-hint', 'harness-no-plain-style'].map((kind) => [kind, latest]),
    ],
  ]
  for (const [subset, tasks, arms] of subsets) {
    if (!tasks?.length) continue
    for (const task of tasks) {
      if (!suite.pool.includes(task)) throw new Error(`${suiteName}.${subset}: ${task} is not in the pool`)
      if (subset === 'ablation' && !suite.frozen.includes(task)) throw new Error(`${suiteName}.ablation: ${task} is not frozen`)
    }
    for (const [kind, version] of arms) {
      const file = `${suiteName}-${subset}-${armName(kind, version)}.json`
      want.set(file, `${JSON.stringify(job(suiteName, suite, subset, kind, version, tasks), null, 2)}\n`)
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
