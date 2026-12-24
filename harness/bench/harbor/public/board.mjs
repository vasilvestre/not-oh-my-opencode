// Reads results/history.jsonl, and pr-bench's own, and renders them: the
// Markdown leaderboard and the benchmark pages. The rendering is Blood code (board/*.blood) compiled to
// board/board.wasm, so the CLI, the site build and the browser share it.

import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { bind } from './board/abi.js'
import { nonInferiority } from './lib.mjs'

const HERE = path.dirname(new URL(import.meta.url).pathname)
const BOARD = path.join(HERE, 'board')
export const HISTORY = path.join(HERE, 'results', 'history.jsonl')
export const PR_HISTORY = path.join(HERE, '..', 'pr-bench', 'results', 'history.jsonl')

export const PLUGINS = path.join(HERE, 'results', 'plugins.json')

export function readHistory(file = HISTORY) {
  if (!fs.existsSync(file)) return []
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line))
}

// The verdict comes from lib.mjs with the margin the record was made with; the
// module only displays it. Without a recorded margin there is no verdict.
const judge = (records) =>
  records.map((r) => ({
    ...r,
    paired: Object.fromEntries(
      Object.entries(r.paired ?? {}).map(([arm, p]) => [
        arm,
        p && { ...p, verdict: Number.isFinite(r.margin) ? nonInferiority(p.passDelta, r.margin) : 'no data' },
      ]),
    ),
  }))

let call
const board = (request) => {
  call ??= bind(new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(path.join(BOARD, 'board.wasm'))), {}))
  return call(request)
}

export const leaderboard = (records, { suite = null, subset = null, latest = false } = {}) =>
  board({ op: 'cli', records: judge(records), suite, subset, query: { latest } }).text

export const table = (rows, query = {}) => board({ op: 'table', rows, query }).text

// A page of live.mjs. Local only, so it skips the check below.
export const livePage = ({ records = [], ...live }) => board({ op: 'live', live: { ...live, records: judge(records) } }).text

// The pages are public. The module reads a fixed list of fields; this catches
// a path, a proxy URL or a key that ended up inside one of them.
const PRIVATE = [
  /(?:\/home\/|\/Users\/|\/root\/|[A-Z]:\\)[^\s<"&]*/,
  /https?:\/\/(?!github\.com\/vasilvestre\/)[^\s<"&]*/,
  /\b(?:sk-[\w-]{16,}|ghp_\w{20,}|Bearer [\w.-]{16,})/,
]

// A run recorded twice keeps its newest record; the newest run comes first.
const newestRuns = (records) =>
  [...new Map([...records].sort((a, b) => (a.recordedAt < b.recordedAt ? -1 : 1)).map((r) => [r.runId, r])).values()].reverse()

export function sitePages(records, pr = [], plugins = []) {
  const { files } = board({ op: 'site', records: judge(records), pr: newestRuns(pr), plugins })
  for (const [name, text] of Object.entries(files)) {
    for (const re of PRIVATE) {
      const hit = text.match(re)
      if (hit) throw new Error(`board: ${name} would publish ${JSON.stringify(hit[0].slice(0, 12))}…; fix that record under results/`)
    }
  }
  return files
}

export function writeSite(out, records = readHistory(), pr = readHistory(PR_HISTORY), plugins = JSON.parse(fs.readFileSync(PLUGINS, 'utf8'))) {
  const files = sitePages(records, pr, plugins)
  fs.rmSync(out, { recursive: true, force: true })
  fs.mkdirSync(out, { recursive: true })
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(out, name), text)
  for (const name of ['style.css', 'client.js', 'abi.js', 'board.wasm']) fs.copyFileSync(path.join(BOARD, name), path.join(out, name))
  return Object.keys(files).length
}

export function sourceSum() {
  const hash = createHash('sha256')
  // `.blood` itself is the compiler's cache directory.
  for (const name of fs.readdirSync(BOARD).filter((f) => /.\.blood$/.test(f) && !f.endsWith('_tests.blood')).sort()) {
    hash.update(`${name}\0${fs.readFileSync(path.join(BOARD, name), 'utf8')}\0`)
  }
  return hash.digest('hex')
}
