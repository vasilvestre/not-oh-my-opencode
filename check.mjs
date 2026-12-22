// Checks that no personal path or secret leaked into the published files.
// Run: node check.mjs

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const ROOT = path.dirname(new URL(import.meta.url).pathname)
const DIRS = ['agents', 'commands', 'instructions']

// Patterns that must never appear in a public repository.
const FORBIDDEN = [
  { name: 'home path', re: /\/home\/[a-z]+/ },
  { name: 'bearer token', re: /Basic [A-Za-z0-9+/=]{20,}/ },
  { name: 'api key', re: /(ctx7sk|sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,})/ },
  { name: 'private key', re: /BEGIN (RSA |OPENSSH )?PRIVATE KEY/ },
]

const files = DIRS.flatMap((dir) =>
  fs.readdirSync(path.join(ROOT, dir)).map((f) => path.join(dir, f)),
)

// A skill is a whole directory: SKILL.md, references, scripts. Every file in it
// ships, so every file is checked.
const skillNames = fs
  .readdirSync(path.join(ROOT, 'skills'), { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)

function walk(dir) {
  return fs
    .readdirSync(path.join(ROOT, dir), { withFileTypes: true })
    .filter((e) => e.name !== '__pycache__')
    .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]))
}

const skillFiles = skillNames.flatMap((name) => walk(path.join('skills', name)))

assert.ok(files.length >= 20, `expected at least 20 files, found ${files.length}`)

for (const rel of [...files, ...skillFiles]) {
  const text = fs.readFileSync(path.join(ROOT, rel), 'utf8')
  for (const { name, re } of FORBIDDEN) {
    assert.equal(re.test(text), false, `${rel} contains a ${name}`)
  }
}

// OpenCode offers a skill by its frontmatter name, not by its folder. A mismatch
// between the two is invisible until the skill refuses to load.
for (const name of skillNames) {
  const text = fs.readFileSync(path.join(ROOT, 'skills', name, 'SKILL.md'), 'utf8')
  const front = text.match(/^---\n[\s\S]*?\n---/)?.[0] ?? ''
  const declared = front.match(/^name:\s*(\S+)$/m)?.[1]
  assert.equal(declared, name, `skills/${name}/SKILL.md declares name: ${declared}`)
  assert.match(front, /^description:\s*\S/m, `skills/${name}/SKILL.md has no description`)
}

// Every agent must declare a description, or OpenCode cannot offer it.
// README.md documents the folder and is not an agent.
const agents = fs.readdirSync(path.join(ROOT, 'agents')).filter((f) => f.endsWith('.md') && f !== 'README.md')
for (const file of agents) {
  const text = fs.readFileSync(path.join(ROOT, 'agents', file), 'utf8')
  assert.match(text, /^---\n[\s\S]*?description:/m, `${file} has no description`)
  // Without `mode`, OpenCode treats the agent as `primary`, so it cannot be
  // delegated to. Every agent must declare its mode.
  assert.match(text, /^---\n[\s\S]*?mode: (primary|subagent)/m, `${file} has no mode`)
}

// The delegation tool is `subagent`, not the deprecated `task`. OpenCode v2
// renamed it, and the old names no longer work. A prompt that still uses them
// breaks delegation.
const DEPRECATED = [
  { name: 'task tool', re: /\btask\(/ },
  { name: 'task permission action', re: /action: task\b/ },
  { name: 'task_id parameter', re: /\btask_id\b/ },
  { name: 'subagent_type parameter', re: /\bsubagent_type\b/ },
  { name: 'run_in_background parameter', re: /\brun_in_background\b/ },
  { name: 'background_output tool', re: /\bbackground_output\b/ },
]
for (const file of agents) {
  const text = fs.readFileSync(path.join(ROOT, 'agents', file), 'utf8')
  for (const { name, re } of DEPRECATED) {
    assert.equal(re.test(text), false, `${file} uses the deprecated ${name}`)
  }
}

// --interactive reads the terminal. A piped stdin must fail, or `curl | bash`
// answers the questions for the user.
const piped = spawnSync(process.execPath, [path.join(ROOT, 'install.mjs'), '--interactive'], {
  input: '',
  encoding: 'utf8',
})
assert.equal(piped.status, 1, '--interactive accepted a piped stdin')
assert.match(piped.stderr, /needs a terminal/)

// OpenCode v2.4+ delivers background results natively. The legacy resumer must
// stay out of the default install.
const dryRun = spawnSync(process.execPath, [path.join(ROOT, 'install.mjs'), '--dry-run'], {
  encoding: 'utf8',
})
assert.equal(dryRun.status, 0, 'default install dry-run failed')
assert.match(dryRun.stdout, /would link .*opencode-plain-style/)
assert.doesNotMatch(dryRun.stdout, /opencode-background-resumer/)
assert.doesNotMatch(dryRun.stdout, /opencode-agents/)

// --files copies agents and commands and nothing else. It writes only when
// --dry-run is absent, and it overwrites a differing file only with --force.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'install-files-'))
const installFiles = (...args) =>
  spawnSync(process.execPath, [path.join(ROOT, 'install.mjs'), '--files', '--config', tmp, ...args], {
    encoding: 'utf8',
  })
const agentNames = fs
  .readdirSync(path.join(ROOT, 'agents'))
  .filter((f) => f.endsWith('.md') && f !== 'README.md')
const commandNames = fs
  .readdirSync(path.join(ROOT, 'commands'))
  .filter((f) => f.endsWith('.md') && f !== 'README.md')

try {
  const dryFiles = installFiles('--dry-run')
  assert.equal(dryFiles.status, 0, '--files --dry-run failed')
  assert.match(dryFiles.stdout, /would copy/)
  assert.doesNotMatch(dryFiles.stdout, /would link/)
  assert.doesNotMatch(dryFiles.stdout, /Add these lines/)
  assert.equal(fs.existsSync(path.join(tmp, 'agents')), false, '--files --dry-run created agents')
  assert.equal(fs.existsSync(path.join(tmp, 'commands')), false, '--files --dry-run created commands')

  const copied = installFiles()
  assert.equal(copied.status, 0, '--files failed')
  for (const file of agentNames) {
    assert.ok(fs.existsSync(path.join(tmp, 'agents', file)), `--files did not copy agents/${file}`)
  }
  for (const file of commandNames) {
    assert.ok(fs.existsSync(path.join(tmp, 'commands', file)), `--files did not copy commands/${file}`)
  }

  const unchanged = installFiles()
  assert.equal(unchanged.status, 0, '--files rerun failed')
  assert.match(unchanged.stdout, /unchanged/)

  const target = path.join(tmp, 'agents', 'planner.md')
  fs.writeFileSync(target, 'edited by the user\n')

  const kept = installFiles()
  assert.equal(kept.status, 0, '--files keep failed')
  assert.match(kept.stdout, /differs:/)
  assert.match(kept.stdout, /kept yours/)
  assert.match(kept.stdout, /--force/)
  assert.equal(fs.readFileSync(target, 'utf8'), 'edited by the user\n', '--files overwrote without --force')

  const wouldKeep = installFiles('--dry-run')
  assert.equal(wouldKeep.status, 0, '--files --dry-run keep failed')
  assert.match(wouldKeep.stdout, /would keep/)
  assert.equal(fs.readFileSync(target, 'utf8'), 'edited by the user\n', '--files --dry-run changed the file')

  const wouldOverwrite = installFiles('--dry-run', '--force')
  assert.equal(wouldOverwrite.status, 0, '--files --dry-run --force failed')
  assert.match(wouldOverwrite.stdout, /would overwrite/)
  assert.equal(fs.readFileSync(target, 'utf8'), 'edited by the user\n', '--files --dry-run --force changed the file')

  const forced = installFiles('--force')
  assert.equal(forced.status, 0, '--files --force failed')
  assert.match(forced.stdout, /overwrote/)
  assert.equal(
    fs.readFileSync(target, 'utf8'),
    fs.readFileSync(path.join(ROOT, 'agents', 'planner.md'), 'utf8'),
    '--files --force did not overwrite the file',
  )

  const conflict = spawnSync(
    process.execPath,
    [path.join(ROOT, 'install.mjs'), '--files', '--interactive', '--config', tmp],
    { encoding: 'utf8', input: '' },
  )
  assert.equal(conflict.status, 1, '--files accepted --interactive')
  assert.match(conflict.stderr, /cannot be combined/)
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}

// The version table in plugins/README.md drifts as soon as a submodule
// releases, and nothing else notices. Compare it with each package.json.
const pluginRows = fs
  .readFileSync(path.join(ROOT, 'plugins/README.md'), 'utf8')
  .split('\n')
  .filter((line) => line.startsWith('| `opencode-') && line.includes('`@vasilvestre/opencode-'))
  .map((line) => line.split('|').map((cell) => cell.trim()))

const gitmodules = fs.readFileSync(path.join(ROOT, '.gitmodules'), 'utf8')
// apps/ holds companion projects, not plugins, so it stays out of the table.
const submodules = [...gitmodules.matchAll(/^\[submodule "plugins\//gm)].length
assert.equal(pluginRows.length, submodules, 'plugins/README.md lists a different number of plugins than .gitmodules')

for (const [, folderCell, packageCell, versionCell] of pluginRows) {
  const folder = folderCell.replaceAll('`', '')
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugins', folder, 'package.json'), 'utf8'))
  assert.equal(packageCell.replaceAll('`', ''), pkg.name, `${folder}: README names ${packageCell}, package.json names ${pkg.name}`)
  assert.ok(versionCell.startsWith(pkg.version), `${folder}: README says ${versionCell}, package.json says ${pkg.version}`)
  assert.ok(fs.existsSync(path.join(ROOT, 'plugins', folder, 'AGENTS.md')), `${folder}: AGENTS.md is missing`)
}

// opencode-agents ships byte-for-byte copies of the root agent and command
// Markdown. Drift means an install path silently serves two different prompts.
for (const [dir, names] of [
  ['agents', agentNames],
  ['commands', commandNames],
]) {
  const copyDir = path.join(ROOT, 'plugins/opencode-agents', dir)
  const copies = fs
    .readdirSync(copyDir)
    .filter((f) => f.endsWith('.md') && f !== 'README.md')
    .sort()
  assert.deepEqual(copies, [...names].sort(), `plugins/opencode-agents/${dir} has a different file list`)
  for (const name of names) {
    assert.equal(
      fs.readFileSync(path.join(copyDir, name), 'utf8'),
      fs.readFileSync(path.join(ROOT, dir, name), 'utf8'),
      `plugins/opencode-agents/${dir}/${name} differs from ${dir}/${name}`,
    )
  }
}

// The harness ships byte-for-byte copies of the root instructions and skills
// so one package carries the whole bundle. Drift serves two different prompts.
const rootInstructionNames = fs
  .readdirSync(path.join(ROOT, 'instructions'))
  .filter((f) => f.endsWith('.md') && f !== 'README.md')
  .sort()
const harnessInstructionNames = fs.readdirSync(path.join(ROOT, 'harness/instructions')).sort()
assert.deepEqual(
  harnessInstructionNames,
  rootInstructionNames,
  'harness/instructions has a different file list',
)
for (const name of rootInstructionNames) {
  assert.equal(
    fs.readFileSync(path.join(ROOT, 'harness/instructions', name), 'utf8'),
    fs.readFileSync(path.join(ROOT, 'instructions', name), 'utf8'),
    `harness/instructions/${name} differs from instructions/${name}`,
  )
}

function filesUnder(base) {
  return fs.readdirSync(base, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(base, entry.name)
    return entry.isDirectory() ? filesUnder(full) : [full]
  })
}
const harnessSkillFiles = filesUnder(path.join(ROOT, 'harness/skills'))
  .map((f) => path.relative(path.join(ROOT, 'harness/skills'), f))
  .sort()
const rootSkillFiles = skillNames
  .flatMap((name) => walk(path.join('skills', name)))
  .map((f) => f.slice('skills/'.length))
  .sort()
assert.deepEqual(harnessSkillFiles, rootSkillFiles, 'harness/skills has a different file list')
for (const file of rootSkillFiles) {
  assert.equal(
    fs.readFileSync(path.join(ROOT, 'harness/skills', file), 'utf8'),
    fs.readFileSync(path.join(ROOT, 'skills', file), 'utf8'),
    `harness/skills/${file} differs from skills/${file}`,
  )
}

console.log(
  `check: ${files.length} files clean, ${agents.length} agents described, ${skillNames.length} skills valid, ${pluginRows.length} plugins documented`,
)
