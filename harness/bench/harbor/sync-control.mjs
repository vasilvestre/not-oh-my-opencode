// Keeps each `*-noawf` control suite an exact copy of its AWF suite.
// The two arms may differ only in the `docker_image` line of task.toml.
// Any other difference is a confound in the A/B comparison.
//
// Run: node harness/bench/harbor/sync-control.mjs          (rewrite the copies)
//      node harness/bench/harbor/sync-control.mjs --check  (fail on any drift)

import fs from 'node:fs'
import path from 'node:path'

const SUITE = path.join(path.dirname(new URL(import.meta.url).pathname), 'suite')
const PAIRS = [
  ['tasks', 'tasks-noawf'],
  ['tasks-hard', 'tasks-hard-noawf'],
  ['tasks-long', 'tasks-long-noawf'],
]
const AWF_IMAGE = 'docker_image = "opencode-harness-bench:local"'
const CONTROL_IMAGE = 'docker_image = "opencode-harness:local"'

const check = process.argv.includes('--check')

function walk(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]))
}

function expected(rel, text) {
  if (path.basename(rel) !== 'task.toml') return text
  const toml = text.toString('utf8')
  if (!toml.includes(AWF_IMAGE)) throw new Error(`${rel}: no "${AWF_IMAGE}" line`)
  return Buffer.from(toml.replace(AWF_IMAGE, CONTROL_IMAGE))
}

const drift = []
for (const [awf, control] of PAIRS) {
  const from = path.join(SUITE, awf)
  const to = path.join(SUITE, control)
  const want = new Map(
    walk(from).map((file) => {
      const rel = path.relative(from, file)
      return [rel, expected(path.join(awf, rel), fs.readFileSync(file))]
    }),
  )
  const have = fs.existsSync(to) ? walk(to).map((file) => path.relative(to, file)) : []

  for (const rel of have) {
    if (want.has(rel)) continue
    drift.push(`${control}/${rel}: not in ${awf}`)
    if (!check) fs.rmSync(path.join(to, rel))
  }
  for (const [rel, body] of want) {
    const target = path.join(to, rel)
    const current = fs.existsSync(target) ? fs.readFileSync(target) : null
    if (current !== null && Buffer.compare(current, body) === 0) continue
    drift.push(`${control}/${rel}: differs from ${awf}`)
    if (!check) {
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, body)
      fs.chmodSync(target, fs.statSync(path.join(from, rel)).mode)
    }
  }
}

if (drift.length === 0) {
  console.log('sync-control: control suites match their AWF suites')
} else if (check) {
  console.error(drift.join('\n'))
  console.error('sync-control: run node harness/bench/harbor/sync-control.mjs to fix')
  process.exit(1)
} else {
  console.log(drift.join('\n'))
  console.log(`sync-control: rewrote ${drift.length} file(s)`)
}
