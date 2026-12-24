// Run: node --test harness/bench/harbor/public/board.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { leaderboard, sitePages, sourceSum, table, writeSite } from './board.mjs'

const HERE = path.dirname(new URL(import.meta.url).pathname)
const est = (point, low, high, tasks = 4) => ({ tasks, point, low, high })
const stat = (median) => ({ median, mean: median, total: median * 20, min: median, max: median * 2 })

const arm = (over = {}) => ({
  trials: 21, scored: 20, passes: 15, passRate: 0.75, passCI: [0.531, 0.888], tasks: 4,
  outcomes: { pass: 15, fail: 5, timeout: 0, 'agent-error': 0, provider: 1, infra: 0, timeoutAll: 1, timeoutPassed: 1 },
  input: stat(100000), output: stat(2000), cacheReadShare: 0.9, requests: stat(12), peakContext: stat(40000),
  firstRequest: stat(9000), agentSec: { median: 125 }, costPerPass: 0.25, costTotal: 3.75, skillsLoaded: {}, toolsPerTrial: {},
  awf: { trialsUsingIt: 0, trialsWithCompletedStep: 0 },
  ...over,
})
const cells = (trials) =>
  Object.fromEntries(['a', 'b', 'c', 'd'].map((t) => [t, { trials, passes: 1, outcomes: { pass: 1, provider: 1 }, inputMean: 1000, outputMean: 50, costMean: 0.01, agentSecMedian: 30 }]))

function record({ armName = 'harness-0.3.9', delta = est(0.05, -0.04, 0.14), tokens = est(1.4, 1.2, 1.6), summary = {}, ...over } = {}) {
  return {
    recordedAt: '2026-12-20T10:00:00.000Z', commit: 'abc1234', runs: ['run-1'], suite: 'tb21-hard', subset: 'main', taskSet: null,
    model: 'litellm/m', opencodeVersion: '2.4.0', baseline: 'bare', margin: 0.1,
    harness: { '0.3.9': { image: 'opencode-harness-bench:0.3.9', id: 'x', commit: 'f00d', content: 'beef' } },
    price: { in: 1, cache: 0.1, out: 2 },
    summary: { bare: arm(), [armName]: arm({ passes: 16, passRate: 0.8, ...summary }) },
    paired: { [armName]: { passDelta: delta, inputRatio: tokens, outputRatio: tokens, tokensPerPass: tokens, costPerPass: est(1.1, 0.9, 1.3) } },
    perTask: { bare: cells(5), [armName]: cells(5) },
    ...over,
  }
}
const runPage = (files) => Object.entries(files).find(([name]) => name.startsWith('run-'))[1]
const rowsOf = (files) => JSON.parse(files['rows.json'])

test('an empty history gives an empty state with the command to run', () => {
  const files = sitePages([])
  assert.deepEqual(Object.keys(files).sort(), ['awf.html', 'evolution.html', 'index.html', 'method.html', 'plugins.html'])
  assert.match(files['index.html'], /No run recorded yet/)
  assert.match(files['index.html'], /report\.mjs .* --record/)
  assert.match(files['awf.html'], /No run recorded yet/)
  assert.match(files['awf.html'], /bench\.mjs report .* --record/)
})

test('a record without prices shows dashes, never zero', () => {
  const r = record({ price: null })
  for (const s of Object.values(r.summary)) Object.assign(s, { costPerPass: null, costTotal: null })
  for (const tasks of Object.values(r.perTask)) for (const cell of Object.values(tasks)) cell.costMean = null
  r.paired['harness-0.3.9'].costPerPass = null
  const files = sitePages([r])
  for (const page of [files['index.html'], runPage(files)]) assert.doesNotMatch(page, /\$0|null|NaN|undefined/)
  assert.match(runPage(files), /Recorded without prices/)
  assert.equal(rowsOf(files)[0].cost_per_pass ?? null, null)
})

test('a record without perTask still renders', () => {
  const r = record()
  delete r.perTask
  const files = sitePages([r])
  assert.match(runPage(files), /predates per-task detail/)
  assert.match(files['index.html'], /✓ not worse/)
})

test('the same run recorded twice against the same baseline keeps the newest', () => {
  const old = record({ commit: 'old0000', harness: {} })
  const recent = record({ recordedAt: '2026-12-21T10:00:00.000Z', commit: 'new0000', harness: {} })
  const files = sitePages([recent, old])
  assert.deepEqual([...new Set(rowsOf(files).map((r) => r.commit))], ['new0000'])
  assert.doesNotMatch(leaderboard([recent, old]), /old0000/)
  // Another baseline asks another question: both records stay.
  assert.equal(rowsOf(sitePages([old, { ...recent, baseline: 'harness-0.3.9' }])).length, 4)
})

test('a later version-against-version record does not hide the comparison with bare', () => {
  const later = record({ runs: ['run-2'], recordedAt: '2026-12-22T10:00:00.000Z', baseline: 'harness-0.3.9' })
  const top = sitePages([record(), later])['index.html'].split('Every recorded arm')[0]
  assert.match(top, /against bare/)
  assert.match(top, /against harness-0\.3\.9/)
})

test('an interval end that rounds to no change keeps enough digits to match its verdict', () => {
  assert.match(sitePages([record({ tokens: est(0.72, 0.5, 0.998) })])['index.html'], /0\.72× \(0\.50–0\.9980\)/)
})

test('two subsets are never ranked together', () => {
  const files = sitePages([record(), record({ runs: ['run-2'], subset: 'main (ablation)', taskSet: { name: 'ablation', tasks: ['a'] } })])
  const html = table(rowsOf(files))
  assert.equal(html.match(/<section/g).length, 2)
  assert.equal(html.match(/<td class='n'>1<\/td>/g).length, 2, 'each subset has its own first rank')
  assert.equal(files['evolution.html'].match(/<section>/g).length, 2)
})

test('two custom task lists of the same length are two series', () => {
  const custom = (run, tasks) => record({ runs: [run], subset: 'main (custom-2)', taskSet: { name: 'custom-2', tasks } })
  assert.equal(new Set(rowsOf(sitePages([custom('r1', ['a', 'b']), custom('r2', ['c', 'd'])])).map((r) => r.group)).size, 2)
})

test('an interval that contains the null value is inconclusive, without color', () => {
  const files = sitePages([record({ tokens: est(1.1, 0.9, 1.3) })])
  const html = table(rowsOf(files)) + runPage(files)
  assert.match(html, /≈ inconclusive/)
  assert.doesNotMatch(html, /badge (better|worse)|class='(strip )?e-(better|worse)/)
  assert.match(runPage(sitePages([record()])), /▼ worse/, 'a ratio above 1 with a clear interval is a measured cost')
})

test('one task or fewer than 3 trials per task gives no verdict', () => {
  const zero = est(0.2, 0.2, 0.2)
  const one = record({ delta: { ...zero, tasks: 1 }, tokens: est(2, 2, 2, 1) })
  one.perTask = { bare: { a: cells(5).a }, 'harness-0.3.9': { a: cells(5).a } }
  const thin = record({ delta: zero, tokens: est(2, 2, 2) })
  thin.perTask.bare = { ...cells(5), b: cells(2).b }
  const thinWithoutDetail = record({ delta: zero, tokens: est(2, 2, 2), summary: { scored: 8 } })
  delete thinWithoutDetail.perTask
  for (const r of [one, thin, thinWithoutDetail]) {
    const files = sitePages([r])
    const html = files['index.html'] + runPage(files)
    assert.match(html, /insufficient data/)
    assert.doesNotMatch(html, /not worse<|badge (better|worse)/)
  }
})

test('the verdict uses the recorded margin', () => {
  const wide = record({ delta: est(-0.1, -0.15, -0.05) })
  assert.match(table(rowsOf(sitePages([wide]))), /<td><span class='badge flat'>≈ inconclusive/)
  assert.match(table(rowsOf(sitePages([{ ...wide, margin: 0.2 }]))), /✓ not worse/)
  assert.match(table(rowsOf(sitePages([{ ...wide, margin: 0.02 }]))), /▼ worse<\/span><\/td><td class='n'>/)
})

test('every value from a record is escaped', () => {
  const evil = `<img src=x onerror="alert('1')">`
  const name = `harness-${evil}-0.3.9`
  const r = record({
    armName: name, runs: [evil], suite: evil, subset: evil, model: evil, opencodeVersion: evil, commit: evil, recordedAt: evil,
    harness: { '0.3.9': { commit: evil, content: evil } }, taskSet: { name: evil, tasks: [evil] },
    summary: { skillsLoaded: { [evil]: { trials: 1, loads: 1 } }, awf: { trialsUsingIt: 2, trialsWithCompletedStep: 1 } },
  })
  r.perTask[name] = { [evil]: { ...cells(5).a, outcomes: { [evil]: 1 } } }
  const files = sitePages([r])
  for (const [file, html] of Object.entries(files)) {
    if (file.endsWith('.html')) assert.doesNotMatch(html, /<img/, file)
    assert.match(file, /^[a-z0-9.-]+$/)
  }
  assert.doesNotMatch(table(rowsOf(files), { live: true }), /<img/)
})

test('a private value stops the build, and undeclared fields never reach a page', () => {
  for (const model of ['/home/me/model', 'http://litellm.internal:4000/v1', 'sk-abcdefghijklmnopqrstuv']) {
    assert.throws(() => sitePages([record({ model })]), /would publish/)
  }
  const text = JSON.stringify(sitePages([record({ secretNote: 'do-not-publish' })]))
  assert.doesNotMatch(text, /do-not-publish/)
})

test('filters, sorting and the latest record', () => {
  const older = record({ runs: ['run-0'], recordedAt: '2026-12-01T10:00:00.000Z' })
  const rows = rowsOf(sitePages([older, record()]))
  const count = (q) => table(rows, q).match(/<tr><td/g)?.length ?? 0
  assert.equal(count({}), 4)
  assert.equal(count({ latest: true }), 2)
  assert.equal(count({ version: '0.3.9' }), 2)
  assert.equal(count({ arm: 'bare', latest: true }), 1)
  assert.equal(count({ model: 'other' }), 0)
  const html = table(rows, { sort: 'arm', desc: false, live: true, latest: true })
  assert.match(html, /aria-sort='ascending'><button type='button' data-sort='arm'/)
  assert.ok(html.indexOf('>bare<') < html.indexOf('>harness-0.3.9<'))
  assert.match(html, /<td class='n'>2<\/td><td>litellm\/m<\/td><th scope='row'>bare</, 'sorting keeps the rank by score')
})

test('a line joins one series only, and versions sort by number', () => {
  const at = (version, over = {}) =>
    record({ armName: `harness-${version}`, runs: [`r-${version}-${over.opencodeVersion ?? ''}`], harness: { [version]: { commit: 'c' } }, ...over })
  const page = sitePages([at('0.3.10'), at('0.3.9'), at('0.4.0', { opencodeVersion: '2.5.0' })])['evolution.html']
  assert.equal(page.match(/class='link s-1'/g).length, 3, 'one segment on each of the three charts of the first series')
  assert.ok(page.indexOf('>0.3.9</text>') < page.indexOf('>0.3.10</text>'))
})

const prCell = (over = {}) => ({ trials: 5, passes: 5, tokensMedian: 50000, secondsMedian: 30, routed: 0, workflowDone: 0, ...over })
const prArm = (over = {}, cell = {}) => ({
  ...prCell({ trials: 10, passes: 9 }), passCI: [0.6, 0.98], tokensMean: 60000, requestsMedian: 7, cost: null, tokenSpread: 0.2, timeSpread: 0.2,
  dropped: 0, timeouts: 0, falseDone: 0, scenarios: { 'rebase-clean': prCell(cell), 'squash-simple': prCell(cell) }, ...over,
})
const prRecord = (over = {}) => ({
  recordedAt: '2026-12-24T10:00:00.000Z', startedAt: '2026-12-23T10:00:00.000Z', runId: 'pr-9', model: 'litellm/m', opencodeVersion: '2.6.3', harness: { version: '0.3.9', commit: 'f00d' }, price: null,
  arms: { 'harness-awf': prArm({ routed: 10 }), bare: prArm(), 'harness-skill': prArm({ routed: 8 }) },
  paired: { 'harness-awf against harness-skill': { pass: est(0.1, -0.1, 0.3, 2), tokensPerPass: est(0.5, 0.4, 0.6, 2), timePerPass: est(1.5, 1.2, 1.9, 2), costPerPass: null } },
  ...over,
})
const awfPage = (...records) => sitePages([], records)['awf.html']

test('the AWF page orders the variants, and shows a missing price as a dash', () => {
  const page = awfPage(prRecord())
  const table = page.slice(page.indexOf('Result of each variant'))
  assert.ok(table.indexOf('>bare<') < table.indexOf('>harness-skill<') && table.indexOf('>harness-skill<') < table.indexOf('>harness-awf<'))
  assert.match(page, /8\/10/)
  assert.match(page, /0\.50× \(0\.40–0\.60\) <span class='badge better'/)
  assert.match(page, /1\.50× \(1\.20–1\.90\) <span class='badge worse'/)
  assert.doesNotMatch(page, /\$0|null|NaN|undefined|No run recorded/)
})

test('the AWF page calls no winner on fewer than three trials a case', () => {
  const thin = prArm({}, { trials: 1, passes: 1 })
  const page = awfPage(prRecord({ arms: { 'harness-awf': thin, 'harness-skill': thin } }))
  assert.doesNotMatch(page, /badge better|badge worse/)
  assert.match(page, /badge thin/)
})

test('the AWF page keeps the newest record of a run, and folds older runs', () => {
  const page = awfPage(prRecord({ model: 'old-model' }), prRecord({ recordedAt: '2026-12-25T10:00:00.000Z' }), prRecord({ runId: 'pr-1', recordedAt: '2026-12-01T10:00:00.000Z' }))
  assert.doesNotMatch(page, /old-model/)
  assert.match(page, /Latest run: pr-9 <span class='muted'>· 2026-12-23/)
  assert.equal(page.match(/<details>/g).length, 1)
})

test('the AWF page escapes values and refuses private ones', () => {
  const evil = `<img src=x onerror="alert('1')">`
  const arm = prArm({ scenarios: { [evil]: prCell() }, falseDone: 1 })
  const page = awfPage(prRecord({ runId: evil, model: evil, opencodeVersion: evil, startedAt: evil, harness: { version: evil, commit: evil }, arms: { [evil]: arm } }))
  assert.doesNotMatch(page, /<img/)
  assert.throws(() => awfPage(prRecord({ model: 'http://litellm.internal:4000/v1' })), /would publish/)
  assert.doesNotMatch(awfPage(prRecord({ secretNote: 'do-not-publish' })), /do-not-publish/)
})

const plugin = (row = {}) => ({
  plugin: 'opencode-x',
  date: '2026-12-24',
  tables: [{ title: 'T', rows: [{ model: 'm', case: 'c', arm: 'a', trials: 5, passes: 4, calls: 60, refused: 3, seconds: 12, cost: 0.0012, ...row }] }],
})

test('the plugins page shows the counts, and a missing number as a dash', () => {
  const page = sitePages([], [], [plugin()])['plugins.html']
  for (const text of ['4/5', '3/60', '12 s', '$0.0012']) assert.ok(page.includes(text), text)
  assert.ok(!sitePages([], [], [plugin({ cost: null })])['plugins.html'].includes('$0.0000'))
  assert.match(sitePages([])['plugins.html'], /No plugin measured yet/)
})

test('the plugins page leaves out a column that no row fills', () => {
  const page = (row) => sitePages([], [], [plugin(row)])['plugins.html']
  assert.ok(page().includes('Refused calls') && !page().includes('First request'))
  const scope = page({ calls: null, refused: null, firstRequest: 11146 })
  assert.ok(!scope.includes('Refused calls') && scope.includes('First request') && scope.includes('11k'))
})

test('the plugins page escapes values and refuses private ones', () => {
  assert.ok(sitePages([], [], [plugin({ arm: '<b>x' })])['plugins.html'].includes('&lt;b&gt;x'))
  assert.throws(() => sitePages([], [], [plugin({ arm: '/home/someone/x' })]), /would publish/)
})

test('writeSite writes the pages and what they load, with no outside resource', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'board-'))
  try {
    writeSite(path.join(out, 'bench'), [record()], [prRecord()])
    const names = fs.readdirSync(path.join(out, 'bench'))
    const html = fs.readFileSync(path.join(out, 'bench', 'index.html'), 'utf8')
    for (const [, file] of html.matchAll(/(?:src|href)='([\w.-]+\.\w+)'/g)) assert.ok(names.includes(file), file)
    assert.ok(names.includes('board.wasm') && names.includes('rows.json') && names.includes('abi.js'))
    assert.doesNotMatch(html, /<(?:script|link)[^>]*(?:src|href)='(?:https?:)?\/\//)
  } finally {
    fs.rmSync(out, { recursive: true, force: true })
  }
})

test('board.wasm was built from the current sources', () => {
  const recorded = fs.readFileSync(path.join(HERE, 'board', 'board.sum'), 'utf8').trim()
  assert.equal(recorded, sourceSum(), 'a .blood file changed: run harness/bench/harbor/public/board/build.sh')
})
