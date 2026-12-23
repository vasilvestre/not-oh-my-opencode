import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test, { after } from 'node:test'

import {
  DEFAULT_INSTRUCTIONS,
  defaultInstructions,
  loadSkills,
  registry,
  setupInstructions,
  setupPlugins,
  setupSkills,
} from './index.js'

const savedLogEnv = process.env.OPENCODE_PLUGIN_LOG
delete process.env.OPENCODE_PLUGIN_LOG
after(() => {
  if (savedLogEnv !== undefined) process.env.OPENCODE_PLUGIN_LOG = savedLogEnv
})

test('registry mounts the fourteen published plugins and excludes the deprecated one', () => {
  const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
  const deps = Object.keys(pkg.dependencies).filter((d) => d !== '@vasilvestre/opencode-plugin-kit')
  assert.equal(deps.length, 14)
  assert.equal(Object.keys(registry).length, 14)
  assert.equal(Object.hasOwn(registry, 'agents'), true)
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

test('setupInstructions registers the default instruction files once per context', async () => {
  const ctx = {}
  const hooks = []
  ctx.session = { hook: async (name, fn) => hooks.push([name, fn]) }
  const count = await setupInstructions(ctx, true, ['shell-guard'])
  assert.equal(count, DEFAULT_INSTRUCTIONS.length)
  assert.equal(hooks.length, 1)
  assert.equal(hooks[0][0], 'context')
  const event = { system: [] }
  hooks[0][1](event)
  assert.equal(event.system.length, DEFAULT_INSTRUCTIONS.length)
  for (const [index, name] of DEFAULT_INSTRUCTIONS.entries()) {
    assert.equal(
      event.system[index].text,
      readFileSync(new URL(`../instructions/${name}.md`, import.meta.url), 'utf8'),
    )
    assert.equal(event.system[index].type, 'text')
  }
})

test('tool-routing loads by default only when shell-guard does not run', async () => {
  assert.equal(defaultInstructions(['shell-guard']).includes('tool-routing'), false)
  assert.equal(defaultInstructions([]).includes('tool-routing'), true)
  const guard = (setup) => ({ 'shell-guard': { id: 'shell-guard', setup } })
  const original = console.warn
  console.warn = () => {}
  try {
    assert.deepEqual(await setupPlugins(guard(async () => {}), { options: {} }), ['shell-guard'])
    assert.deepEqual(await setupPlugins(guard(async () => {}), { options: { disabled: ['shell-guard'] } }), [])
    assert.deepEqual(await setupPlugins(guard(async () => { throw new Error('boom') }), { options: {} }), [])
  } finally {
    console.warn = original
  }
})

test('setupInstructions accepts a chosen list and skips when disabled', async () => {
  const ctx = { session: { hook: async () => {} } }
  assert.equal(await setupInstructions(ctx, ['tool-routing'], ['shell-guard']), 1)
  assert.equal(await setupInstructions(ctx, false), 0)
  assert.equal(await setupInstructions({}), 0)
})

test('loadSkills reads the bundled skill directories', () => {
  const skills = loadSkills()
  assert.equal(skills.length, 10)
  const ultrawork = skills.find((skill) => skill.id === 'ultrawork')
  assert.equal(ultrawork.name, 'ultrawork')
  assert.match(ultrawork.description, /subagents/)
  assert.match(ultrawork.content, /^# /)
  assert.equal(ultrawork.content.startsWith('---'), false)
  assert.equal(loadSkills(false).length, 0)
  assert.deepEqual(
    loadSkills(['debugging']).map((skill) => skill.id),
    ['debugging'],
  )
})

test('setupSkills adds bundled skills without replacing an existing id', async () => {
  const added = []
  let listed = [{ id: 'ultrawork' }]
  const ctx = {
    skill: {
      transform: async (edit) => {
        edit({
          list: () => listed,
          add: (skill) => added.push(skill),
        })
      },
    },
  }
  assert.equal(await setupSkills(ctx), 9)
  assert.equal(
    added.some((skill) => skill.id === 'ultrawork'),
    false,
  )
  assert.equal(await setupSkills(ctx, false), 0)
  assert.equal(await setupSkills({}), 0)
  listed = []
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
