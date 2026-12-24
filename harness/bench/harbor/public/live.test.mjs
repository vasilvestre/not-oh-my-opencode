// Run: node --test harness/bench/harbor/public/live.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { events, listRuns, render, serve } from './live.mjs'

const write = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value))
}
const line = (part, type = part.type) => JSON.stringify({ type, timestamp: 1798000000000, part })
const LOG = [
  '"cut line"}',
  line({ id: 'a', type: 'text', text: 'Reading <script>alert(1)</script>' }),
  line({ id: 'b', type: 'tool', tool: 'shell', state: { status: 'completed', input: { command: 'ls <dir>' }, output: 'a & b' } }, 'tool_use'),
  line({ id: 'c', type: 'step-finish', tokens: { input: 100, cache: { read: 1400, write: 0 } } }, 'step_finish'),
].join('\n')

// Two tasks and one sample per arm: bare passed one, the harness is on its first.
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'live-test-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const run = path.join(root, 'demo')
  write(path.join(run, 'run.json'), {
    suite: 'tb21-hard', subset: 'main', arms: ['bare', 'harness-0.3.9'], model: 'm<1>', opencodeVersion: '2.6.3',
    taskSet: { name: 'ablation', tasks: ['task-a', 'task-b'] }, plan: [{ sample: 1, arm: 'bare' }, { sample: 1, arm: 'harness-0.3.9' }], startedAt: '2026-12-23T10:00:00.000Z',
  })
  write(path.join(run, 'bare-s1', 'result.json'), { n_total_trials: 2, stats: { n_completed_trials: 1, n_running_trials: 0 } })
  write(path.join(run, 'bare-s1', 'task-a__X', 'result.json'), { task_name: 'x/task-a', finished_at: '2026-12-23T10:05:00Z', verifier_result: { rewards: { reward: 1 } } })
  write(path.join(run, 'bare-s1', 'task-a__X', 'agent', 'opencode-v2.txt'), LOG)
  write(path.join(run, 'harness-0.3.9-s1', 'result.json'), { n_total_trials: 2, stats: { n_completed_trials: 0, n_running_trials: 1 } })
  write(path.join(run, 'harness-0.3.9-s1', 'task-a__Y', 'config.json'), {})
  write(path.join(run, 'harness-0.3.9-s1', 'task-a__Y', 'agent', 'opencode-v2.txt'), LOG)
  return root
}
const ALIVE = ['pearl run bench.json --tasks short --name demo']

test('a run counts its trials, and only a live process makes it running', async (t) => {
  const root = fixture(t)
  const [run] = await listRuns(root, ALIVE)
  assert.deepEqual([run.state, run.done, run.total, run.active], ['running', 1, 4, 1])
  assert.equal((await listRuns(root, ['pearl run bench.json --name demo-2']))[0].state, 'stopped')
  assert.equal((await listRuns(root, ['tmux new-session -d pearl run bench.json --name demo; echo']))[0].state, 'stopped')
  assert.equal((await listRuns(root, ['/uv/bin/python /bin/harbor run -c a.json -o jobs/public/demo --job-name bare-s1']))[0].state, 'running')
  assert.equal((await listRuns(root, []))[0].active, 0)
})

test('a pearl run counts its trials from their folders', async (t) => {
  const root = fixture(t)
  const run = path.join(root, 'demo')
  for (const job of ['bare-s1', 'harness-0.3.9-s1']) fs.rmSync(path.join(run, job, 'result.json'))
  fs.mkdirSync(path.join(run, 'bare-s1', '.retries', 'task-a__X-1'), { recursive: true })
  fs.mkdirSync(path.join(run, '.setup', 'bare', 'probe-1'), { recursive: true })
  const [live] = await listRuns(root, ALIVE)
  assert.deepEqual([live.state, live.done, live.total, live.active], ['running', 1, 4, 1])
})

test('the run page shows each trial, its state and its last step', async (t) => {
  const page = await render('/run/demo', { root: fixture(t), lines: ALIVE })
  assert.match(page, /href='\/run\/demo\/bare-s1\/task-a__X'>s1 <span class='badge better'>✓ pass/)
  assert.match(page, /● running/)
  assert.match(page, /shell: ls &lt;dir&gt;/)
  assert.match(page, /1\.5k/)
  assert.match(page, /<th scope='row'>task-b<\/th>(<td><div class='trials'><div><span class='trial muted'>s1 <span class='badge thin'>○ to run<\/span><\/span><\/div><\/div><\/td>){2}/)
  assert.doesNotMatch(page, /m<1>/)
})

test('the run page counts samples and jobs, and names what is left', async (t) => {
  const root = prFixture(t)
  const file = path.join(root, 'pr-demo', 'run.json')
  write(file, { ...JSON.parse(fs.readFileSync(file, 'utf8')), samples: 3 })
  write(path.join(root, 'pr-demo', 'harness-awf-s2', 'squash-sim__Y', 'config.json'), {})
  const live = await render('/run/pr-demo', { root, lines: ['node bench.mjs run --run-id pr-demo'] })
  assert.match(live, /<b>Jobs done: 2 \/ 6<\/b> · arms: 2 · samples per arm: 3 · trials per job: 1/)
  assert.match(live, /<td><span class='badge '>✓ done<\/span> <small>1\/1<\/small><\/td><td><span class='badge on'>● running<\/span> <small>0\/1<\/small><\/td><td><span class='badge thin'>○ to run<\/span><\/td>/)
  assert.doesNotMatch(live, /<th scope='row'>squash-sim</, 'a cut task name joins its task')
  const stopped = await render('/run/pr-demo', { root, lines: [] })
  assert.match(stopped, /not run/)
  assert.doesNotMatch(stopped, /to run/)
})

test('the run page sums time and tokens per task, and prices them only when told', async (t) => {
  const root = fixture(t)
  const result = path.join(root, 'demo', 'bare-s1', 'task-a__X', 'result.json')
  const saved = JSON.parse(fs.readFileSync(result, 'utf8'))
  write(result, { ...saved, agent_result: { n_input_tokens: 2000, n_output_tokens: 300 }, agent_execution: { started_at: '2026-12-23T10:00:00Z', finished_at: '2026-12-23T10:02:05Z' } })
  const page = await render('/run/demo', { root, lines: ALIVE })
  assert.match(page, /<th scope='row'>task-a<\/th><td class='n'>1 \/ 1<\/td><td class='n'>0<\/td><td class='n'>– \/ –<\/td><td class='n'>2 min 5 s<\/td><td class='n'>2\.0k<\/td><td class='n'>300<\/td><td class='n'>–<\/td>/)
  assert.match(page, /No price given for this model/)
  assert.doesNotMatch(await render('/run/demo', { root, lines: ALIVE, prices: { 'm<1>': { in: 1, cache: 0, out: 1 } } }), /No price given/)
})

test('the analysis waits for the end of the run and says when it stopped early', async (t) => {
  const root = fixture(t)
  assert.equal(await render('/run/demo/analysis', { root, lines: ALIVE }), null)
  assert.match(await render('/run/demo', { root, lines: ALIVE }), /The analysis opens when the run ends/)
  const page = await render('/run/demo/analysis', { root, lines: [] })
  assert.match(page, /1 of 4 trials ended/)
  assert.match(page, /Score and cost per arm/)
})

// The pull request bench writes another manifest, in a folder of its own.
function prFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'live-test-pr-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const run = path.join(root, 'pr-demo')
  write(path.join(run, 'run.json'), { runId: 'pr-demo', arms: ['harness-skill', 'harness-awf'], scenarios: ['squash-simple'], samples: 1, model: 'm', startedAt: '2026-12-23T10:00:00.000Z' })
  for (const arm of ['harness-skill', 'harness-awf']) {
    write(path.join(run, `${arm}-s1`, 'result.json'), { n_total_trials: 1, finished_at: '2026-12-23T10:05:00Z', stats: { n_completed_trials: 1, n_running_trials: 0 } })
    write(path.join(run, `${arm}-s1`, 'squash-simple__X', 'result.json'), { task_name: 'x/squash-simple', finished_at: '2026-12-23T10:05:00Z', verifier_result: { rewards: { reward: 1 } } })
  }
  return root
}

test('a pull request run is listed beside the public ones, with its own analysis', async (t) => {
  const root = [fixture(t), prFixture(t)]
  const live = ['node harness/bench/harbor/pr-bench/bench.mjs run --arms harness-awf --run-id pr-demo']
  assert.deepEqual((await listRuns(root, live)).map((r) => [r.name, r.state, r.done, r.total]), [['pr-demo', 'running', 2, 2], ['demo', 'stopped', 1, 4]])
  const [run] = (await listRuns(root, [])).filter((r) => r.name === 'pr-demo')
  assert.deepEqual([run.state, run.sec], ['finished', 300])
  assert.match(await render('/run/pr-demo', { root, lines: live }), /<th scope='row'>squash-simple<\/th>/)
  const page = await render('/run/pr-demo/analysis', { root, lines: [] })
  assert.match(page, /Result of each variant/)
  assert.match(page, /harness-awf against harness-skill/)
})

test('a trial page escapes what the agent printed, newest step first', async (t) => {
  const page = await render('/run/demo/harness-0.3.9-s1/task-a__Y', { root: fixture(t), lines: ALIVE })
  assert.doesNotMatch(page, /<script>alert|<dir>/)
  assert.ok(page.indexOf('ls &lt;dir&gt;') < page.indexOf('alert(1)'))
  assert.match(page, /a &amp; b/)
})

test('a path names only what is on disk', async (t) => {
  const root = fixture(t)
  for (const p of ['/run/none', '/run/..', '/run/demo/bare-s1', '/run/demo/../demo/x', '/run/demo/bare-s1/..', '/etc/passwd']) {
    assert.equal(await render(p, { root, lines: [] }), null, p)
  }
  assert.match(await render('/', { root: path.join(root, 'absent'), lines: [] }), /No run on this machine/)
})

test('events skips lines the tail cut and reads the context size', () => {
  const { list, context } = events(LOG)
  assert.deepEqual(list.map((e) => e.kind), ['text', 'tool'])
  assert.equal(context, 1500)
})

test('the server answers only local reads', async (t) => {
  const server = await serve(0, { root: fixture(t), lines: [] })
  t.after(() => server.close())
  const { port } = server.address()
  const ask = (options) =>
    new Promise((resolve, reject) => http.request({ host: '127.0.0.1', port, path: '/', agent: false, ...options }, (r) => resolve(r.resume())).on('error', reject).end())
  assert.equal(server.address().address, '127.0.0.1')
  const ok = await ask({})
  assert.equal(ok.statusCode, 200)
  assert.match(ok.headers['content-security-policy'], /default-src 'none'/)
  assert.equal((await ask({ headers: { host: 'evil.example' } })).statusCode, 403)
  assert.equal((await ask({ method: 'POST' })).statusCode, 405)
  assert.equal((await ask({ path: '/run/%2e%2e%2f%2e%2e' })).statusCode, 404)
})
