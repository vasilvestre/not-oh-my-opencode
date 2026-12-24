// Builds one image per task with the agent already installed (Dockerfile.ready).
// Without it every trial spends three minutes and 750 MB on the same install,
// and gets whatever package versions the mirrors serve that day. run.mjs calls
// this for the tasks of a run; an image that exists is kept.
//
// Usage: node harness/bench/harbor/public/ready-images.mjs <suite> [task...]
//
// To take newer packages, remove the images first. A result measured before
// and one measured after are then no longer on the same ground.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

const HERE = path.dirname(new URL(import.meta.url).pathname)
const exec = promisify(execFile)
const LABEL = 'org.vasilvestre.bench.opencode'

async function inspect(image) {
  try {
    const { stdout } = await exec('docker', ['image', 'inspect', image], { maxBuffer: 1 << 24 })
    return JSON.parse(stdout)[0]
  } catch {
    return null
  }
}

// Returns the ID of each task's image, so a run can record what it ran on.
export async function readyImages(spec, suiteName, tasks, log = console.log) {
  const { images } = spec.suites[suiteName]
  const version = spec.opencodeVersion
  const ids = {}
  const queue = [...tasks]
  const worker = async () => {
    for (let task = queue.shift(); task; task = queue.shift()) {
      const base = images[task]
      if (!base) throw new Error(`no image for ${task} in suites.json`)
      const tag = `opencode-bench-ready/${base}`
      let found = await inspect(tag)
      if (found?.Config?.Labels?.[LABEL] !== version) {
        log(`${task}: installing OpenCode ${version} into its image, once`)
        await exec(
          'docker',
          ['build', '--quiet', '-f', path.join(HERE, 'Dockerfile.ready'), '--build-arg', `BASE=${base}`, '--build-arg', `OPENCODE_VERSION=${version}`, '--tag', tag, path.join(HERE, 'board')],
          { maxBuffer: 1 << 26 },
        )
        found = await inspect(tag)
      }
      ids[task] = found.Id.replace(/^sha256:/, '').slice(0, 12)
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  return Object.fromEntries(Object.entries(ids).sort(([a], [b]) => (a < b ? -1 : 1)))
}

if (process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  const spec = JSON.parse(fs.readFileSync(path.join(HERE, 'suites.json'), 'utf8'))
  const [suiteName, ...tasks] = process.argv.slice(2)
  if (!spec.suites[suiteName]) {
    console.error('usage: ready-images.mjs <suite> [task...]')
    process.exit(2)
  }
  try {
    console.log(await readyImages(spec, suiteName, tasks.length ? tasks : Object.keys(spec.suites[suiteName].images)))
  } catch (error) {
    console.error(`ready-images.mjs: ${error.message}`)
    process.exit(1)
  }
}
