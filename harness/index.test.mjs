import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test, { after } from 'node:test'

import { registry, setupPlugins } from './index.js'

const savedLogEnv = process.env.OPENCODE_PLUGIN_LOG
delete process.env.OPENCODE_PLUGIN_LOG
after(() => {
  if (savedLogEnv !== undefined) process.env.OPENCODE_PLUGIN_LOG = savedLogEnv
})

test('registry mounts the thirteen published plugins and excludes the deprecated one', () => {
  const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
  const deps = Object.keys(pkg.dependencies).filter((d) => d !== '@vasilvestre/opencode-plugin-kit')
  assert.equal(deps.length, 13)
  assert.equal(Object.keys(registry).length, 13)
  assert.equal(Object.hasOwn(registry, 'background-resumer'), false)
  for (const name of Object.keys(registry)) {
    assert.equal(deps.includes(`@vasilvestre/opencode-${name}`), true, name)
  }
})

test('setup calls each enabled plugin with its merged options', async () => {
  const seen = {}
  const fake = (id) => ({
    id,
    async setup(ctx) {
      seen[id] = ctx.options
    },
  })
  const ctx = {
    options: { log: true, disabled: ['b'], plugins: { a: { size: 2 } } },
  }
  await setupPlugins({ a: fake('a'), b: fake('b'), c: fake('c') }, ctx)
  assert.deepEqual(seen.a, { size: 2, log: true })
  assert.deepEqual(seen.c, { log: true })
  assert.equal(Object.hasOwn(seen, 'b'), false)
})

test('a child option overrides the harness log flag', async () => {
  let got
  const plugins = { a: { id: 'a', async setup(ctx) { got = ctx.options } } }
  await setupPlugins(plugins, { options: { log: true, plugins: { a: { log: false } } } })
  assert.deepEqual(got, { log: false })
})

test('a throwing plugin is skipped and the others still set up', async () => {
  const ran = []
  const plugins = {
    bad: { id: 'bad', async setup() { throw new Error('boom') } },
    good: { id: 'good', async setup() { ran.push('good') } },
  }
  const warnings = []
  const original = console.warn
  console.warn = (message) => warnings.push(message)
  try {
    await setupPlugins(plugins, { options: {} })
  } finally {
    console.warn = original
  }
  assert.deepEqual(ran, ['good'])
  assert.match(warnings[0], /bad failed to set up: boom/)
})

test('an empty or missing options object mounts every plugin', async () => {
  const count = []
  const plugins = {
    a: { id: 'a', async setup() { count.push('a') } },
    b: { id: 'b', async setup() { count.push('b') } },
  }
  await setupPlugins(plugins, {})
  assert.deepEqual(count, ['a', 'b'])
})
