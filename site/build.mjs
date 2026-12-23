// Generates the GitHub Pages page from the repository itself, so nothing on
// the site can drift from what ships. Run: node site/build.mjs
import fs from 'node:fs'
import path from 'node:path'
import { writeSite } from '../harness/bench/harbor/public/board.mjs'

const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..')
const OUT = path.join(ROOT, 'site', 'dist')
const REPO = 'https://github.com/vasilvestre/not-oh-my-opencode'

const esc = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

const rich = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>')

// One sentence, without the quoting that reads badly once the list is inline.
const short = (desc) =>
  desc
    .split(/(?<=\.)\s/)[0]
    .replace(/^["']/, '')
    .replace(/["']$/, '')

// Frontmatter is a flat block of `key: value` lines in every file we read.
function front(file) {
  const text = fs.readFileSync(file, 'utf8')
  const block = text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? ''
  const out = {}
  for (const line of block.split('\n')) {
    const m = line.match(/^([a-z_]+):\s*(.+)$/)
    if (m && !(m[1] in out)) out[m[1]] = m[2].trim()
  }
  return out
}

const markdown = (dir) =>
  fs
    .readdirSync(path.join(ROOT, dir))
    .filter((f) => f.endsWith('.md') && f !== 'README.md')
    .sort()
    .map((f) => ({ file: f.replace(/\.md$/, ''), ...front(path.join(ROOT, dir, f)) }))
    .filter((x) => x.description)

const skills = fs
  .readdirSync(path.join(ROOT, 'skills'), { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => ({ dir: e.name, ...front(path.join(ROOT, 'skills', e.name, 'SKILL.md')) }))
  .filter((x) => x.description)
  .sort((a, b) => a.name.localeCompare(b.name))

const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8')

// The README table is the source of the plugin state column (published, deprecated on v2.4+).
const readmeState = new Map()
for (const line of readme.split('\n')) {
  if (!line.startsWith('| [`@vasilvestre/')) continue
  const cells = line.split('|').map((c) => c.trim())
  const pkg = cells[1]?.match(/`([^`]+)`/)?.[1]
  if (pkg) readmeState.set(pkg, cells[3] ?? '')
}

const cleanUrl = (u) =>
  String(u || '')
    .replace(/^git\+/, '')
    .replace(/^git:\/\//, 'https://')
    .replace(/\.git$/, '')
    .replace(/#.*$/, '')

const plugins = fs
  .readdirSync(path.join(ROOT, 'plugins'), { withFileTypes: true })
  .filter((e) => e.isDirectory() && fs.existsSync(path.join(ROOT, 'plugins', e.name, 'package.json')))
  .map((e) => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugins', e.name, 'package.json'), 'utf8'))
    const state = readmeState.get(pkg.name) ?? ''
    const rawRepo = pkg.homepage || (typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url) || ''
    return {
      folder: e.name,
      ...pkg,
      state,
      deprecated: /deprecated/i.test(state),
      repo: cleanUrl(rawRepo) || `https://github.com/vasilvestre/${e.name}`,
    }
  })
  .sort((a, b) => a.name.localeCompare(b.name))

// Instructions and the companion READMEs have no frontmatter. Their first
// paragraph is the closest thing to a description.
function firstProse(text) {
  const buf = []
  for (const line of text.split('\n')) {
    if (line.startsWith('#')) {
      if (buf.length) break
      continue
    }
    if (!line.trim()) {
      if (buf.length) break
      continue
    }
    buf.push(line.trim())
  }
  return buf.join(' ').replace(/\s+/g, ' ')
}

const instructions = fs
  .readdirSync(path.join(ROOT, 'instructions'))
  .filter((f) => f.endsWith('.md') && f !== 'README.md')
  .sort()
  .map((f) => ({
    file: f,
    description: short(firstProse(fs.readFileSync(path.join(ROOT, 'instructions', f), 'utf8'))),
  }))

const harnessPath = path.join(ROOT, 'harness', 'package.json')
const harness = fs.existsSync(harnessPath)
  ? JSON.parse(fs.readFileSync(harnessPath, 'utf8'))
  : null

const appDir = path.join(ROOT, 'apps', 'opencode-settings-ui')
const appPkgPath = path.join(appDir, 'package.json')
let app = null
if (fs.existsSync(appPkgPath)) {
  const pkg = JSON.parse(fs.readFileSync(appPkgPath, 'utf8'))
  let description = pkg.description ?? ''
  const appReadme = path.join(appDir, 'README.md')
  if (!description && fs.existsSync(appReadme)) {
    description = firstProse(fs.readFileSync(appReadme, 'utf8'))
  }
  app = {
    name: pkg.name ?? path.basename(appDir),
    version: pkg.version ?? '',
    description: short(description),
  }
}

const agents = markdown('agents')
const commands = markdown('commands')
const title = readme.match(/^# (.+)$/m)?.[1] ?? 'not-oh-my-opencode'
const tagline = readme.split('\n').find((l) => l && !l.startsWith('#') && !l.startsWith('[')) ?? ''

const total = plugins.length + agents.length + commands.length + skills.length + instructions.length + (harness ? 1 : 0) + (app ? 1 : 0)

const ICONS = {
  braces: '<path d="m8 6-5 6 5 6"/><path d="m16 6 5 6-5 6"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/>',
  bot: '<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 8V5"/><circle cx="12" cy="3.5" r="1.5"/><path d="M9 13v2M15 13v2"/>',
  terminal: '<path d="m4 17 6-6-6-6"/><path d="M12 19h8"/>',
  sparkles: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z"/><path d="M19 17v4M17 19h4"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h5"/>',
  box: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
  monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  check: '<path d="m5 12 5 5L20 7"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  arrow: '<path d="M7 17 17 7"/><path d="M8 7h9v9"/>',
  arrowDown: '<path d="M12 5v14"/><path d="m6 13 6 6 6-6"/>',
  tick: '<path d="m5 12 5 5L20 7"/>',
  shield: '<path d="M12 22s8-3.5 8-10V5l-8-3-8 3v7c0 6.5 8 10 8 10Z"/>',
}

const icon = (name, cls = '') =>
  `<svg${cls ? ` class="${cls}"` : ''} viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`

const ghIcon =
  '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true"><path d="M12 .5C5.65.5.5 5.65.5 12a11.5 11.5 0 0 0 7.86 10.92c.58.1.79-.25.79-.56v-2c-3.2.7-3.87-1.36-3.87-1.36-.53-1.34-1.29-1.7-1.29-1.7-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.04 1.78 2.72 1.27 3.38.97.1-.75.4-1.27.73-1.56-2.55-.29-5.23-1.28-5.23-5.68 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .96-.31 3.15 1.18a10.9 10.9 0 0 1 5.74 0c2.18-1.49 3.14-1.18 3.14-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.41-2.69 5.38-5.25 5.67.41.36.78 1.06.78 2.13v3.16c0 .31.21.67.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z"/></svg>'

const copyBtn = (label, { copy, target, aria } = {}) =>
  `<button type="button" class="copy-btn" ${
    copy ? `data-copy="${esc(copy)}"` : `data-copy-target="${esc(target)}"`
  } aria-label="${esc(aria ?? label)}" title="${esc(aria ?? label)}">${icon('copy', 'icon-copy')}${icon('check', 'icon-check')}<span class="copy-text">${esc(label)}</span></button>`

const outLink = (href, label, { mono = false } = {}) =>
  `<a class="mini-link" href="${esc(href)}" target="_blank" rel="noopener">${
    mono ? `<span class="path">${esc(label)}</span>` : esc(label)
  }${icon('arrow')}</a>`

const card = ({ kind, search, head, desc, foot, cls = '' }) => `<article class="card${cls ? ` ${cls}` : ''}" data-card data-kind="${esc(kind)}" data-search="${esc(search.toLowerCase())}">
  <div class="card-head">${head}</div>
  <p class="card-desc">${rich(desc)}</p>
  <div class="card-foot">${foot}</div>
</article>`

const pluginCards = plugins
  .map((p) => {
    const shortName = p.name.replace(/^@[^/]+\//, '')
    const npmUrl = `https://www.npmjs.com/package/${p.name}`
    const head = `<h3 class="card-title"><a href="${esc(p.repo)}" target="_blank" rel="noopener"><code>${esc(shortName)}</code></a></h3><span class="card-tags">${
      p.deprecated ? `<span class="pill pill-warn" title="${esc(p.state)}">deprecated</span>` : ''
    }<span class="pill pill-ver">v${esc(p.version)}</span></span>`
    const foot = `${outLink(p.repo, 'GitHub')}${outLink(npmUrl, 'npm')}<span class="foot-spacer"></span>${copyBtn('Copy install', {
      copy: `opencode plugin add ${p.name}`,
      aria: `Copy install command for ${p.name}`,
    })}`
    return card({
      kind: 'plugin',
      search: [shortName, p.name, p.description, (p.keywords ?? []).join(' '), p.state, 'plugin plugins'].join(' '),
      head,
      desc: p.description ?? '',
      foot,
    })
  })
  .join('\n')

const toolCards = []
if (harness) {
  const npmUrl = `https://www.npmjs.com/package/${harness.name}`
  toolCards.push(
    card({
      kind: 'tool',
      cls: 'feature-card',
      search: [harness.name, harness.description, (harness.keywords ?? []).join(' '), 'harness bundle all plugins one package'].join(' '),
      head: `<span class="icon-tile tone-cyan">${icon('box')}</span><h3 class="feature-title"><a href="${REPO}/tree/main/harness" target="_blank" rel="noopener"><code>${esc(
        harness.name,
      )}</code></a></h3><span class="pill pill-ver">v${esc(harness.version ?? '')}</span>`,
      desc: harness.description ?? '',
      foot: `${outLink(`${REPO}/tree/main/harness`, 'harness/')}${outLink(npmUrl, 'npm')}<span class="foot-spacer"></span>${copyBtn('Copy install', {
        copy: `opencode plugin add ${harness.name}`,
        aria: `Copy install command for ${harness.name}`,
      })}`,
    }),
  )
}
if (app) {
  toolCards.push(
    card({
      kind: 'tool',
      cls: 'feature-card',
      search: [app.name, app.description, 'companion app desktop settings ui tauri'].join(' '),
      head: `<span class="icon-tile tone-cyan">${icon('monitor')}</span><h3 class="feature-title"><a href="${REPO}/tree/main/apps/opencode-settings-ui" target="_blank" rel="noopener"><code>${esc(
        app.name,
      )}</code></a></h3><span class="pill pill-ver">v${esc(app.version)}</span>`,
      desc: app.description,
      foot: `${outLink(`${REPO}/tree/main/apps/opencode-settings-ui`, 'apps/opencode-settings-ui', { mono: true })}`,
    }),
  )
}

const agentCards = agents
  .map((a) => {
    const href = `${REPO}/blob/main/agents/${a.file}.md`
    const head = `<h3 class="card-title"><a href="${href}" target="_blank" rel="noopener"><code>${esc(a.file)}</code></a></h3>${
      a.mode ? `<span class="pill ${a.mode === 'primary' ? 'pill-primary' : 'pill-neutral'}">${esc(a.mode)}</span>` : ''
    }`
    return card({
      kind: 'agent',
      search: [a.file, a.description, a.mode, 'agent agents'].join(' '),
      head,
      desc: short(a.description),
      foot: outLink(href, `agents/${a.file}.md`, { mono: true }),
    })
  })
  .join('\n')

const commandCards = commands
  .map((c) => {
    const href = `${REPO}/blob/main/commands/${c.file}.md`
    const modelShort = c.model ? c.model.split('/').pop() : ''
    const head = `<h3 class="card-title"><a href="${href}" target="_blank" rel="noopener"><code>/${esc(c.file)}</code></a></h3>${
      modelShort ? `<span class="pill pill-model" title="${esc(c.model)}">${esc(modelShort)}</span>` : ''
    }`
    return card({
      kind: 'command',
      search: [c.file, c.description, c.model, c.agent, 'command commands'].join(' '),
      head,
      desc: short(c.description),
      foot: outLink(href, `commands/${c.file}.md`, { mono: true }),
    })
  })
  .join('\n')

const skillCards = skills
  .map((s) => {
    const name = s.name ?? s.dir
    const href = `${REPO}/tree/main/skills/${s.dir}`
    const head = `<h3 class="card-title"><a href="${href}" target="_blank" rel="noopener"><code>${esc(name)}</code></a></h3>`
    return card({
      kind: 'skill',
      search: [name, s.dir, s.description, 'skill skills'].join(' '),
      head,
      desc: short(s.description),
      foot: outLink(href, `skills/${s.dir}`, { mono: true }),
    })
  })
  .join('\n')

const instructionCards = instructions
  .map((i) => {
    const name = i.file.replace(/\.md$/, '')
    const href = `${REPO}/blob/main/instructions/${i.file}`
    const head = `<h3 class="card-title"><a href="${href}" target="_blank" rel="noopener"><code>${esc(name)}</code></a></h3>`
    return card({
      kind: 'instruction',
      search: [name, i.file, i.description, 'instruction instructions rule rules'].join(' '),
      head,
      desc: i.description,
      foot: outLink(href, `instructions/${i.file}`, { mono: true }),
    })
  })
  .join('\n')

const section = ({ id, kind, tone, iconName, heading, subtitle, body, gridClass = 'grid' }) => `<section class="section" id="${id}" data-section="${kind}">
  <div class="wrap">
    <div class="section-head">
      <span class="section-icon tone-${tone}">${icon(iconName)}</span>
      <div>
        <h2>${heading} <span class="count" data-count>0</span></h2>
        <p>${subtitle}</p>
      </div>
    </div>
    <div class="${gridClass}">
${body}
    </div>
  </div>
</section>`

const pluginSection = section({
  id: 'plugins',
  kind: 'plugin',
  tone: 'indigo',
  iconName: 'grid',
  heading: 'Plugins',
  subtitle: 'Each one is a single npm package with its own repository and release.',
  body: pluginCards,
})

const toolsSection = section({
  id: 'tools',
  kind: 'tool',
  tone: 'cyan',
  iconName: 'box',
  heading: 'Harness &amp; companion app',
  subtitle: 'Load every plugin at once, or edit your configuration from a desktop app.',
  body: toolCards.join('\n'),
  gridClass: 'grid tool-grid',
})

const agentSection = section({
  id: 'agents',
  kind: 'agent',
  tone: 'green',
  iconName: 'bot',
  heading: 'Agents',
  subtitle: 'Markdown agent definitions, each one readable in a single sitting.',
  body: agentCards,
})

const commandSection = section({
  id: 'commands',
  kind: 'command',
  tone: 'amber',
  iconName: 'terminal',
  heading: 'Commands',
  subtitle: 'Slash commands that turn a repeated workflow into one line.',
  body: commandCards,
})

const skillSection = section({
  id: 'skills',
  kind: 'skill',
  tone: 'violet',
  iconName: 'sparkles',
  heading: 'Skills',
  subtitle: 'Installed through the skills.sh CLI, shared across OpenCode, Claude Code, Codex and the rest.',
  body: skillCards,
})

const instructionSection = section({
  id: 'instructions',
  kind: 'instruction',
  tone: 'rose',
  iconName: 'file',
  heading: 'Instructions',
  subtitle: 'Rule files loaded into every session through <code>opencode.jsonc</code>.',
  body: instructionCards,
})

const navItems = [
  ['#install', 'Install'],
  ['#plugins', 'Plugins'],
  ['#agents', 'Agents'],
  ['#commands', 'Commands'],
  ['#skills', 'Skills'],
  ['#instructions', 'Instructions'],
]

const navLinks = navItems.map(([href, label]) => `<a href="${href}" data-nav-link>${label}</a>`).join('\n      ')
const mobileLinks = navItems.map(([href, label]) => `<a href="${href}" data-nav-link>${label}</a>`).join('\n    ')

const chips = [
  ['all', 'All', total],
  ['plugin', 'Plugins', plugins.length],
  ['agent', 'Agents', agents.length],
  ['command', 'Commands', commands.length],
  ['skill', 'Skills', skills.length],
  ['instruction', 'Instructions', instructions.length],
  ['tool', 'Tools', toolCards.length],
]
  .map(
    ([value, label, count]) =>
      `<button type="button" class="chip" data-filter="${value}" aria-pressed="${value === 'all'}">${label} <span class="chip-count" data-chip-count>${count}</span></button>`,
  )
  .join('\n        ')

const stats = [
  [plugins.length, 'Plugins'],
  [agents.length, 'Agents'],
  [commands.length, 'Commands'],
  [skills.length, 'Skills'],
  [instructions.length, 'Instructions'],
]
  .map(([value, label]) => `<div class="stat"><dd>${value}</dd><dt>${label}</dt></div>`)
  .join('\n      ')

const faviconSvg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4f46e5"/><stop offset="1" stop-color="#7c3aed"/></linearGradient></defs><rect width="64" height="64" rx="15" fill="url(#g)"/><path d="M24 21 13 32l11 11M40 21l11 11-11 11" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>'

const metaDesc = `An OpenCode v2 harness of small bricks: ${plugins.length} plugins, ${agents.length} agents, ${commands.length} commands, ${instructions.length} instructions and ${skills.length} skills, each readable in a single sitting.`

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · OpenCode v2 harness</title>
<meta name="description" content="${esc(metaDesc)}">
<meta name="theme-color" id="meta-theme" content="#f8f9fc">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(metaDesc)}">
<meta property="og:type" content="website">
<meta name="twitter:card" content="summary">
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(faviconSvg)}">
<script defer src="https://stats.vasilvestre.dev/script.js" data-website-id="c05af38b-3f0b-4e19-a050-5b376198f058" data-exclude-search="true" data-do-not-track="true"></script>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Inter+Tight:wght@600;700;800&family=JetBrains+Mono:wght@400;500;600&display=swap">
<script>
(function(){var d=document.documentElement;d.classList.add('js');var t=null;try{t=localStorage.getItem('theme')}catch(e){}if(t!=='light'&&t!=='dark'){t=window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}d.dataset.theme=t;var m=document.getElementById('meta-theme');if(m)m.setAttribute('content',t==='dark'?'#07090e':'#f8f9fc')})();
</script>
<style>
  :root {
    color-scheme: light dark;
    --font-sans: "Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    --font-display: "Inter Tight", "Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    --font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    --bg: #f8f9fc;
    --bg-soft: #f1f3f9;
    --surface: #ffffff;
    --surface-2: #f4f6fb;
    --text: #0d1117;
    --text-2: #39424f;
    --muted: #5b6676;
    --line: #e2e7f0;
    --line-strong: #c9d2e0;
    --accent: #4f46e5;
    --accent-2: #7c3aed;
    --accent-fg: #ffffff;
    --accent-soft: #eef0ff;
    --green: #0a7a53;
    --green-soft: #e5f6ee;
    --amber: #9a5a06;
    --amber-soft: #fdf2df;
    --rose: #b42f50;
    --rose-soft: #fdecf0;
    --cyan: #0c7288;
    --cyan-soft: #e4f5fa;
    --violet: #6d28d9;
    --violet-soft: #f1ebff;
    --code-bg: #0b0f17;
    --code-panel: #111827;
    --code-line: #1e293b;
    --code-fg: #e2e8f0;
    --code-muted: #8492a6;
    --code-key: #a5b4fc;
    --code-str: #86efac;
    --code-bool: #fcd34d;
    --shadow-sm: 0 1px 2px rgb(15 23 42 / .05);
    --shadow-md: 0 14px 34px -16px rgb(15 23 42 / .24);
    --radius: 16px;
    --header-h: 60px;
    --wrap: 1160px;
  }
  html[data-theme="dark"] {
    --bg: #07090e;
    --bg-soft: #0b0e15;
    --surface: #0f131c;
    --surface-2: #141927;
    --text: #eef1f6;
    --text-2: #c5ccd9;
    --muted: #96a0b4;
    --line: #1e2534;
    --line-strong: #2d3649;
    --accent: #8b9cff;
    --accent-2: #c4a4ff;
    --accent-fg: #07090e;
    --accent-soft: rgb(99 102 241 / .16);
    --green: #4ade9f;
    --green-soft: rgb(16 185 129 / .14);
    --amber: #f5b85c;
    --amber-soft: rgb(245 158 11 / .14);
    --rose: #ff8aa5;
    --rose-soft: rgb(244 63 94 / .14);
    --cyan: #6ad5ea;
    --cyan-soft: rgb(6 182 212 / .14);
    --violet: #c4a4ff;
    --violet-soft: rgb(139 92 246 / .16);
    --code-bg: #0d1119;
    --code-panel: #121826;
    --code-line: #222c40;
    --shadow-sm: 0 1px 2px rgb(0 0 0 / .35);
    --shadow-md: 0 18px 44px -18px rgb(0 0 0 / .7);
  }
  * { box-sizing: border-box; }
  html { scroll-behavior: smooth; scroll-padding-top: calc(var(--header-h) + 78px); -webkit-text-size-adjust: 100%; }
  @media (prefers-reduced-motion: reduce) {
    html { scroll-behavior: auto; }
    *, *::before, *::after { animation: none !important; transition: none !important; }
  }
  [hidden] { display: none !important; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--text);
    font-family: var(--font-sans);
    font-size: 16px;
    line-height: 1.6;
    -webkit-font-smoothing: antialiased;
    text-rendering: optimizeLegibility;
  }
  body::before {
    content: "";
    position: fixed;
    inset: 0;
    z-index: -1;
    pointer-events: none;
    background:
      radial-gradient(58rem 34rem at 78% -8%, color-mix(in srgb, var(--accent) 15%, transparent), transparent 62%),
      radial-gradient(40rem 28rem at 2% 4%, color-mix(in srgb, var(--accent-2) 9%, transparent), transparent 62%);
  }
  svg { display: block; }
  a { color: inherit; }
  button { font: inherit; color: inherit; }
  code { font-family: var(--font-mono); }
  ::selection { background: color-mix(in srgb, var(--accent) 26%, transparent); }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; border-radius: 6px; }
  .wrap { width: 100%; max-width: var(--wrap); margin: 0 auto; padding: 0 24px; }
  .skip-link {
    position: fixed; top: 10px; left: 10px; z-index: 100; padding: 8px 14px; border-radius: 9px;
    background: var(--accent); color: var(--accent-fg); font-size: 13px; font-weight: 600; text-decoration: none;
    transform: translateY(-200%); transition: transform .15s;
  }
  .skip-link:focus { transform: none; }

  /* Header */
  .site-header {
    position: sticky; top: 0; z-index: 50; height: var(--header-h);
    background: color-mix(in srgb, var(--bg) 82%, transparent);
    -webkit-backdrop-filter: blur(14px) saturate(1.4);
    backdrop-filter: blur(14px) saturate(1.4);
    border-bottom: 1px solid color-mix(in srgb, var(--line) 80%, transparent);
  }
  .header-inner { max-width: var(--wrap); height: 100%; margin: 0 auto; padding: 0 24px; display: flex; align-items: center; gap: 18px; }
  .brand { display: inline-flex; align-items: center; gap: 10px; font-family: var(--font-display); font-weight: 700; font-size: 15px; letter-spacing: -.015em; text-decoration: none; white-space: nowrap; color: var(--text); }
  .brand-mark {
    width: 28px; height: 28px; border-radius: 8px; flex: none; display: grid; place-items: center;
    background: linear-gradient(135deg, var(--accent), var(--accent-2)); color: #fff;
    box-shadow: 0 5px 14px -4px color-mix(in srgb, var(--accent) 60%, transparent);
  }
  .brand-mark svg { width: 16px; height: 16px; }
  .nav { display: flex; align-items: center; gap: 2px; margin-left: 6px; }
  .nav a { padding: 6px 10px; border-radius: 8px; font-size: 13.5px; font-weight: 500; color: var(--muted); text-decoration: none; transition: color .15s, background .15s; }
  .nav a:hover { color: var(--text); background: var(--surface-2); }
  .nav a[aria-current="true"] { color: var(--text); background: var(--surface-2); }
  .header-actions { margin-left: auto; display: flex; align-items: center; gap: 8px; }
  .icon-btn {
    width: 34px; height: 34px; display: grid; place-items: center; border-radius: 9px; cursor: pointer;
    border: 1px solid var(--line); background: var(--surface); color: var(--text-2); text-decoration: none;
    transition: border-color .15s, color .15s, background .15s;
  }
  .icon-btn:hover { border-color: var(--line-strong); color: var(--text); background: var(--surface-2); }
  .icon-btn svg { width: 17px; height: 17px; }
  .theme-toggle .icon-sun { display: none; }
  html[data-theme="dark"] .theme-toggle .icon-sun { display: block; }
  html[data-theme="dark"] .theme-toggle .icon-moon { display: none; }
  .menu-btn { display: none; }
  .menu-btn .icon-close { display: none; }
  .menu-btn[aria-expanded="true"] .icon-menu { display: none; }
  .menu-btn[aria-expanded="true"] .icon-close { display: block; }
  .mobile-nav {
    position: absolute; top: 100%; left: 0; right: 0; display: flex; flex-direction: column; gap: 2px;
    padding: 8px 18px 14px; background: var(--surface); border-bottom: 1px solid var(--line); box-shadow: var(--shadow-md);
  }
  .mobile-nav a { padding: 11px 10px; border-radius: 8px; font-size: 14px; font-weight: 500; color: var(--text-2); text-decoration: none; }
  .mobile-nav a:hover { background: var(--surface-2); color: var(--text); }
  html:not(.js) .theme-toggle, html:not(.js) .menu-btn { display: none; }
  @media (max-width: 960px) {
    .nav { display: none; }
    .menu-btn { display: grid; }
  }
  @media (max-width: 420px) {
    .header-inner { padding: 0 16px; gap: 10px; }
    .brand { font-size: 13px; gap: 8px; }
    .brand-mark { width: 26px; height: 26px; }
    .header-actions { gap: 6px; }
    .icon-btn { width: 32px; height: 32px; }
  }

  /* Hero */
  .hero { position: relative; isolation: isolate; padding: 68px 0 20px; overflow: hidden; }
  .hero::before {
    content: ""; position: absolute; top: -1px; left: 0; right: 0; height: 560px; z-index: -1; pointer-events: none;
    background-image: linear-gradient(var(--line) 1px, transparent 1px), linear-gradient(90deg, var(--line) 1px, transparent 1px);
    background-size: 52px 52px;
    -webkit-mask-image: radial-gradient(58% 62% at 45% 20%, #000 10%, transparent 82%);
    mask-image: radial-gradient(58% 62% at 45% 20%, #000 10%, transparent 82%);
    opacity: .55;
  }
  .hero-grid { display: grid; grid-template-columns: minmax(0, 1.05fr) minmax(0, .95fr); gap: 48px; align-items: center; }
  .hero-copy, .hero-visual, .install-grid > * { min-width: 0; }
  .eyebrow {
    display: inline-flex; align-items: center; gap: 8px; margin: 0; padding: 5px 12px; border-radius: 999px;
    border: 1px solid var(--line); background: var(--surface); color: var(--text-2);
    font-size: 12.5px; font-weight: 600; letter-spacing: .01em; box-shadow: var(--shadow-sm);
  }
  .eyebrow .pulse { width: 7px; height: 7px; border-radius: 50%; background: #22c55e; box-shadow: 0 0 0 4px rgb(34 197 94 / .16); }
  .hero h1 {
    margin: 18px 0 14px; font-family: var(--font-display); font-weight: 800;
    font-size: clamp(1.85rem, 5.6vw, 3.5rem); line-height: 1.04; letter-spacing: -.035em;
  }
  .grad {
    background: linear-gradient(100deg, var(--accent) 5%, var(--accent-2) 65%, var(--accent) 100%);
    -webkit-background-clip: text; background-clip: text; color: transparent;
  }
  .lead { margin: 0 0 12px; max-width: 34em; font-size: clamp(1.08rem, 1.8vw, 1.28rem); line-height: 1.5; color: var(--text-2); }
  .hero-sub { margin: 0 0 26px; max-width: 36em; font-size: 15px; color: var(--muted); }
  .actions { display: flex; flex-wrap: wrap; gap: 11px; }
  .btn {
    display: inline-flex; align-items: center; gap: 8px; padding: 10px 17px; border-radius: 11px;
    font-size: 14.5px; font-weight: 600; text-decoration: none; border: 1px solid transparent; cursor: pointer;
    transition: transform .15s, box-shadow .15s, background .15s, border-color .15s, filter .15s;
  }
  .btn svg { width: 16px; height: 16px; }
  .btn-primary { background: var(--accent); color: var(--accent-fg); box-shadow: 0 8px 22px -8px color-mix(in srgb, var(--accent) 65%, transparent); }
  .btn-primary:hover { filter: brightness(1.07); transform: translateY(-1px); }
  .btn-secondary { background: var(--surface); border-color: var(--line); color: var(--text); }
  .btn-secondary:hover { border-color: var(--line-strong); background: var(--surface-2); transform: translateY(-1px); }

  .hero-visual { position: relative; isolation: isolate; }
  .hero-visual::before {
    content: ""; position: absolute; inset: 10% -8% -10% -8%; z-index: -1; border-radius: 50%;
    background: linear-gradient(135deg, var(--accent), var(--accent-2)); filter: blur(64px); opacity: .16;
  }
  .code-window { margin: 0; border: 1px solid var(--code-line); background: var(--code-bg); color: var(--code-fg); border-radius: var(--radius); box-shadow: var(--shadow-md); overflow: hidden; }
  .window-bar { display: flex; align-items: center; gap: 8px; padding: 9px 10px 9px 14px; background: var(--code-panel); border-bottom: 1px solid var(--code-line); }
  .window-dots { display: flex; gap: 6px; margin-right: 4px; }
  .window-dots i { width: 10px; height: 10px; border-radius: 50%; background: #ff5f57; opacity: .85; display: block; }
  .window-dots i:nth-child(2) { background: #febc2e; }
  .window-dots i:nth-child(3) { background: #28c840; }
  .window-title { font-family: var(--font-mono); font-size: 12px; color: var(--code-muted); }
  .window-spacer { flex: 1; }
  .code-window pre { margin: 0; padding: 18px; overflow-x: auto; font-family: var(--font-mono); font-size: 12.5px; line-height: 1.7; tab-size: 2; scrollbar-width: thin; scrollbar-color: #334155 transparent; }
  .code-window pre::-webkit-scrollbar { height: 6px; }
  .code-window pre::-webkit-scrollbar-thumb { background: #334155; border-radius: 999px; }
  .code-window code { font-family: inherit; color: inherit; }
  .tok-key { color: var(--code-key); }
  .tok-str { color: var(--code-str); }
  .tok-bool { color: var(--code-bool); }
  .tok-punc { color: var(--code-muted); }
  .window-caption { margin: 10px 4px 0; text-align: center; font-size: 12.5px; color: var(--muted); }
  .code-window .copy-btn, .command-block .copy-btn { background: rgb(255 255 255 / 7%); border-color: rgb(255 255 255 / 14%); color: var(--code-fg); }
  .code-window .copy-btn:hover, .command-block .copy-btn:hover { background: rgb(255 255 255 / 13%); border-color: rgb(255 255 255 / 24%); color: #fff; }
  .code-window .copy-btn.copied, .command-block .copy-btn.copied { color: var(--code-str); border-color: rgb(134 239 172 / 45%); background: rgb(134 239 172 / 12%); }

  .stats {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(96px, 1fr)); gap: 18px 12px;
    margin: 56px 0 0; padding: 24px 0 0; border-top: 1px solid var(--line);
  }
  .stat { display: flex; flex-direction: column; }
  .stat dd { margin: 0; font-family: var(--font-display); font-size: clamp(1.6rem, 2.6vw, 2.15rem); font-weight: 700; letter-spacing: -.03em; line-height: 1; }
  .stat dt { margin-top: 7px; font-size: 11.5px; font-weight: 600; letter-spacing: .09em; text-transform: uppercase; color: var(--muted); }

  /* Sections */
  .section { padding-top: 56px; }
  .section-head { display: flex; align-items: flex-start; gap: 14px; margin-bottom: 20px; }
  .section-icon {
    width: 40px; height: 40px; flex: none; display: grid; place-items: center; border-radius: 11px;
    color: var(--tone, var(--accent));
    background: color-mix(in srgb, var(--tone, var(--accent)) 11%, transparent);
    border: 1px solid color-mix(in srgb, var(--tone, var(--accent)) 24%, transparent);
  }
  .section-icon svg { width: 20px; height: 20px; }
  .tone-indigo { --tone: var(--accent); }
  .tone-green { --tone: var(--green); }
  .tone-amber { --tone: var(--amber); }
  .tone-cyan { --tone: var(--cyan); }
  .tone-violet { --tone: var(--violet); }
  .tone-rose { --tone: var(--rose); }
  .section-head h2 {
    display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin: 0 0 4px;
    font-family: var(--font-display); font-size: clamp(1.4rem, 2.2vw, 1.72rem); font-weight: 700; letter-spacing: -.02em; line-height: 1.2;
  }
  .section-head p { margin: 0; max-width: 64ch; color: var(--muted); font-size: 14.5px; }
  .section-head p code, .card-desc code, .hint code, .license-card code {
    font-size: .88em; padding: 1px 5px; border-radius: 5px; color: var(--text-2);
    background: var(--surface-2); border: 1px solid var(--line);
  }
  .count {
    font-family: var(--font-mono); font-size: 11.5px; font-weight: 500; letter-spacing: 0;
    padding: 2px 8px; border-radius: 999px; color: var(--muted); background: var(--surface-2); border: 1px solid var(--line);
  }

  /* Quick start */
  .install-grid { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, .85fr); gap: 18px; align-items: start; }
  .install-panel { background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); padding: 18px; box-shadow: var(--shadow-sm); }
  .tabs { display: flex; flex-wrap: wrap; gap: 3px; width: fit-content; max-width: 100%; margin-bottom: 14px; padding: 4px; border-radius: 11px; background: var(--surface-2); border: 1px solid var(--line); }
  .tab { border: 0; background: transparent; padding: 7px 12px; border-radius: 8px; font-size: 13px; font-weight: 600; color: var(--muted); cursor: pointer; transition: color .15s, background .15s; }
  .tab:hover { color: var(--text); }
  .tab[aria-selected="true"] { background: var(--surface); color: var(--text); box-shadow: var(--shadow-sm); }
  .tab-panel { display: flex; flex-direction: column; gap: 11px; }
  html:not(.js) .tabs { display: none; }
  html:not(.js) .tab-panel[hidden] { display: flex !important; }
  .command-block {
    display: flex; align-items: center; gap: 10px; padding: 11px 11px 11px 15px;
    background: var(--code-bg); color: var(--code-fg); border: 1px solid var(--code-line); border-radius: 12px;
  }
  .command-block pre { flex: 1; min-width: 0; margin: 0; padding: 0; overflow-x: auto; font-family: var(--font-mono); font-size: 12.5px; line-height: 1.65; white-space: pre-wrap; overflow-wrap: anywhere; }
  .command-block code { font-family: inherit; color: var(--code-fg); }
  .hint { margin: 0; font-size: 13.5px; line-height: 1.6; color: var(--muted); }
  .hint a { color: var(--accent); text-decoration: none; }
  .hint a:hover { text-decoration: underline; }
  .why-panel { display: flex; flex-direction: column; gap: 14px; padding: 18px; background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); box-shadow: var(--shadow-sm); }
  .why-panel h3 { margin: 0; font-family: var(--font-display); font-size: 15px; font-weight: 700; letter-spacing: -.01em; }
  .why-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 12px; }
  .why-list li { display: flex; gap: 10px; font-size: 13.5px; line-height: 1.55; color: var(--muted); }
  .why-list li p { margin: 0; }
  .why-list strong { color: var(--text); font-weight: 600; }
  .tick { width: 20px; height: 20px; flex: none; margin-top: 1px; display: grid; place-items: center; border-radius: 6px; color: var(--green); background: var(--green-soft); }
  .tick svg { width: 12px; height: 12px; }

  /* Catalog toolbar */
  .catalog { padding-top: 20px; }
  .toolbar {
    position: sticky; top: var(--header-h); z-index: 30; padding: 11px 0;
    background: color-mix(in srgb, var(--bg) 82%, transparent);
    -webkit-backdrop-filter: blur(14px) saturate(1.3);
    backdrop-filter: blur(14px) saturate(1.3);
    border-bottom: 1px solid var(--line);
  }
  .toolbar-inner { display: flex; align-items: center; flex-wrap: wrap; gap: 11px; }
  .search-field { position: relative; flex: 1 1 250px; min-width: 200px; max-width: 380px; display: flex; align-items: center; }
  .search-field > svg { position: absolute; left: 12px; width: 16px; height: 16px; color: var(--muted); pointer-events: none; }
  .search-field input {
    width: 100%; height: 37px; padding: 0 40px 0 35px; border-radius: 10px; border: 1px solid var(--line);
    background: var(--surface); color: var(--text); font: inherit; font-size: 13.5px;
    transition: border-color .15s, box-shadow .15s;
  }
  .search-field input::placeholder { color: var(--muted); opacity: .85; }
  .search-field input:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 18%, transparent); }
  .search-field input::-webkit-search-cancel-button { -webkit-appearance: none; appearance: none; }
  .search-field kbd {
    position: absolute; right: 9px; padding: 1px 6px; border-radius: 6px; border: 1px solid var(--line); border-bottom-width: 2px;
    background: var(--surface-2); color: var(--muted); font-family: var(--font-mono); font-size: 11px; pointer-events: none;
  }
  .chips { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; padding: 1px 0; }
  .chips::-webkit-scrollbar { display: none; }
  .chip {
    display: inline-flex; align-items: center; gap: 6px; height: 31px; padding: 0 11px; border-radius: 999px;
    border: 1px solid var(--line); background: var(--surface); color: var(--text-2);
    font-size: 12.5px; font-weight: 600; white-space: nowrap; cursor: pointer; transition: all .15s;
  }
  .chip:hover { border-color: var(--line-strong); color: var(--text); }
  .chip[aria-pressed="true"] { background: var(--text); color: var(--bg); border-color: var(--text); }
  .chip-count { font-family: var(--font-mono); font-size: 11px; font-weight: 500; opacity: .62; }
  .result-count { margin-left: auto; color: var(--muted); font-size: 12.5px; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .catalog > .section { padding-top: 44px; }
  @media (max-width: 820px) {
    .toolbar { position: static; padding: 0; background: transparent; -webkit-backdrop-filter: none; backdrop-filter: none; border-bottom: 0; }
    .toolbar-inner { gap: 9px; }
    .search-field { flex: 1 1 100%; max-width: none; }
    .search-field kbd { display: none; }
    .chips { flex: 1 1 100%; order: 2; }
    .result-count { margin-left: 0; order: 3; }
    .catalog > .section { padding-top: 40px; }
  }

  /* Cards */
  .grid { display: grid; gap: 13px; grid-template-columns: repeat(auto-fill, minmax(min(100%, 292px), 1fr)); }
  .tool-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  @media (max-width: 760px) { .tool-grid { grid-template-columns: 1fr; } }
  .card {
    display: flex; flex-direction: column; gap: 10px; padding: 17px;
    background: var(--surface); border: 1px solid var(--line); border-radius: 14px; box-shadow: var(--shadow-sm);
    transition: transform .18s ease, border-color .18s ease, box-shadow .18s ease;
  }
  .card:hover { transform: translateY(-2px); border-color: color-mix(in srgb, var(--accent) 36%, var(--line)); box-shadow: var(--shadow-md); }
  .card-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 7px; }
  .card-tags { display: inline-flex; align-items: center; gap: 5px; flex-wrap: wrap; }
  .card-title { margin: 0; min-width: 0; font-size: 14px; font-weight: 600; line-height: 1.35; overflow-wrap: anywhere; }
  .card-title a { color: var(--text); text-decoration: none; }
  .card-title a:hover { color: var(--accent); }
  .card-title code { font-family: var(--font-mono); font-size: 13.5px; font-weight: 500; }
  .card-desc { flex: 1; margin: 0; color: var(--muted); font-size: 13.5px; line-height: 1.6; }
  .card-foot { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin-top: 2px; padding-top: 11px; border-top: 1px solid var(--line); }
  .foot-spacer { flex: 1; }
  .mini-link { display: inline-flex; align-items: center; gap: 4px; min-width: 0; max-width: 100%; color: var(--muted); font-size: 12px; font-weight: 500; text-decoration: none; }
  .mini-link:hover { color: var(--accent); }
  .mini-link svg { width: 12px; height: 12px; flex: none; }
  .mini-link .path { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--font-mono); font-size: 11.5px; }
  .pill { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px; border: 1px solid transparent; font-size: 11px; font-weight: 600; white-space: nowrap; }
  .pill-ver { font-family: var(--font-mono); font-weight: 500; color: var(--muted); background: var(--surface-2); border-color: var(--line); }
  .pill-primary { color: var(--accent); background: var(--accent-soft); border-color: color-mix(in srgb, var(--accent) 26%, transparent); }
  .pill-neutral { color: var(--muted); background: var(--surface-2); border-color: var(--line); }
  .pill-model { font-family: var(--font-mono); font-weight: 500; font-size: 10.5px; color: var(--cyan); background: var(--cyan-soft); border-color: color-mix(in srgb, var(--cyan) 26%, transparent); }
  .pill-warn { color: var(--amber); background: var(--amber-soft); border-color: color-mix(in srgb, var(--amber) 30%, transparent); }
  .copy-btn {
    display: inline-flex; align-items: center; gap: 6px; padding: 5px 9px; border-radius: 8px; cursor: pointer;
    border: 1px solid var(--line); background: var(--surface-2); color: var(--text-2);
    font-family: var(--font-sans); font-size: 11.5px; font-weight: 600; white-space: nowrap;
    transition: border-color .15s, color .15s, background .15s;
  }
  .copy-btn svg { width: 13px; height: 13px; }
  .copy-btn:hover { border-color: var(--line-strong); color: var(--text); }
  .copy-btn .icon-check { display: none; }
  .copy-btn.copied .icon-copy { display: none; }
  .copy-btn.copied .icon-check { display: block; }
  .copy-btn.copied { color: var(--green); background: var(--green-soft); border-color: color-mix(in srgb, var(--green) 42%, var(--line)); }

  /* Feature cards */
  .feature-card { padding: 19px; }
  .feature-card .card-head { justify-content: flex-start; gap: 10px; }
  .icon-tile { width: 36px; height: 36px; flex: none; display: grid; place-items: center; border-radius: 10px; color: var(--tone, var(--accent)); background: color-mix(in srgb, var(--tone, var(--accent)) 11%, transparent); border: 1px solid color-mix(in srgb, var(--tone, var(--accent)) 24%, transparent); }
  .icon-tile svg { width: 18px; height: 18px; }
  .feature-title { margin: 0; min-width: 0; flex: 1; font-size: 14px; font-weight: 600; overflow-wrap: anywhere; }
  .feature-title a { color: var(--text); text-decoration: none; }
  .feature-title a:hover { color: var(--accent); }
  .feature-title code { font-family: var(--font-mono); font-size: 13.5px; font-weight: 500; }

  /* Empty state */
  .empty { padding: 56px 20px 40px; text-align: center; }
  .empty-icon { width: 44px; height: 44px; margin: 0 auto 14px; display: grid; place-items: center; border-radius: 12px; color: var(--muted); background: var(--surface-2); border: 1px solid var(--line); }
  .empty-icon svg { width: 20px; height: 20px; }
  .empty h3 { margin: 0 0 6px; font-family: var(--font-display); font-size: 1.2rem; letter-spacing: -.015em; }
  .empty p { margin: 0 0 18px; color: var(--muted); font-size: 14px; }

  /* License + footer */
  .license-card { display: flex; gap: 14px; padding: 19px; background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); box-shadow: var(--shadow-sm); }
  .license-card h2 { margin: 0 0 6px; font-family: var(--font-display); font-size: 15px; font-weight: 700; letter-spacing: -.01em; }
  .license-card p { margin: 0; max-width: 72ch; font-size: 13.5px; color: var(--muted); }
  .site-footer { margin-top: 60px; border-top: 1px solid var(--line); background: var(--bg-soft); }
  .footer-inner { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 24px; padding: 32px 0 26px; }
  .footer-brand { display: flex; flex-direction: column; gap: 9px; max-width: 33em; }
  .footer-brand p { margin: 0; font-size: 13px; color: var(--muted); }
  .footer-brand code { font-size: .92em; }
  .footer-links { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 18px; }
  .footer-links a { color: var(--muted); font-size: 13.5px; font-weight: 500; text-decoration: none; }
  .footer-links a:hover { color: var(--accent); }
  .footer-base { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 10px; padding: 14px 0 28px; border-top: 1px solid var(--line); color: var(--muted); font-size: 12.5px; }

  @media (max-width: 960px) {
    .hero { padding-top: 44px; }
    .hero-grid { grid-template-columns: minmax(0, 1fr); gap: 34px; }
    .stats { margin-top: 40px; }
    .install-grid { grid-template-columns: 1fr; }
  }
  @media (max-width: 640px) {
    .wrap { padding: 0 18px; }
    .section { padding-top: 44px; }
    .section-head { gap: 11px; }
    .section-icon { width: 36px; height: 36px; border-radius: 10px; }
    .hero h1 { margin-top: 15px; }
    .card { padding: 16px; }
    .window-caption { text-align: left; }
  }
</style>
</head>
<body id="top">
<a class="skip-link" href="#main">Skip to content</a>

<header class="site-header">
  <div class="header-inner">
    <a class="brand" href="#top" aria-label="${esc(title)} home">
      <span class="brand-mark" aria-hidden="true">${icon('braces')}</span>
      <span class="brand-text">${esc(title)}</span>
    </a>
    <nav class="nav" aria-label="Sections">
      ${navLinks}
      <a href="bench/">Benchmarks</a>
    </nav>
    <div class="header-actions">
      <button type="button" class="icon-btn theme-toggle" id="theme-toggle" aria-label="Toggle color theme" title="Toggle color theme">
        ${icon('moon', 'icon-moon')}${icon('sun', 'icon-sun')}
      </button>
      <a class="icon-btn" href="${REPO}" target="_blank" rel="noopener" aria-label="Source on GitHub" title="Source on GitHub">${ghIcon}</a>
      <button type="button" class="icon-btn menu-btn" id="menu-toggle" aria-label="Open menu" aria-expanded="false" aria-controls="mobile-nav">
        ${icon('menu', 'icon-menu')}${icon('close', 'icon-close')}
      </button>
    </div>
  </div>
  <nav class="mobile-nav" id="mobile-nav" aria-label="Sections" hidden>
    ${mobileLinks}
    <a href="bench/">Benchmarks</a>
  </nav>
</header>

<main id="main">
<section class="hero">
  <div class="wrap">
    <div class="hero-grid">
      <div class="hero-copy">
        <p class="eyebrow"><span class="pulse" aria-hidden="true"></span> Built for OpenCode v2</p>
        <h1><span class="grad">${esc(title)}</span></h1>
        <p class="lead">${esc(tagline)}</p>
        <p class="hero-sub">Small, separate bricks you can read in a single sitting. No binary, no telemetry, and an install script that never rewrites your config.</p>
        <div class="actions">
          <a class="btn btn-primary" href="#install">${icon('arrowDown')} Quick start</a>
          <a class="btn btn-secondary" href="#plugins">${icon('grid')} Browse the bricks</a>
        </div>
      </div>
      <div class="hero-visual">
        <figure class="code-window">
          <figcaption class="window-bar">
            <span class="window-dots" aria-hidden="true"><i></i><i></i><i></i></span>
            <span class="window-title">opencode.jsonc</span>
            <span class="window-spacer"></span>
            ${copyBtn('Copy', { target: '#hero-code', aria: 'Copy opencode.jsonc snippet' })}
          </figcaption>
          <pre id="hero-code"><code><span class="tok-punc">{</span>
  <span class="tok-key">"plugins"</span><span class="tok-punc">:</span> <span class="tok-punc">[</span>
    <span class="tok-punc">{</span>
      <span class="tok-key">"package"</span><span class="tok-punc">:</span> <span class="tok-str">"@vasilvestre/opencode-harness"</span><span class="tok-punc">,</span>
      <span class="tok-key">"options"</span><span class="tok-punc">:</span> <span class="tok-punc">{</span> <span class="tok-key">"log"</span><span class="tok-punc">:</span> <span class="tok-bool">true</span> <span class="tok-punc">}</span>
    <span class="tok-punc">}</span>
  <span class="tok-punc">]</span>
<span class="tok-punc">}</span></code></pre>
        </figure>
        <p class="window-caption">One entry loads the thirteen current plugins through the harness.</p>
      </div>
    </div>
    <dl class="stats">
      ${stats}
    </dl>
  </div>
</section>

<section class="section" id="install">
  <div class="wrap">
    <div class="section-head">
      <span class="section-icon tone-indigo">${icon('terminal')}</span>
      <div>
        <h2>Quick start</h2>
        <p>Five ways in, each one a single command.</p>
      </div>
    </div>
    <div class="install-grid">
      <div class="install-panel">
        <div class="tabs" role="tablist" aria-label="Install methods">
          <button type="button" class="tab" role="tab" id="tab-plugin" aria-controls="panel-plugin" aria-selected="true" tabindex="0">One plugin</button>
          <button type="button" class="tab" role="tab" id="tab-agents" aria-controls="panel-agents" aria-selected="false" tabindex="-1">Agents &amp; commands</button>
          <button type="button" class="tab" role="tab" id="tab-harness" aria-controls="panel-harness" aria-selected="false" tabindex="-1">All plugins</button>
          <button type="button" class="tab" role="tab" id="tab-skills" aria-controls="panel-skills" aria-selected="false" tabindex="-1">Skills</button>
          <button type="button" class="tab" role="tab" id="tab-files" aria-controls="panel-files" aria-selected="false" tabindex="-1">Plain files</button>
        </div>
        <div class="tab-panels">
          <div class="tab-panel" role="tabpanel" id="panel-plugin" aria-labelledby="tab-plugin">
            <div class="command-block">
              <pre id="cmd-plugin"><code>opencode plugin add @vasilvestre/opencode-plain-style</code></pre>
              ${copyBtn('Copy', { target: '#cmd-plugin', aria: 'Copy one plugin install command' })}
            </div>
            <p class="hint">Run it once per package, or list the package names in the <code>plugins</code> array of <code>opencode.jsonc</code>. Every plugin on this page installs the same way.</p>
          </div>
          <div class="tab-panel" role="tabpanel" id="panel-agents" aria-labelledby="tab-agents" hidden>
            <div class="command-block">
              <pre id="cmd-agents"><code>opencode plugin add @vasilvestre/opencode-agents</code></pre>
              ${copyBtn('Copy', { target: '#cmd-agents', aria: 'Copy agents and commands install command' })}
            </div>
            <p class="hint">Registers the ${agents.length} agents and ${commands.length} commands from one package, without copying files. Do not mix it with copied Markdown files.</p>
          </div>
          <div class="tab-panel" role="tabpanel" id="panel-harness" aria-labelledby="tab-harness" hidden>
            <div class="command-block">
              <pre id="cmd-harness"><code>opencode plugin add @vasilvestre/opencode-harness</code></pre>
              ${copyBtn('Copy', { target: '#cmd-harness', aria: 'Copy harness install command' })}
            </div>
            <p class="hint">The harness loads the thirteen current plugins with one entry. Remove the individual plugin lines first, because loading a plugin twice mounts its hooks twice.</p>
          </div>
          <div class="tab-panel" role="tabpanel" id="panel-skills" aria-labelledby="tab-skills" hidden>
            <div class="command-block">
              <pre id="cmd-skills"><code>npx skills add vasilvestre/not-oh-my-opencode -g -a opencode --skill "*"</code></pre>
              ${copyBtn('Copy', { target: '#cmd-skills', aria: 'Copy skills install command' })}
            </div>
            <p class="hint">Installs the ${skills.length} skills through the <a href="https://skills.sh/vasilvestre/not-oh-my-opencode" target="_blank" rel="noopener">skills.sh</a> CLI, which also serves Claude Code, Codex and other agents.</p>
          </div>
          <div class="tab-panel" role="tabpanel" id="panel-files" aria-labelledby="tab-files" hidden>
            <div class="command-block">
              <pre id="cmd-files"><code>git clone https://github.com/vasilvestre/not-oh-my-opencode.git</code></pre>
              ${copyBtn('Copy', { target: '#cmd-files', aria: 'Copy clone command' })}
            </div>
            <p class="hint">Instructions and skills are Markdown files, not packages. Agents and commands are Markdown too, and also install as the <code>@vasilvestre/opencode-agents</code> plugin above. <code>node install.mjs --dry-run</code> shows what it would link into your OpenCode config; it never edits <code>opencode.jsonc</code>.</p>
          </div>
        </div>
      </div>
      <aside class="why-panel" aria-label="Design principles">
        <h3>Why this shape</h3>
        <ul class="why-list">
          <li><span class="tick" aria-hidden="true">${icon('tick')}</span><p><strong>Small bricks.</strong> Every plugin is one readable npm package with its own repository and release.</p></li>
          <li><span class="tick" aria-hidden="true">${icon('tick')}</span><p><strong>No surprises.</strong> No binary, no telemetry, and an install script that never edits your config.</p></li>
          <li><span class="tick" aria-hidden="true">${icon('tick')}</span><p><strong>Plain files.</strong> Agents, commands, instructions and skills stay Markdown you can copy, read and edit. Agents and commands also install as one plugin.</p></li>
        </ul>
      </aside>
    </div>
  </div>
</section>

<div class="catalog" id="catalog">
  <div class="toolbar">
    <div class="wrap toolbar-inner">
      <label class="search-field">
        ${icon('search')}
        <input id="search" type="search" placeholder="Search ${total} bricks..." autocomplete="off" spellcheck="false" aria-label="Search plugins, agents, commands, skills and instructions">
        <kbd>/</kbd>
      </label>
      <div class="chips" role="group" aria-label="Filter by kind">
        ${chips}
      </div>
      <span class="result-count" id="result-count" role="status" aria-live="polite">${total} items</span>
    </div>
  </div>

  ${pluginSection}

  ${toolsSection}

  ${agentSection}

  ${commandSection}

  ${skillSection}

  ${instructionSection}

  <div class="wrap">
    <div class="empty" id="empty" hidden>
      <div class="empty-icon">${icon('search')}</div>
      <h3>No brick matches &ldquo;<span id="empty-q"></span>&rdquo;</h3>
      <p>Try another word, or show everything again.</p>
      <button type="button" class="btn btn-secondary" id="clear-filters">Clear filters</button>
    </div>
  </div>
</div>

<section class="section" id="license">
  <div class="wrap">
    <div class="license-card">
      <span class="section-icon tone-rose">${icon('shield')}</span>
      <div>
        <h2>License</h2>
        <p>The harness is MIT. The skills are not all MIT: five of them are modified copies under the upstream Sustainable Use License, and <code>ast-grep</code> is MIT. Each skill directory carries its own license text.</p>
      </div>
    </div>
  </div>
</section>
</main>

<footer class="site-footer">
  <div class="wrap">
    <div class="footer-inner">
      <div class="footer-brand">
        <a class="brand" href="#top" aria-label="${esc(title)} home">
          <span class="brand-mark" aria-hidden="true">${icon('braces')}</span>
          <span>${esc(title)}</span>
        </a>
        <p>Generated from the repository by <code>site/build.mjs</code>, so the page never drifts from what ships.</p>
      </div>
      <nav class="footer-links" aria-label="Links">
        <a href="${REPO}" target="_blank" rel="noopener">GitHub</a>
        <a href="${REPO}/blob/main/README.md" target="_blank" rel="noopener">README</a>
        <a href="https://skills.sh/vasilvestre/not-oh-my-opencode" target="_blank" rel="noopener">skills.sh</a>
        <a href="https://vasilvestre.dev/legal" target="_blank" rel="noopener">Privacy</a>
        <a href="${REPO}/tree/main/plugins" target="_blank" rel="noopener">Plugins on GitHub</a>
      </nav>
    </div>
    <div class="footer-base">
      <span>Harness under MIT. Skills carry their own licenses.</span>
      <span>Built for OpenCode v2.</span>
    </div>
  </div>
</footer>

<div id="live" class="visually-hidden" aria-live="polite" aria-atomic="true" style="position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0"></div>

<script>
(function () {
  var root = document.documentElement;
  var metaTheme = document.getElementById('meta-theme');
  var themeBtn = document.getElementById('theme-toggle');

  function setTheme(theme) {
    root.dataset.theme = theme;
    if (metaTheme) metaTheme.setAttribute('content', theme === 'dark' ? '#07090e' : '#f8f9fc');
    if (themeBtn) {
      var label = theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
      themeBtn.setAttribute('aria-label', label);
      themeBtn.setAttribute('title', label);
    }
  }

  setTheme(root.dataset.theme === 'dark' ? 'dark' : 'light');

  if (themeBtn) {
    themeBtn.addEventListener('click', function () {
      var next = root.dataset.theme === 'dark' ? 'light' : 'dark';
      setTheme(next);
      try { localStorage.setItem('theme', next); } catch (e) {}
    });
  }

  var menuBtn = document.getElementById('menu-toggle');
  var mobileNav = document.getElementById('mobile-nav');
  if (menuBtn && mobileNav) {
    var setMenu = function (open) {
      mobileNav.hidden = !open;
      menuBtn.setAttribute('aria-expanded', String(open));
      menuBtn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    };
    menuBtn.addEventListener('click', function () { setMenu(mobileNav.hidden); });
    mobileNav.addEventListener('click', function (e) { if (e.target.closest('a')) setMenu(false); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !mobileNav.hidden) { setMenu(false); menuBtn.focus(); }
    });
    if (window.matchMedia) {
      var mq = window.matchMedia('(min-width: 961px)');
      if (mq.addEventListener) mq.addEventListener('change', function (e) { if (e.matches) setMenu(false); });
    }
  }

  var navLinks = Array.prototype.slice.call(document.querySelectorAll('[data-nav-link]'));
  if ('IntersectionObserver' in window && navLinks.length) {
    var byId = {};
    navLinks.forEach(function (a) { byId[a.getAttribute('href').slice(1)] = a; });
    var observed = Object.keys(byId).map(function (id) { return document.getElementById(id); }).filter(Boolean);
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        navLinks.forEach(function (a) { a.removeAttribute('aria-current'); });
        var active = byId[entry.target.id];
        if (active) active.setAttribute('aria-current', 'true');
      });
    }, { rootMargin: '-30% 0px -60% 0px', threshold: 0 });
    observed.forEach(function (s) { io.observe(s); });
  }

  var live = document.getElementById('live');
  var liveTimer;
  function announce(msg) {
    if (!live) return;
    live.textContent = '';
    clearTimeout(liveTimer);
    liveTimer = setTimeout(function () { live.textContent = msg; }, 30);
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  }
  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) {}
    ta.remove();
    return ok;
  }

  document.addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-copy], button[data-copy-target]');
    if (!btn) return;
    var text = btn.dataset.copy;
    if (text == null && btn.dataset.copyTarget) {
      var source = document.querySelector(btn.dataset.copyTarget);
      text = source ? source.textContent : '';
    }
    copyText(text || '').then(function (ok) {
      if (!ok) { announce('Copy failed'); return; }
      btn.classList.add('copied');
      var label = btn.querySelector('.copy-text');
      var prev = label ? label.textContent : null;
      if (label) label.textContent = 'Copied';
      announce('Copied to clipboard');
      clearTimeout(btn._copyTimer);
      btn._copyTimer = setTimeout(function () {
        btn.classList.remove('copied');
        if (label && prev != null) label.textContent = prev;
      }, 1600);
    });
  });

  var tablist = document.querySelector('[role="tablist"]');
  if (tablist) {
    var tabs = Array.prototype.slice.call(tablist.querySelectorAll('[role="tab"]'));
    var select = function (tab, focus) {
      tabs.forEach(function (t) {
        var on = t === tab;
        t.setAttribute('aria-selected', String(on));
        t.tabIndex = on ? 0 : -1;
        var panel = document.getElementById(t.getAttribute('aria-controls'));
        if (panel) panel.hidden = !on;
      });
      if (focus) tab.focus();
    };
    tabs.forEach(function (tab, index) {
      tab.addEventListener('click', function () { select(tab); });
      tab.addEventListener('keydown', function (e) {
        var next = null;
        if (e.key === 'ArrowRight') next = (index + 1) % tabs.length;
        if (e.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
        if (e.key === 'Home') next = 0;
        if (e.key === 'End') next = tabs.length - 1;
        if (next == null) return;
        e.preventDefault();
        select(tabs[next], true);
      });
    });
    var initial = tabs.filter(function (t) { return t.getAttribute('aria-selected') === 'true'; })[0] || tabs[0];
    select(initial);
  }

  var search = document.getElementById('search');
  var chips = Array.prototype.slice.call(document.querySelectorAll('[data-filter]'));
  var cards = Array.prototype.slice.call(document.querySelectorAll('[data-card]'));
  var sections = Array.prototype.slice.call(document.querySelectorAll('[data-section]'));
  var empty = document.getElementById('empty');
  var emptyQ = document.getElementById('empty-q');
  var resultCount = document.getElementById('result-count');
  var clearBtn = document.getElementById('clear-filters');
  var filter = 'all';
  var totalCards = cards.length;

  function syncChips() {
    chips.forEach(function (chip) {
      chip.setAttribute('aria-pressed', String(chip.dataset.filter === filter));
    });
  }

  function apply() {
    var q = search ? search.value.trim().toLowerCase() : '';
    var terms = q.split(/\\s+/).filter(Boolean);
    var shown = 0;
    var byKind = {};
    var matched = {};
    cards.forEach(function (card) {
      var kind = card.dataset.kind;
      var hay = card.dataset.search || '';
      var okText = terms.every(function (t) { return hay.indexOf(t) !== -1; });
      if (okText) matched[kind] = (matched[kind] || 0) + 1;
      var show = (filter === 'all' || filter === kind) && okText;
      card.hidden = !show;
      if (show) {
        shown++;
        byKind[kind] = (byKind[kind] || 0) + 1;
      }
    });
    sections.forEach(function (sec) {
      var n = byKind[sec.dataset.section] || 0;
      var count = sec.querySelector('[data-count]');
      if (count) count.textContent = String(n);
      sec.hidden = n === 0;
    });
    chips.forEach(function (chip) {
      var f = chip.dataset.filter;
      var n = f === 'all'
        ? Object.keys(matched).reduce(function (sum, k) { return sum + matched[k]; }, 0)
        : (matched[f] || 0);
      var count = chip.querySelector('[data-chip-count]');
      if (count) count.textContent = String(n);
    });
    if (empty) empty.hidden = shown > 0;
    if (emptyQ) emptyQ.textContent = q;
    if (resultCount) {
      resultCount.textContent = (shown === totalCards && filter === 'all' && !q)
        ? totalCards + ' items'
        : shown + ' of ' + totalCards;
    }
  }

  function resetFilters() {
    filter = 'all';
    if (search) search.value = '';
    syncChips();
    apply();
  }

  chips.forEach(function (chip) {
    chip.addEventListener('click', function () {
      filter = chip.dataset.filter;
      syncChips();
      apply();
    });
  });

  if (search) {
    search.addEventListener('input', apply);
    search.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (search.value) { search.value = ''; apply(); }
        else search.blur();
      }
    });
  }

  if (clearBtn) {
    clearBtn.addEventListener('click', function () {
      resetFilters();
      if (search) search.focus();
    });
  }

  document.addEventListener('click', function (e) {
    var link = e.target.closest('a[href^="#"]');
    if (!link) return;
    var id = link.getAttribute('href').slice(1);
    var target = id && document.getElementById(id);
    if (target && target.hidden) {
      resetFilters();
    }
  });

  document.addEventListener('keydown', function (e) {
    if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
    var el = document.activeElement;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
    if (!search) return;
    e.preventDefault();
    search.focus();
  });

  apply();
})();
</script>
</body>
</html>
`

fs.mkdirSync(OUT, { recursive: true })
fs.writeFileSync(path.join(OUT, 'index.html'), html)
fs.writeFileSync(path.join(OUT, '.nojekyll'), '')
const benchFiles = writeSite(path.join(OUT, 'bench'))
console.log(
  `site: ${skills.length} skills, ${agents.length} agents, ${commands.length} commands, ${instructions.length} instructions, ${plugins.length} plugins, harness ${harness ? harness.version : 'none'}, app ${app ? app.version : 'none'} -> site/dist/index.html, ${benchFiles} benchmark files -> site/dist/bench/`,
)
