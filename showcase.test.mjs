import assert from 'node:assert/strict'
import test from 'node:test'

import { buildMeta, syncPluginsReadme, syncReadme } from './showcase.mjs'

const plugins = [
  { name: '@vasilvestre/opencode-alpha', version: '1.2.3', description: 'Alpha plugin. Extra sentence.' },
  { name: '@vasilvestre/opencode-beta', version: '0.1.0', description: 'Beta plugin does things.' },
]

const readmeFixture = `# t

[![skills.sh](https://img.shields.io/badge/skills.sh-6_skills-blue)](https://skills.sh/x)

### Plugins

| Package | What it does | State |
| --- | --- | --- |
| [\`@vasilvestre/opencode-alpha\`](https://github.com/vasilvestre/opencode-alpha) | Custom alpha text | deprecated |
| [\`@vasilvestre/opencode-gone\`](https://github.com/vasilvestre/opencode-gone) | Gone | published |

### Shapes

\`\`\`
agents/        1 agents (x, ...)
commands/      2 slash commands
instructions/  3 instruction files (a)
skills/        4 skills, each a directory with a SKILL.md
\`\`\`
`

const counts = { agents: 2, commands: 5, instructions: 7, skills: 9, plugins: 2 }

test('syncReadme rewrites counts, badge, and the plugin table', () => {
  const out = syncReadme(readmeFixture, { ...counts, plugins })
  assert.match(out, /skills\.sh-9_skills-blue/)
  assert.match(out, /^agents\/        2 agents \(x, \.\.\.\)$/m)
  assert.match(out, /^commands\/      5 slash commands$/m)
  assert.match(out, /^instructions\/  7 instruction files \(a\)$/m)
  assert.match(out, /^skills\/        9 skills, each a directory with a SKILL\.md$/m)
  assert.match(out, /Custom alpha text \| deprecated \|/)
  assert.doesNotMatch(out, /opencode-gone/)
})

test('syncReadme appends new rows with the first sentence and published state', () => {
  const out = syncReadme(readmeFixture, { ...counts, plugins })
  assert.match(
    out,
    /\| \[`@vasilvestre\/opencode-beta`\]\(https:\/\/github\.com\/vasilvestre\/opencode-beta\) \| Beta plugin does things \| published \|/,
  )
})

test('syncReadme is idempotent', () => {
  const once = syncReadme(readmeFixture, { ...counts, plugins })
  const twice = syncReadme(once, { ...counts, plugins })
  assert.equal(twice, once)
})

const pluginsFixture = `# plugins

Thirteen Git submodules, one per plugin.

## The submodules

| Folder | Package | Version | What it does |
| --- | --- | --- | --- |
| \`opencode-alpha\` | \`@vasilvestre/opencode-alpha\` | 1.0.0 | Custom alpha |
| \`opencode-gone\` | \`@vasilvestre/opencode-gone\` | 0.1.0 | Gone |

## Other

| Package | State |
| --- | --- |
| \`opencode-gone\` | kept |
`

test('syncPluginsReadme updates count word, versions, and rows', () => {
  const out = syncPluginsReadme(pluginsFixture, plugins, 'Two')
  assert.match(out, /^Two Git submodules, one per plugin\.$/m)
  assert.match(out, /\| `opencode-alpha` \| `@vasilvestre\/opencode-alpha` \| 1\.2\.3 \| Custom alpha \|/)
  assert.match(out, /\| `opencode-beta` \| `@vasilvestre\/opencode-beta` \| 0\.1\.0 \| Beta plugin does things \|/)
  assert.doesNotMatch(out, /\| `opencode-gone` \| `@vasilvestre\/opencode-gone`/)
  // A row outside the submodules section stays put.
  assert.match(out, /\| `opencode-gone` \| kept \|/)
})

test('syncPluginsReadme is idempotent', () => {
  const once = syncPluginsReadme(pluginsFixture, plugins, 'Two')
  const twice = syncPluginsReadme(once, plugins, 'Two')
  assert.equal(twice, once)
})

test('buildMeta builds the description from the counts', () => {
  const meta = buildMeta({ agents: 12, commands: 6, plugins: 13, instructions: 7, skills: 6 })
  assert.equal(
    meta.description,
    'An OpenCode v2 harness of small bricks: 12 agents, 6 commands, 13 plugins, 7 instructions and 6 skills, each readable in a single sitting.',
  )
  assert.equal(meta.homepage, 'https://vasilvestre.github.io/not-oh-my-opencode/')
  assert.deepEqual(meta.topics, [
    'agent-skills',
    'ai-agents',
    'developer-tools',
    'llm',
    'opencode',
    'skills-sh',
    'typescript',
  ])
})
