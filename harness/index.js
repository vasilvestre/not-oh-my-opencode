// One OpenCode v2 plugin that loads the fifteen vasilvestre plugins and the
// bundle's own instructions and skills.
//
// Each child stays a separate npm package with its own release. The harness
// only mounts them with options, so a user config lists one package instead of
// fifteen. It owns the files that have no package of their own: the session
// instructions and the skills.
//
// Options (in opencode.jsonc):
//   { "package": "@vasilvestre/opencode-harness",
//     "options": {
//       "log": true,
//       "disabled": ["lsp-suggest"],
//       "plugins": { "mcp-lazy": { "defer": "all" } },
//       "instructions": ["workspace-hygiene", "measuring"],
//       "skills": false,
//       "skillReloads": true
//     } }
//
// background-resumer is not mounted: OpenCode v2.4+ delivers background results
// natively, and the package is deprecated.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import agentPresets from '@vasilvestre/opencode-agent-presets'
import agents from '@vasilvestre/opencode-agents'
import awf from '@vasilvestre/opencode-awf'
import commentChecker from '@vasilvestre/opencode-comment-checker'
import dreamMemory from '@vasilvestre/opencode-dream-memory'
import hashlineEdit from '@vasilvestre/opencode-hashline-edit'
import lsp from '@vasilvestre/opencode-lsp'
import lspSuggest from '@vasilvestre/opencode-lsp-suggest'
import mcpLazy from '@vasilvestre/opencode-mcp-lazy'
import plainStyle from '@vasilvestre/opencode-plain-style'
import { makeLogger } from '@vasilvestre/opencode-plugin-kit'
import providerTuning from '@vasilvestre/opencode-provider-tuning'
import shellGuard from '@vasilvestre/opencode-shell-guard'
import skillScope from '@vasilvestre/opencode-skill-scope'
import todoEnforcer from '@vasilvestre/opencode-todo-enforcer'
import toolGuard from '@vasilvestre/opencode-tool-guard'

// Keys are the names used in `disabled` and `plugins` options.
export const registry = {
  'agent-presets': agentPresets,
  agents,
  awf,
  'comment-checker': commentChecker,
  'dream-memory': dreamMemory,
  'hashline-edit': hashlineEdit,
  lsp,
  'lsp-suggest': lspSuggest,
  'mcp-lazy': mcpLazy,
  'plain-style': plainStyle,
  'provider-tuning': providerTuning,
  'shell-guard': shellGuard,
  'skill-scope': skillScope,
  'todo-enforcer': todoEnforcer,
  'tool-guard': toolGuard,
}

function childContext(ctx, options) {
  // Plugins read ctx.options; the rest of ctx stays inherited, including
  // getters and methods bound to the OpenCode objects.
  return Object.create(ctx, {
    options: { value: options, enumerable: true, configurable: true },
  })
}

export async function setupPlugins(plugins, ctx) {
  const options = ctx.options ?? {}
  const disabled = new Set(Array.isArray(options.disabled) ? options.disabled : [])
  const perPlugin =
    options.plugins && typeof options.plugins === 'object' ? options.plugins : {}
  const log = makeLogger('opencode-harness', options)

  for (const name of disabled) {
    if (!(name in plugins)) console.warn(`opencode-harness: unknown plugin in disabled: ${name}`)
  }
  for (const name of Object.keys(perPlugin)) {
    if (!(name in plugins)) console.warn(`opencode-harness: unknown plugin in plugins: ${name}`)
  }

  const enabled = []
  for (const [name, plugin] of Object.entries(plugins)) {
    if (disabled.has(name)) continue
    const childOptions = { ...perPlugin[name] }
    if (options.log !== undefined && childOptions.log === undefined) childOptions.log = options.log
    try {
      await plugin.setup(childContext(ctx, childOptions))
      enabled.push(name)
    } catch (error) {
      // One broken plugin must not stop the eleven others.
      log('setup_failed', { plugin: name })
      console.warn(`opencode-harness: ${name} failed to set up: ${error?.message ?? error}`)
    }
  }
  log('setup', { enabled: enabled.length, disabled: [...disabled] })
  return enabled
}

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const INSTRUCTIONS_DIR = path.join(HERE, 'instructions')
export const SKILLS_DIR = path.join(HERE, 'skills')

export const DEFAULT_INSTRUCTIONS = ['workspace-hygiene', 'measuring']
// shell-guard enforces the shell rules in code, so their text is worth its
// tokens only when that plugin does not run.
export const WITHOUT_SHELL_GUARD = ['tool-routing']

export function defaultInstructions(enabledPlugins = []) {
  return enabledPlugins.includes('shell-guard')
    ? DEFAULT_INSTRUCTIONS
    : [...DEFAULT_INSTRUCTIONS, ...WITHOUT_SHELL_GUARD]
}

function instructionTexts(selection, enabledPlugins) {
  if (selection === false) return []
  const names = Array.isArray(selection) ? selection : defaultInstructions(enabledPlugins)
  const texts = []
  for (const name of names) {
    const id = String(name).replace(/\.md$/, '')
    try {
      texts.push(fs.readFileSync(path.join(INSTRUCTIONS_DIR, `${id}.md`), 'utf8'))
    } catch (error) {
      console.warn(`opencode-harness: instruction ${id} skipped: ${error?.message ?? error}`)
    }
  }
  return texts
}

function parseSkill(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
  const data = {}
  for (const line of (match?.[1] ?? '').split(/\r?\n/)) {
    const m = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line)
    if (!m) continue
    const value = m[2].trim()
    if (value.startsWith('"') && value.endsWith('"')) {
      try {
        data[m[1]] = JSON.parse(value)
        continue
      } catch {
        // fall through to the plain strip
      }
    }
    data[m[1]] = value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value
  }
  return { data, body: (match ? text.slice(match[0].length) : text).trimStart() }
}

export function loadSkills(selection = true) {
  if (selection === false) return []
  const wanted = Array.isArray(selection) ? new Set(selection) : null
  const out = []
  const entries = fs.readdirSync(SKILLS_DIR, { withFileTypes: true }).filter((e) => e.isDirectory())
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (wanted && !wanted.has(entry.name)) continue
    const file = path.join(SKILLS_DIR, entry.name, 'SKILL.md')
    let text
    try {
      text = fs.readFileSync(file, 'utf8')
    } catch {
      continue
    }
    const { data, body } = parseSkill(text)
    out.push({
      id: entry.name,
      name: data.name || entry.name,
      description: data.description,
      path: file,
      content: body,
    })
  }
  return out
}

export async function setupInstructions(ctx, selection = true, enabledPlugins = []) {
  const texts = instructionTexts(selection, enabledPlugins)
  if (texts.length === 0 || typeof ctx?.session?.hook !== 'function') return 0
  await ctx.session.hook('context', (event) => {
    if (!Array.isArray(event?.system)) return
    for (const text of texts) event.system.push({ type: 'text', text })
  })
  return texts.length
}

export async function setupSkills(ctx, selection = true) {
  const skills = loadSkills(selection)
  if (skills.length === 0 || typeof ctx?.skill?.transform !== 'function') return 0
  let added = 0
  await ctx.skill.transform((editor) => {
    const existing = new Set(editor.list().map((skill) => skill.id))
    for (const skill of skills) {
      if (existing.has(skill.id)) continue
      editor.add(skill)
      added += 1
    }
  })
  return added
}

// Text of a tool result: a string, a list of text parts, or the
// { type, value } wrapper used in request messages.
function resultText(content) {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content.map((part) => (part?.type === 'text' && typeof part.text === 'string' ? part.text : '')).join('')
  }
  return content && typeof content === 'object' && 'value' in content ? resultText(content.value) : ''
}

const SKILL_BLOCK = /^<skill_content name="([^"]*)">/
const MAX_SESSIONS = 200

export const skillReloadNote = (name) =>
  `Skill "${name}" is already loaded: its full instructions are earlier in this conversation. ` +
  'Do not load it again. Continue the task with the next concrete step, or finish if the task is done.'

// Some models load the same skill again and again, and OpenCode answers each
// call with the whole body: one benchmark trial loaded git-master 57 times and
// reached a 204k context. Answer a repeat with one line.
//
// "Already loaded" is read from the messages of the latest request, not from a
// counter. After a compaction or a revert the body is no longer there, so the
// next load returns it in full.
export async function setupSkillReloads(ctx, allowed = false, log = () => {}) {
  if (allowed === true) return false
  if (typeof ctx?.session?.hook !== 'function' || typeof ctx?.tool?.hook !== 'function') return false
  const visible = new Map()

  await ctx.session.hook('context', (event) => {
    if (!event?.sessionID || !Array.isArray(event.messages)) return
    const bodies = new Set()
    for (const message of event.messages) {
      if (!Array.isArray(message?.content)) continue
      for (const part of message.content) {
        const text = part?.type === 'tool-result' ? resultText(part.result) : part?.type === 'text' ? part.text : ''
        if (typeof text === 'string' && SKILL_BLOCK.test(text)) bodies.add(text)
      }
    }
    visible.delete(event.sessionID)
    visible.set(event.sessionID, bodies)
    if (visible.size > MAX_SESSIONS) visible.delete(visible.keys().next().value)
  })

  await ctx.tool.hook('execute.after', (event) => {
    if (event?.tool !== 'skill' || event.status !== 'completed') return
    // Without a request seen for this session, nothing proves the body is there.
    const bodies = visible.get(event.sessionID)
    const text = resultText(event.result?.content)
    const name = SKILL_BLOCK.exec(text)?.[1]
    if (!bodies || name === undefined) return
    if (!bodies.has(text)) {
      // Two loads of one skill in the same step: the second is a repeat too.
      bodies.add(text)
      return
    }
    const note = skillReloadNote(name)
    const output = event.result.output
    event.result = {
      ...event.result,
      content: note,
      ...(output && typeof output === 'object' ? { output: { ...output, content: note } } : {}),
    }
    log('skill', { action: 'block', kind: 'repeat' })
  })
  return true
}

export default {
  id: 'vasilvestre.opencode-harness',
  async setup(ctx) {
    const enabled = await setupPlugins(registry, ctx)
    const options = ctx.options ?? {}
    await setupInstructions(ctx, options.instructions, enabled)
    await setupSkills(ctx, options.skills)
    await setupSkillReloads(ctx, options.skillReloads, makeLogger('opencode-harness', options))
  },
}
