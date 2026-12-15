// Keeps README counts and plugin tables, plugins/README.md and GitHub metadata
// in step with the repository. Run: node showcase.mjs [--meta]
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = path.dirname(new URL(import.meta.url).pathname)

const folderOf = (p) => p.name.replace(/^@[^/]+\//, '')

const firstSentence = (s) =>
  String(s ?? '')
    .split(/(?<=\.)\s/)[0]
    .trim()
    .replace(/\.$/, '')

const WORDS = [
  'Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight',
  'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen',
  'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen', 'Twenty',
]
const numberWord = (n) => WORDS[n] ?? String(n)

// Keeps existing row order and prose, updates each row from its plugin, drops
// rows whose folder is gone, and appends the folders that have no row yet.
function mergeRows(rows, plugins, folderOfRow, update, build) {
  const byFolder = new Map(plugins.map((p) => [folderOf(p), p]))
  const seen = new Set()
  const out = []
  for (const row of rows) {
    const folder = folderOfRow(row)
    const p = byFolder.get(folder)
    if (!p) continue
    seen.add(folder)
    out.push(update(row, p))
  }
  for (const p of plugins) if (!seen.has(folderOf(p))) out.push(build(p))
  return out
}

const readmeRowFolder = (row) => {
  const pkg = row.split('|')[1].match(/`([^`]+)`/)?.[1] ?? ''
  return folderOf({ name: pkg })
}

const readmeRowUpdate = (row, p) => {
  const cells = row.split('|')
  cells[1] = ` [\`${p.name}\`](https://github.com/vasilvestre/${folderOf(p)}) `
  return cells.join('|')
}

const readmeRowBuild = (p) =>
  `| [\`${p.name}\`](https://github.com/vasilvestre/${folderOf(p)}) | ${firstSentence(p.description)} | published |`

// Replaces the rows of a markdown table inside the section that starts at
// `headingRe`, or appends the rows under the header separator when there are none.
function syncSection(lines, headingRe, rowRe, plugins, folderOfRow, update, build) {
  const start = lines.findIndex((l) => headingRe.test(l))
  if (start === -1) return
  let end = lines.findIndex((l, i) => i > start && /^#{2,3} /.test(l))
  if (end === -1) end = lines.length
  const rows = []
  for (let i = start; i < end; i++) if (rowRe.test(lines[i])) rows.push(i)
  const updated = mergeRows(
    rows.map((i) => lines[i]),
    plugins,
    folderOfRow,
    update,
    build,
  )
  if (rows.length) lines.splice(rows[0], rows.length, ...updated)
  else {
    const sep = lines.findIndex((l, i) => i > start && i < end && /^\| --- /.test(l))
    if (sep !== -1) lines.splice(sep + 1, 0, ...updated)
  }
}

export function syncReadme(text, data) {
  let out = text.replace(/skills\.sh-\d+_skills-blue/, `skills.sh-${data.skills}_skills-blue`)
  const lines = out.split('\n')
  const counts = {
    'agents/': data.agents,
    'commands/': data.commands,
    'instructions/': data.instructions,
    'skills/': data.skills,
  }
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^([a-z]+\/\s+)(\d+)(.*)$/)
    if (!m || counts[m[1].trim()] == null) continue
    lines[i] = `${m[1]}${counts[m[1].trim()]}${m[3]}`
  }
  syncSection(
    lines,
    /^### Plugins\s*$/,
    /^\| \[/,
    data.plugins,
    readmeRowFolder,
    readmeRowUpdate,
    readmeRowBuild,
  )
  return lines.join('\n')
}

const plugRowFolder = (row) => row.split('|')[1].replaceAll('`', '').trim()

const plugRowUpdate = (row, p) => {
  const cells = row.split('|')
  cells[1] = ` \`${folderOf(p)}\` `
  cells[2] = ` \`${p.name}\` `
  cells[3] = ` ${p.version} `
  return cells.join('|')
}

const plugRowBuild = (p) =>
  `| \`${folderOf(p)}\` | \`${p.name}\` | ${p.version} | ${firstSentence(p.description)} |`

export function syncPluginsReadme(text, plugins, countWord) {
  const lines = text
    .replace(/^\S+ Git submodules/m, `${countWord} Git submodules`)
    .split('\n')
  syncSection(
    lines,
    /^## The submodules\s*$/,
    /^\| `opencode-/,
    plugins,
    plugRowFolder,
    plugRowUpdate,
    plugRowBuild,
  )
  return lines.join('\n')
}

export function buildMeta(counts) {
  return {
    description: `An OpenCode v2 harness of small bricks: ${counts.agents} agents, ${counts.commands} commands, ${counts.plugins} plugins, ${counts.instructions} instructions and ${counts.skills} skills, each readable in a single sitting.`,
    homepage: 'https://vasilvestre.github.io/not-oh-my-opencode/',
    topics: ['agent-skills', 'ai-agents', 'developer-tools', 'llm', 'opencode', 'skills-sh', 'typescript'],
  }
}

function load() {
  const markdownFiles = (dir) =>
    fs.readdirSync(path.join(ROOT, dir)).filter((f) => f.endsWith('.md') && f !== 'README.md')
  const skills = fs
    .readdirSync(path.join(ROOT, 'skills'), { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(ROOT, 'skills', e.name, 'SKILL.md')))
  const plugins = fs
    .readdirSync(path.join(ROOT, 'plugins'), { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(ROOT, 'plugins', e.name, 'package.json')))
    .map((e) => JSON.parse(fs.readFileSync(path.join(ROOT, 'plugins', e.name, 'package.json'), 'utf8')))
    .sort((a, b) => a.name.localeCompare(b.name))
  return {
    counts: {
      agents: markdownFiles('agents').length,
      commands: markdownFiles('commands').length,
      instructions: markdownFiles('instructions').length,
      skills: skills.length,
      plugins: plugins.length,
    },
    plugins,
  }
}

function main(argv) {
  const { counts, plugins } = load()
  if (argv.includes('--meta')) {
    process.stdout.write(`${JSON.stringify(buildMeta(counts), null, 2)}\n`)
    return
  }
  const readmePath = path.join(ROOT, 'README.md')
  const pluginsReadmePath = path.join(ROOT, 'plugins', 'README.md')
  fs.writeFileSync(
    readmePath,
    syncReadme(fs.readFileSync(readmePath, 'utf8'), { ...counts, plugins }),
  )
  fs.writeFileSync(
    pluginsReadmePath,
    syncPluginsReadme(
      fs.readFileSync(pluginsReadmePath, 'utf8'),
      plugins,
      numberWord(plugins.length),
    ),
  )
  console.log(
    `showcase: ${plugins.length} plugins, ${counts.agents} agents, ${counts.commands} commands, ${counts.instructions} instructions, ${counts.skills} skills synced`,
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2))
}
