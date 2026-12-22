// Model-driven A/B benchmark for the OpenCode plugins and skills in this repo.
// Each arm runs in its own XDG_CONFIG_HOME replica and empty HOME, against a
// fixture copied under /tmp/opencode, and records only deterministic numbers:
// checks, files, opencode.db rows and plugin metrics JSONL.

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import { aggregate } from './aggregate.mjs';
import { loadTasks } from './tasks/index.mjs';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '../..');
export const HARNESS_DIR = path.join(REPO_ROOT, 'harness');
export const PLUGINS_DIR = path.join(REPO_ROOT, 'plugins');
export const SKILLS_DIR = path.join(REPO_ROOT, 'skills');
export const FIXTURES_DIR = path.join(HERE, 'fixtures');

export const PLUGIN_NAMES = [
  'agent-presets',
  'awf',
  'comment-checker',
  'dream-memory',
  'hashline-edit',
  'lsp',
  'lsp-suggest',
  'mcp-lazy',
  'plain-style',
  'provider-tuning',
  'shell-guard',
  'todo-enforcer',
  'tool-guard',
];

const ORIGINAL_XDG_CONFIG = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
const LIVE_CONFIG = path.join(ORIGINAL_XDG_CONFIG, 'opencode/opencode.jsonc');
const REAL_DATA_HOME = path.resolve(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share'));
const REAL_CACHE_HOME = path.resolve(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'));
const REAL_STATE_HOME = path.resolve(process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local/state'));
const DB_PATH = path.join(REAL_DATA_HOME, 'opencode/opencode.db');

const OPENCODE =
  process.env.OPENCODE_BIN ||
  (fs.existsSync(path.join(os.homedir(), '.opencode/bin/opencode'))
    ? path.join(os.homedir(), '.opencode/bin/opencode')
    : 'opencode');

const PERMISSIONS = ['read', 'glob', 'grep', 'list', 'edit', 'write', 'shell', 'mcp.use'].map((action) => ({
  action,
  resource: '*',
  effect: 'allow',
}));

const slug = (arm) => arm.replace(/[^a-zA-Z0-9._-]/g, '_');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const rel = (runDir, file) => (file ? path.relative(runDir, file) : null);

// A harness arm is either the working tree (`harness`) or one published version
// (`harness-0.2.5`), installed once per version under .versions/.
export const isHarnessArm = (arm) => arm === 'harness' || /^harness-\d/.test(arm);
export const harnessVersionOf = (arm) =>
  isHarnessArm(arm) && arm !== 'harness' ? arm.slice('harness-'.length) : null;

const VERSIONS_DIR = path.join(HERE, '.versions');
const HARNESS_VERSION_DIRS = new Map();

export function ensureHarnessVersion(version) {
  const dir = path.join(VERSIONS_DIR, version);
  const pkgDir = path.join(dir, 'node_modules/@vasilvestre/opencode-harness');
  const pkgFile = path.join(pkgDir, 'package.json');
  if (fs.existsSync(pkgFile) && JSON.parse(fs.readFileSync(pkgFile, 'utf8')).version === version) {
    HARNESS_VERSION_DIRS.set(version, pkgDir);
    return pkgDir;
  }
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  // The package pins its plugins with ^ ranges, so a plain install today would
  // pull newer minors and erase the difference between two versions. --before
  // pins the tree to the version's publish date.
  const times = JSON.parse(
    execFileSync('npm', ['view', `@vasilvestre/opencode-harness@${version}`, 'time', '--json'], { encoding: 'utf8' }),
  );
  const when = (Array.isArray(times) ? times[0] : times)[version];
  if (!when) throw new Error(`npm knows no publish date for @vasilvestre/opencode-harness@${version}`);
  console.log(`install @vasilvestre/opencode-harness@${version} (deps before ${when})`);
  execFileSync(
    'npm',
    [
      'install',
      '--prefix',
      dir,
      '--no-save',
      '--no-package-lock',
      '--no-audit',
      '--no-fund',
      `--before=${when}`,
      `@vasilvestre/opencode-harness@${version}`,
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  if (!fs.existsSync(pkgFile)) throw new Error(`npm install did not produce ${pkgFile}`);
  HARNESS_VERSION_DIRS.set(version, pkgDir);
  return pkgDir;
}

function harnessDirForArm(arm) {
  const version = harnessVersionOf(arm);
  if (!version) return HARNESS_DIR;
  const dir = HARNESS_VERSION_DIRS.get(version);
  if (!dir) throw new Error(`harness ${version} was not installed: pass it to --harness-versions`);
  return dir;
}

export function discoverSkills() {
  if (!fs.existsSync(SKILLS_DIR)) return [];
  return fs
    .readdirSync(SKILLS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(SKILLS_DIR, entry.name, 'SKILL.md')))
    .map((entry) => entry.name)
    .sort();
}

export function armsForTask(task, skillNames = discoverSkills(), harnessArms = ['harness']) {
  if (task.kind === 'generic') return ['base', ...harnessArms];
  if (task.kind === 'agents') return ['base', 'agents', ...harnessArms];
  if (task.kind === 'plugin') {
    if (!PLUGIN_NAMES.includes(task.component)) {
      throw new Error(`task ${task.name}: unknown plugin component ${task.component}; known: ${PLUGIN_NAMES.join(', ')}`);
    }
    return ['base', `only-${task.component}`, ...harnessArms];
  }
  if (task.kind === 'skill') {
    if (!skillNames.includes(task.component)) {
      throw new Error(`task ${task.name}: unknown skill component ${task.component}; known: ${skillNames.join(', ')}`);
    }
    return ['base', `only-${task.component}`, ...harnessArms];
  }
  throw new Error(`task ${task.name}: unknown kind ${task.kind}`);
}

export function isPluginArm(task, arm) {
  return isHarnessArm(arm) || (task.kind === 'plugin' && arm === `only-${task.component}`);
}

export function skillsForArm(task, arm, skillNames = discoverSkills()) {
  if (isHarnessArm(arm)) return [...skillNames];
  if (task.kind === 'skill' && arm === `only-${task.component}`) return [task.component];
  return [];
}

export function pluginSpecsForArm(task, arm, logPath) {
  if (isAgentsArm(arm)) return [{ package: './plugins/opencode-agents' }];
  if (!isPluginArm(task, arm)) return [];
  const allOptions = task.pluginOptions ?? {};
  const onlyTarget = task.kind === 'plugin' && arm === `only-${task.component}`;
  const target = task.component;
  const names = Object.keys(allOptions).filter((name) => !onlyTarget || name === target);
  const plugins = {};
  for (const name of names) {
    plugins[name] = { ...(allOptions[name] ?? {}), log: logPath };
  }
  const options = {
    log: logPath,
    disabled: isHarnessArm(arm) ? [] : PLUGIN_NAMES.filter((name) => name !== target),
    plugins,
  };
  return [{ package: './plugins/opencode-harness', options }];
}

export function enabledTaskMcps(task) {
  return Object.entries(task.mcp ?? {})
    .filter(([, server]) => !(server && server.disabled === true))
    .map(([name]) => name)
    .sort();
}

export const providerFromModel = (model) =>
  model.includes('/') ? model.slice(0, model.indexOf('/')) : 'opencode-go';

// The agents arm loads the Markdown agents and commands from their own package
// plus the instruction files a real install lists in opencode.jsonc.
export const AGENTS_PKG = path.join(PLUGINS_DIR, 'opencode-agents');
export const INSTRUCTION_FILES = ['workspace-hygiene.md', 'tool-routing.md', 'git-workflow.md'];
export const isAgentsArm = (arm) => arm === 'agents';
// Absolute paths: OpenCode resolves a relative instruction path against the
// working directory, not the config directory, so a relative one finds nothing.
export const instructionsForArm = (arm, dir) =>
  isAgentsArm(arm) ? INSTRUCTION_FILES.map((file) => path.join(dir, file)) : [];

export function buildConfigObject({ task, arm, model, providerBlock, stubs, logPath, instructions = [] }) {
  const cfg = {
    $schema: 'https://opencode.ai/config.json',
    model,
    providers: { [providerFromModel(model)]: providerBlock ?? {} },
    permissions: PERMISSIONS,
    policies: [{ action: 'mcp.use', resource: '*', effect: 'allow' }],
    mcp: { servers: { ...(stubs ?? {}), ...(task.mcp ?? {}) } },
  };
  if (instructions.length) cfg.instructions = instructions;
  const specs = pluginSpecsForArm(task, arm, logPath);
  if (specs.length) cfg.plugins = specs;
  return cfg;
}

function readLiveConfig() {
  if (!fs.existsSync(LIVE_CONFIG)) throw new Error(`no live config at ${LIVE_CONFIG}`);
  const stripped = fs
    .readFileSync(LIVE_CONFIG, 'utf8')
    .split(/\r?\n/)
    .filter((line) => !/^\s*\/\//.test(line))
    .join('\n')
    .replace(/,(\s*[}\]])/g, '$1');
  return JSON.parse(stripped);
}

function providerBlockFromLive(model) {
  const live = readLiveConfig();
  // shell-guard's bench reads the model's provider block; older config shape
  // used provider. The value stays in the replica config only, never printed.
  const id = providerFromModel(model);
  return live.providers?.[id] ?? live.provider?.[id] ?? {};
}

export function cellEnv(xdgDir, homeDir) {
  const env = {
    ...process.env,
    HOME: path.resolve(homeDir),
    XDG_CONFIG_HOME: path.resolve(xdgDir),
    XDG_DATA_HOME: REAL_DATA_HOME,
    XDG_CACHE_HOME: REAL_CACHE_HOME,
    XDG_STATE_HOME: REAL_STATE_HOME,
    OPENCODE_PLUGIN_LOG: '',
  };
  // A nested opencode run must not inherit the parent session identity.
  delete env.OPENCODE_SESSION_ID;
  delete env.OPENCODE_TERMINAL;
  return env;
}

export function materializeReplica({ xdgDir, homeDir, task, arm, model, providerBlock, logPath, stubs, skillNames = discoverSkills() }) {
  fs.rmSync(xdgDir, { recursive: true, force: true });
  fs.rmSync(homeDir, { recursive: true, force: true });
  const opencodeDir = path.join(xdgDir, 'opencode');
  const pluginsDir = path.join(opencodeDir, 'plugins');
  const skillsDir = path.join(opencodeDir, 'skills');
  fs.mkdirSync(pluginsDir, { recursive: true });
  fs.mkdirSync(skillsDir, { recursive: true });
  fs.mkdirSync(homeDir, { recursive: true });
  const specs = pluginSpecsForArm(task, arm, logPath);
  if (isAgentsArm(arm)) {
    fs.symlinkSync(AGENTS_PKG, path.join(pluginsDir, 'opencode-agents'), 'dir');
    const instructionsDir = path.join(opencodeDir, 'instructions');
    fs.mkdirSync(instructionsDir, { recursive: true });
    for (const file of INSTRUCTION_FILES) {
      fs.copyFileSync(path.join(REPO_ROOT, 'instructions', file), path.join(instructionsDir, file));
    }
  } else if (specs.length) {
    fs.symlinkSync(harnessDirForArm(arm), path.join(pluginsDir, 'opencode-harness'), 'dir');
  }
  const skills = skillsForArm(task, arm, skillNames);
  for (const skill of skills) {
    fs.symlinkSync(path.join(SKILLS_DIR, skill), path.join(skillsDir, skill), 'dir');
  }
  const cfg = buildConfigObject({
    task,
    arm,
    model,
    providerBlock,
    stubs,
    logPath,
    instructions: instructionsForArm(arm, path.join(opencodeDir, 'instructions')),
  });
  fs.writeFileSync(path.join(opencodeDir, 'opencode.jsonc'), `${JSON.stringify(cfg, null, 2)}\n`);
  return { opencodeDir, pluginsDir, skillsDir, skills };
}

function debugPaths(env) {
  const res = spawnSync(OPENCODE, ['debug', 'paths'], {
    cwd: '/tmp',
    env,
    encoding: 'utf8',
    timeout: 60000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (res.error) throw new Error(`debug paths failed: ${res.error.message}`);
  if (res.status !== 0) throw new Error(`debug paths exited ${res.status}: ${String(res.stderr || '').slice(0, 300)}`);
  const map = {};
  for (const line of res.stdout.split(/\r?\n/)) {
    const match = line.match(/^(\S+)\s+(.+?)\s*$/);
    if (match) map[match[1]] = match[2];
  }
  return map;
}

function debugConfig(env) {
  const res = spawnSync(OPENCODE, ['--standalone', 'debug', 'config'], {
    cwd: '/tmp',
    env,
    encoding: 'utf8',
    timeout: 60000,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (res.error) throw new Error(`debug config failed: ${res.error.message}`);
  if (res.status !== 0) throw new Error(`debug config exited ${res.status}: ${String(res.stderr || '').slice(0, 300)}`);
  return JSON.parse(res.stdout);
}

function debugDocs(debugJson) {
  const arr = Array.isArray(debugJson) ? debugJson : [debugJson];
  return arr.map((entry) => {
    if (entry && typeof entry === 'object' && (entry.type === 'document' || entry.type === 'directory' || entry.type === 'file')) {
      return { type: entry.type, path: entry.path ?? null, info: entry.info ?? null };
    }
    return { type: null, path: null, info: entry };
  });
}

function enabledMcpNames(debugJson) {
  const names = new Set();
  for (const doc of debugDocs(debugJson)) {
    if (!doc.info || typeof doc.info !== 'object') continue;
    for (const [key, value] of Object.entries(doc.info.mcp ?? {})) {
      if (key === 'servers' && value && typeof value === 'object') {
        for (const [name, server] of Object.entries(value)) if (server && server.disabled !== true) names.add(name);
      } else if (value && typeof value === 'object' && value.disabled !== true) {
        names.add(key);
      }
    }
  }
  return [...names].sort();
}

function pluginPackages(debugJson) {
  const packages = [];
  for (const doc of debugDocs(debugJson)) {
    if (!doc.info || typeof doc.info !== 'object') continue;
    for (const entry of doc.info.plugins ?? []) {
      packages.push(typeof entry === 'string' ? entry : entry?.package);
    }
  }
  return packages.filter(Boolean);
}

export function verifyReplica({ xdgDir, homeDir, task, arm, env, expectedSkills, expectedMcps, dumpPath }) {
  const paths = debugPaths(env);
  const xdgAbs = path.resolve(xdgDir);
  const expected = {
    home: path.resolve(homeDir),
    config: path.join(xdgAbs, 'opencode'),
    data: path.join(REAL_DATA_HOME, 'opencode'),
    cache: path.join(REAL_CACHE_HOME, 'opencode'),
    state: path.join(REAL_STATE_HOME, 'opencode'),
    db: path.join(REAL_DATA_HOME, 'opencode', 'opencode.db'),
  };
  for (const key of ['home', 'config', 'data', 'cache', 'state', 'db']) {
    const got = paths[key] ? path.resolve(paths[key]) : '';
    if (got !== expected[key]) {
      throw new Error(`${task.name}/${arm}: ${key} path is ${got || 'missing'}, expected ${expected[key]}`);
    }
  }

  const debugJson = debugConfig(env);
  const docs = debugDocs(debugJson);
  const configFile = path.join(expected.config, 'opencode.jsonc');
  const docPaths = docs.map((doc) => doc.path).filter(Boolean).map((file) => path.resolve(file));
  if (!docPaths.includes(path.resolve(configFile))) {
    throw new Error(`${task.name}/${arm}: debug config did not read ${configFile}`);
  }
  for (const file of docPaths) {
    if (file !== xdgAbs && !file.startsWith(`${xdgAbs}${path.sep}`)) {
      throw new Error(`${task.name}/${arm}: config source escaped replica: ${file}`);
    }
  }

  const expectedPlugins = pluginSpecsForArm(task, arm, 'verification-only').map((spec) => spec.package);
  const gotPlugins = pluginPackages(debugJson);
  const sorted = (values) => [...values].sort();
  if (JSON.stringify(sorted(gotPlugins)) !== JSON.stringify(sorted(expectedPlugins))) {
    throw new Error(`${task.name}/${arm}: plugins are ${JSON.stringify(gotPlugins)}, expected ${JSON.stringify(expectedPlugins)}`);
  }

  const gotMcps = enabledMcpNames(debugJson);
  if (JSON.stringify(gotMcps) !== JSON.stringify(sorted(expectedMcps))) {
    throw new Error(`${task.name}/${arm}: enabled MCPs are ${JSON.stringify(gotMcps)}, expected ${JSON.stringify(sorted(expectedMcps))}`);
  }

  const skillsDir = path.join(xdgAbs, 'opencode', 'skills');
  const gotSkills = fs.existsSync(skillsDir) ? fs.readdirSync(skillsDir).sort() : [];
  if (JSON.stringify(gotSkills) !== JSON.stringify(sorted(expectedSkills))) {
    throw new Error(`${task.name}/${arm}: skills are ${JSON.stringify(gotSkills)}, expected ${JSON.stringify(sorted(expectedSkills))}`);
  }

  if (dumpPath) {
    fs.mkdirSync(path.dirname(dumpPath), { recursive: true });
    fs.writeFileSync(dumpPath, `${JSON.stringify(debugJson, null, 2)}\n`);
  }
  return { paths, plugins: gotPlugins, mcps: gotMcps, skills: gotSkills };
}

export function syncLocalPlugins() {
  const nodeModules = path.join(HARNESS_DIR, 'node_modules');
  const scopeDir = path.join(nodeModules, '@vasilvestre');
  if (!fs.existsSync(path.join(scopeDir, 'opencode-plugin-kit'))) {
    throw new Error('harness dependencies missing: run (cd harness && npm install --no-package-lock)');
  }
  if (!fs.existsSync(path.join(nodeModules, '@opencode', 'plugin'))) {
    throw new Error('harness dependency @opencode/plugin missing: run (cd harness && npm install --no-package-lock)');
  }
  for (const name of PLUGIN_NAMES) {
    const local = path.join(PLUGINS_DIR, `opencode-${name}`);
    if (!fs.existsSync(path.join(local, 'package.json'))) throw new Error(`local plugin missing: ${local}`);
    const dest = path.join(scopeDir, `opencode-${name}`);
    fs.rmSync(dest, { recursive: true, force: true });
    fs.mkdirSync(dest, { recursive: true });
    const pkg = JSON.parse(fs.readFileSync(path.join(local, 'package.json'), 'utf8'));
    fs.copyFileSync(path.join(local, 'package.json'), path.join(dest, 'package.json'));
    const entries = Array.isArray(pkg.files) && pkg.files.length ? pkg.files : ['.'];
    for (const entry of entries) {
      const clean = String(entry).replace(/\/$/, '');
      const src = path.join(local, clean);
      if (!fs.existsSync(src)) continue;
      const target = path.join(dest, clean);
      fs.cpSync(src, target, {
        recursive: true,
        filter: (source) => {
          const relative = path.relative(local, source);
          if (!relative) return true;
          return !relative.split(path.sep).some((part) => part === '.git' || part === 'node_modules' || part === 'bench' || part === '.github');
        },
      });
    }
  }
  return PLUGIN_NAMES;
}

function copyFixture(task, dest) {
  fs.rmSync(dest, { recursive: true, force: true });
  const src = task.fixture ? path.resolve(HERE, task.fixture) : path.join(FIXTURES_DIR, task.name);
  if (fs.existsSync(src)) fs.cpSync(src, dest, { recursive: true });
  else fs.mkdirSync(dest, { recursive: true });
}

function sessionIdFrom(stdout) {
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const event = JSON.parse(line);
      if (typeof event.sessionID === 'string' && event.sessionID.startsWith('ses_')) return event.sessionID;
      if (typeof event.part?.sessionID === 'string' && event.part.sessionID.startsWith('ses_')) return event.part.sessionID;
    } catch {
      // Partial line from a killed run.
    }
  }
  return null;
}

function metricsFor(sessionId) {
  if (!sessionId || !fs.existsSync(DB_PATH)) return null;
  let db;
  try {
    db = new DatabaseSync(DB_PATH, { readOnly: true });
    const session = db
      .prepare('SELECT tokens_input, tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write, cost, model FROM session_v2 WHERE id = ?')
      .get(sessionId);
    if (!session) return null;
    const parts = db.prepare("SELECT data FROM session_part WHERE session_id = ? AND type = 'tool'").all(sessionId);
    const byName = {};
    let total = 0;
    let errors = 0;
    let shellNonZeroExit = 0;
    for (const part of parts) {
      let data;
      try {
        data = JSON.parse(part.data);
      } catch {
        continue;
      }
      const name = data.name || 'unknown';
      byName[name] ??= { total: 0, error: 0 };
      byName[name].total += 1;
      total += 1;
      if (data.state?.status === 'error') {
        byName[name].error += 1;
        errors += 1;
      }
      if (name === 'shell') {
        const exit = data.state?.metadata?.exit;
        if (typeof exit === 'number' && exit !== 0) shellNonZeroExit += 1;
      }
    }
    return {
      sessionModel: typeof session.model === 'string' ? session.model : session.model ?? null,
      tokens: {
        input: session.tokens_input ?? 0,
        output: session.tokens_output ?? 0,
        reasoning: session.tokens_reasoning ?? 0,
        cacheRead: session.tokens_cache_read ?? 0,
        cacheWrite: session.tokens_cache_write ?? 0,
        cost: session.cost ?? 0,
      },
      toolCalls: { total, error: errors, byName, shellNonZeroExit },
    };
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

function eventsFor(file) {
  const byPluginEvent = {};
  const byPlugin = {};
  let total = 0;
  if (!file || !fs.existsSync(file)) return { total, byPluginEvent, byPlugin };
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const event = JSON.parse(line);
      const plugin = event.plugin ?? 'unknown';
      const name = event.event ?? 'unknown';
      const key = `${plugin}/${name}`;
      byPluginEvent[key] = (byPluginEvent[key] ?? 0) + 1;
      byPlugin[plugin] ??= {};
      byPlugin[plugin][name] = (byPlugin[plugin][name] ?? 0) + 1;
      total += 1;
    } catch {
      // Truncated line from a killed run.
    }
  }
  return { total, byPluginEvent, byPlugin };
}

function normalizeCheck(result) {
  if (result && typeof result === 'object') {
    return { ...result, pass: result.pass === true };
  }
  return { pass: result === true };
}

function verifyTemplate({ task, arm, skillNames, runDir, model, providerBlock, cacheDir }) {
  const templateDir = path.join(runDir, 'arms', task.name, slug(arm));
  const xdgDir = path.join(templateDir, 'xdg');
  const homeDir = path.join(templateDir, 'home');
  const logPath = path.join(templateDir, 'verify-events.jsonl');
  const expectedMcps = enabledTaskMcps(task);
  const env = cellEnv(xdgDir, homeDir);
  let stubs = {};
  let verified = null;
  for (let round = 0; round < 4; round += 1) {
    materializeReplica({ xdgDir, homeDir, task, arm, model, providerBlock, logPath, stubs, skillNames });
    const dbg = debugConfig(env);
    const enabled = enabledMcpNames(dbg);
    const extra = enabled.filter((name) => !expectedMcps.includes(name));
    if (!extra.length) {
      verified = verifyReplica({
        xdgDir,
        homeDir,
        task,
        arm,
        env,
        expectedSkills: skillsForArm(task, arm, skillNames),
        expectedMcps,
        dumpPath: path.join(cacheDir, `${task.name}--${slug(arm)}.debug.json`),
      });
      break;
    }
    for (const name of extra) {
      stubs[name] = { ...(stubs[name] ?? {}), type: stubs[name]?.type ?? 'local', command: stubs[name]?.command ?? ['true'], disabled: true };
    }
    if (round === 3) throw new Error(`${task.name}/${arm}: MCP still enabled: ${extra.join(', ')}`);
  }
  console.log(
    `verify ${task.name}/${arm}: paths isolated, plugins ${verified.plugins.length}, skills ${verified.skills.length}, mcp ${
      verified.mcps.length ? verified.mcps.join(',') : 'none'
    }`,
  );
  return { stubs };
}

async function runCell({ task, arm, rep, runDir, tempRoot, model, timeoutSec, retries, retryWait, template, skillNames, providerBlock, retriesLog }) {
  const armSlug = slug(arm);
  const cellDir = path.join(runDir, 'cells', task.name, armSlug, `rep-${rep}`);
  const xdgDir = path.join(cellDir, 'xdg');
  const homeDir = path.join(cellDir, 'home');
  const workDir = path.join(tempRoot, task.name, armSlug, `rep-${rep}`);
  fs.rmSync(cellDir, { recursive: true, force: true });
  fs.rmSync(workDir, { recursive: true, force: true });
  fs.mkdirSync(cellDir, { recursive: true });

  const startedAt = new Date().toISOString();
  let attempts = 0;
  let status = 'failed_error';
  let lastWall = 0;
  let lastSession = null;
  let lastOut = null;
  let lastErr = null;
  let lastEventsLog = null;
  let lastStdout = '';
  let lastStderr = '';
  let lastMetrics = null;
  let lastEvents = { total: 0, byPluginEvent: {}, byPlugin: {} };
  let runOk = false;

  for (let attempt = 1; attempt <= retries; attempt += 1) {
    attempts = attempt;
    copyFixture(task, workDir);
    const logPath = isPluginArm(task, arm) ? path.join(cellDir, `events.attempt${attempt}.jsonl`) : null;
    if (logPath) fs.rmSync(logPath, { force: true });
    materializeReplica({ xdgDir, homeDir, task, arm, model, providerBlock, logPath, stubs: template.stubs, skillNames });
    const hookCtx = {
      arm,
      task: task.name,
      component: task.component ?? null,
      kind: task.kind,
      rep,
      attempt,
      workDir,
      cellDir,
      runDir,
      model,
      homeDir,
      configDir: xdgDir,
      eventsLog: logPath,
      transcript: '',
      stderr: '',
      sessionId: null,
    };
    let extraEnv = {};
    try {
      if (task.env) extraEnv = task.env(hookCtx) ?? {};
      if (task.prepare) await task.prepare(workDir, hookCtx);
    } catch (error) {
      lastStdout = '';
      lastStderr = `task hook failed: ${error?.message ?? error}`;
      const errFile = path.join(cellDir, `err.attempt${attempt}.log`);
      fs.writeFileSync(errFile, lastStderr);
      lastErr = errFile;
      lastOut = null;
      lastSession = null;
      lastMetrics = null;
      lastEvents = eventsFor(logPath);
      lastEventsLog = logPath;
      lastWall = 0;
      status = 'failed_error';
      runOk = false;
      if (attempt < retries) {
        const wait = retryWait * 2 ** (attempt - 1);
        fs.appendFileSync(retriesLog, `${new Date().toISOString()} retry ${arm}/${task.name}-${rep} attempt=${attempt}/${retries} hook error wait=${wait}s\n`);
        console.log(`  retry ${arm}/${task.name}-${rep} attempt ${attempt}/${retries}: hook error, wait ${wait}s`);
        await sleep(wait * 1000);
        continue;
      }
      fs.appendFileSync(retriesLog, `${new Date().toISOString()} FAILED ${arm}/${task.name}-${rep} attempts=${retries} hook error\n`);
      break;
    }

    const env = { ...cellEnv(xdgDir, homeDir), ...extraEnv };
    verifyReplica({
      xdgDir,
      homeDir,
      task,
      arm,
      env,
      expectedSkills: skillsForArm(task, arm, skillNames),
      expectedMcps: enabledTaskMcps(task),
      dumpPath: null,
    });

    const outFile = path.join(cellDir, `out.attempt${attempt}.jsonl`);
    const errFile = path.join(cellDir, `err.attempt${attempt}.log`);
    const started = Date.now();
    const run = await new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let settled = false;
      let child;
      try {
        const args = [
          '--kill-after=10s',
          `${timeoutSec}s`,
          OPENCODE,
          '--standalone',
          'run',
          '--archived',
          '--format',
          'json',
        ];
        // A guard benchmark can keep the approval path real by asking
        // OpenCode not to auto-approve escalated permissions.
        if (task.auto !== false) args.push('--auto');
        args.push('-m', model, task.prompt);
        child = spawn('timeout', args, {
          cwd: workDir,
          env,
          stdio: ['ignore', 'pipe', 'pipe'],
          detached: process.platform !== 'win32',
        });
      } catch (error) {
        resolve({ code: null, signal: null, error, stdout, stderr });
        return;
      }
      const timer = setTimeout(() => {
        try {
          if (child.pid) process.kill(-child.pid, 'SIGKILL');
        } catch {
          try {
            child.kill('SIGKILL');
          } catch {
            // Process already gone.
          }
        }
      }, (timeoutSec + 20) * 1000);
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        if (stdout.length < 64 * 1024 * 1024) stdout += chunk;
      });
      child.stderr.on('data', (chunk) => {
        if (stderr.length < 16 * 1024 * 1024) stderr += chunk;
      });
      child.on('error', (error) => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        resolve({ code: null, signal: null, error, stdout, stderr });
      });
      child.on('close', (code, signal) => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        resolve({ code, signal, error: null, stdout, stderr });
      });
    });
    lastWall = Date.now() - started;
    const stdout = run.stdout ?? '';
    const stderr = `${run.stderr ?? ''}${run.error ? `\nspawn error: ${run.error.message}\n` : ''}`;
    fs.writeFileSync(outFile, stdout);
    fs.writeFileSync(errFile, stderr);
    lastOut = outFile;
    lastErr = errFile;
    lastStdout = stdout;
    lastStderr = stderr;
    lastEventsLog = logPath;
    lastSession = sessionIdFrom(stdout);
    lastMetrics = lastSession ? metricsFor(lastSession) : null;
    lastEvents = eventsFor(logPath);
    const timedOut = run.code === 124 || run.code === 137;
    runOk = run.code === 0 && Boolean(lastSession);
    status = runOk ? 'ok' : timedOut ? 'failed_timeout' : 'failed_error';
    if (runOk) break;
    const why = `exit=${run.code ?? `signal:${run.signal ?? 'none'}`} timedOut=${timedOut} session=${lastSession ?? 'none'}`;
    if (attempt < retries) {
      const wait = retryWait * 2 ** (attempt - 1);
      fs.appendFileSync(retriesLog, `${new Date().toISOString()} retry ${arm}/${task.name}-${rep} attempt=${attempt}/${retries} ${why} wait=${wait}s\n`);
      console.log(`  retry ${arm}/${task.name}-${rep} attempt ${attempt}/${retries}: ${why}, wait ${wait}s`);
      await sleep(wait * 1000);
    } else {
      fs.appendFileSync(retriesLog, `${new Date().toISOString()} FAILED ${arm}/${task.name}-${rep} attempts=${retries} ${why}\n`);
    }
  }

  const checkCtx = {
    arm,
    task: task.name,
    component: task.component ?? null,
    kind: task.kind,
    rep,
    model,
    sessionId: lastSession,
    transcript: lastStdout,
    stdout: lastStdout,
    stderr: lastStderr,
    metrics: {
      tokens: lastMetrics?.tokens ?? null,
      toolCalls: lastMetrics?.toolCalls ?? null,
      sessionModel: lastMetrics?.sessionModel ?? null,
    },
    pluginEvents: lastEvents,
    events: lastEvents,
    cellDir,
    workDir,
    runDir,
    transcriptPath: lastOut,
    stderrPath: lastErr,
    eventsLog: lastEventsLog,
  };
  let check;
  if (fs.existsSync(workDir)) {
    try {
      check = normalizeCheck(await task.check(workDir, checkCtx));
    } catch (error) {
      check = { pass: false, reason: `check threw: ${error?.message ?? error}` };
    }
  } else {
    check = { pass: false, reason: 'work directory missing' };
  }
  const pass = runOk && check.pass === true;
  const finishedAt = new Date().toISOString();
  const record = {
    arm,
    task: task.name,
    component: task.component ?? null,
    kind: task.kind,
    rep,
    model,
    status,
    attempts,
    wallMs: lastWall,
    runOk,
    pass,
    check,
    sessionId: lastSession,
    sessionModel: lastMetrics?.sessionModel ?? null,
    tokens: lastMetrics?.tokens ?? null,
    toolCalls: lastMetrics?.toolCalls ?? null,
    pluginEvents: lastEvents,
    transcript: rel(runDir, lastOut),
    stderrLog: rel(runDir, lastErr),
    eventsLog: rel(runDir, lastEventsLog),
    workDir,
    startedAt,
    finishedAt,
  };
  const tokenSummary = record.tokens ? `${record.tokens.input}/${record.tokens.output}/${record.tokens.cacheRead}` : 'none';
  console.log(
    `${pass ? 'PASS' : 'FAIL'} ${arm.padEnd(18)} ${task.name}-${rep} ${status} ${lastWall}ms tokens=${tokenSummary} tools=${
      record.toolCalls?.total ?? 0
    } toolErr=${record.toolCalls?.error ?? 0} events=${lastEvents.total}`,
  );
  return record;
}

function loadRecords(file) {
  const map = new Map();
  if (!fs.existsSync(file)) return map;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const record = JSON.parse(line);
      map.set(`${record.arm}|${record.task}|${record.rep}`, record);
    } catch {
      // Ignore a partial line.
    }
  }
  return map;
}

function usage(defaults) {
  console.log(`usage: node harness/bench/run.mjs [reps] [options]

  reps                 repetitions per task per arm (default ${defaults.reps}; 0 builds and verifies replicas only)
  --model MODEL        model id (default ${defaults.model})
  --tasks a,b          comma-separated task names
  --components a,b     comma-separated component names (plugin or skill)
  --arms a,b           comma-separated arm names: base, harness, harness-<version>, only-<component>
  --harness-versions a,b  run each published harness version as its own arm; installs the
                       version under .versions/ once, dependencies pinned to its publish date
  --run-dir DIR        reuse or create an exact run directory (resumable: skips cells with status ok)
  --timeout SEC        per opencode run timeout (default ${defaults.timeoutSec})
  --retries N          attempts per cell (default ${defaults.retries})
  --retry-wait SEC     base backoff between attempts (default ${defaults.retryWait})
  --jobs N             cells to run in parallel (default ${defaults.jobs})
  --list               list tasks and their arms without building or running
  --help, -h           print this help

Environment: BENCH_MODEL, BENCH_TIMEOUT, BENCH_RETRIES, BENCH_RETRY_WAIT, BENCH_JOBS, OPENCODE_BIN`);
}

const MAIN_MODULE = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

async function main() {
  let model = process.env.BENCH_MODEL || 'opencode-go/deepseek-v4.1-flash';
  let reps = 3;
  let timeoutSec = Number(process.env.BENCH_TIMEOUT || 180);
  let timeoutExplicit = false;
  let retries = Number(process.env.BENCH_RETRIES || 4);
  let retryWait = Number(process.env.BENCH_RETRY_WAIT || 15);
  let jobs = Number(process.env.BENCH_JOBS || 1);
  let tasksFilter = null;
  let componentsFilter = null;
  let armsFilter = null;
  let runDirArg = '';
  let listOnly = false;
  let harnessVersions = [];

  const defaults = () => ({ reps, model, timeoutSec, retries, retryWait, jobs });
  const args = process.argv.slice(2);
  while (args.length) {
    const arg = args.shift();
    if (/^[0-9]+$/.test(arg)) reps = Number(arg);
    else if (arg === '--reps') reps = Number(args.shift());
    else if (arg === '--model') model = args.shift();
    else if (arg === '--tasks') tasksFilter = args.shift().split(',').filter(Boolean);
    else if (arg === '--components') componentsFilter = args.shift().split(',').filter(Boolean);
    else if (arg === '--arms') armsFilter = args.shift().split(',').filter(Boolean);
    else if (arg === '--harness-versions') harnessVersions = args.shift().split(',').filter(Boolean);
    else if (arg === '--run-dir') runDirArg = args.shift();
    else if (arg === '--timeout') {
      timeoutSec = Number(args.shift());
      timeoutExplicit = true;
    } else if (arg === '--retries') retries = Number(args.shift());
    else if (arg === '--retry-wait') retryWait = Number(args.shift());
    else if (arg === '--jobs') jobs = Number(args.shift());
    else if (arg === '--list') listOnly = true;
    else if (arg === '-h' || arg === '--help') {
      usage({ ...defaults(), model });
      return;
    } else {
      console.error(`unknown argument: ${arg}`);
      usage({ ...defaults(), model });
      process.exitCode = 1;
      return;
    }
  }
  if (!Number.isInteger(reps) || reps < 0) throw new Error(`reps must be a non-negative integer: ${reps}`);
  if (!Number.isFinite(timeoutSec) || timeoutSec <= 0) throw new Error(`timeout must be a positive number: ${timeoutSec}`);
  if (!Number.isInteger(retries) || retries < 1) throw new Error(`retries must be a positive integer: ${retries}`);
  if (!Number.isFinite(retryWait) || retryWait < 0) throw new Error(`retry-wait must be a non-negative number: ${retryWait}`);
  if (!Number.isInteger(jobs) || jobs < 1) throw new Error(`jobs must be a positive integer: ${jobs}`);
  for (const version of harnessVersions) {
    if (!/^\d+\.\d+\.\d+([-+].+)?$/.test(version)) throw new Error(`bad harness version: ${version}`);
  }
  const harnessArms = harnessVersions.length ? harnessVersions.map((version) => `harness-${version}`) : ['harness'];

  const tasks = await loadTasks();
  const skillNames = discoverSkills();
  const knownTaskNames = new Set(tasks.map((task) => task.name));
  for (const name of tasksFilter ?? []) {
    if (!knownTaskNames.has(name)) throw new Error(`unknown task: ${name}; known: ${[...knownTaskNames].join(', ')}`);
  }
  const knownComponents = new Set([...PLUGIN_NAMES, ...skillNames, ...tasks.map((task) => task.component).filter(Boolean)]);
  for (const name of componentsFilter ?? []) {
    if (!knownComponents.has(name)) throw new Error(`unknown component: ${name}; known: ${[...knownComponents].join(', ')}`);
  }

  let selectedTasks = tasks;
  if (tasksFilter) selectedTasks = selectedTasks.filter((task) => tasksFilter.includes(task.name));
  if (componentsFilter) selectedTasks = selectedTasks.filter((task) => task.component && componentsFilter.includes(task.component));
  if (!selectedTasks.length) throw new Error(`no matching tasks; known: ${[...knownTaskNames].join(', ')}`);

  const allKnownArms = new Set(['base', ...harnessArms]);
  for (const task of tasks) for (const arm of armsForTask(task, skillNames, harnessArms)) allKnownArms.add(arm);
  for (const arm of armsFilter ?? []) {
    if (!allKnownArms.has(arm)) throw new Error(`unknown arm: ${arm}; known: ${[...allKnownArms].sort().join(', ')}`);
  }

  const plan = selectedTasks.map((task) => ({
    task,
    arms: armsForTask(task, skillNames, harnessArms).filter((arm) => !armsFilter || armsFilter.includes(arm)),
  }));
  if (!plan.some((entry) => entry.arms.length)) throw new Error(`no matching arms for the selected tasks: ${(armsFilter ?? []).join(', ')}`);

  if (listOnly) {
    for (const { task, arms } of plan) {
      console.log(`${task.name}\t${task.kind}\t${task.component ?? '-'}\t${arms.join(',')}`);
    }
    return;
  }

  const timestamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '');
  const runDir = runDirArg ? path.resolve(runDirArg) : path.join(HERE, 'runs', timestamp);
  fs.mkdirSync(runDir, { recursive: true });
  const tempRoot = path.join('/tmp/opencode', 'harness-bench', path.basename(runDir));
  const retriesLog = path.join(runDir, 'retries.log');
  fs.appendFileSync(retriesLog, '');
  const cacheDir = path.join(runDir, 'cache');
  fs.mkdirSync(cacheDir, { recursive: true });

  if (plan.some((entry) => entry.arms.some((arm) => isPluginArm(entry.task, arm)))) syncLocalPlugins();
  for (const version of harnessVersions) ensureHarnessVersion(version);
  const providerBlock = providerBlockFromLive(model);

  const metaFile = path.join(runDir, 'meta.json');
  if (!fs.existsSync(metaFile)) {
    fs.writeFileSync(
      metaFile,
      `${JSON.stringify(
        {
          model,
          reps,
          harnessArms,
          tasks: selectedTasks.map((task) => task.name),
          arms: plan.map((entry) => ({ task: entry.task.name, arms: entry.arms })),
          timeoutSec,
          retries,
          retryWait,
          jobs,
          startedAt: new Date().toISOString(),
        },
        null,
        2,
      )}\n`,
    );
  }

  console.log(`run: ${runDir}`);
  console.log(`model: ${model}, tasks: ${plan.map((entry) => entry.task.name).join(',')}, reps: ${reps}`);
  console.log(`harness: ${harnessVersions.length ? harnessVersions.join(',') : 'local working tree'}`);
  console.log(`fixtures: ${tempRoot}`);

  const templates = new Map();
  for (const { task, arms } of plan) {
    for (const arm of arms) {
      templates.set(`${task.name}|${arm}`, verifyTemplate({ task, arm, skillNames, runDir, model, providerBlock, cacheDir }));
    }
  }
  if (reps === 0) {
    console.log('reps=0: replicas built and verified, no runs.');
    return;
  }

  const cellsFile = path.join(runDir, 'cells.jsonl');
  const records = loadRecords(cellsFile);
  const writeRecords = () => {
    fs.writeFileSync(cellsFile, [...records.values()].map((record) => JSON.stringify(record)).join('\n') + (records.size ? '\n' : ''));
  };
  const resume = Boolean(runDirArg);
  const pending = [];
  for (let rep = 1; rep <= reps; rep += 1) {
    for (const { task, arms } of plan) {
      for (const arm of arms) {
        const key = `${arm}|${task.name}|${rep}`;
        const existing = records.get(key);
        if (resume && existing?.status === 'ok') {
          console.log(`skip ${arm}/${task.name}-${rep} (already ok)`);
          continue;
        }
        pending.push({ key, task, arm, rep });
      }
    }
  }

  let failed = 0;
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(jobs, pending.length || 1)) }, async () => {
    while (true) {
      const index = next;
      next += 1;
      if (index >= pending.length) return;
      const cell = pending[index];
      const cellTimeout = timeoutExplicit ? timeoutSec : cell.task.timeoutSec ?? timeoutSec;
      records.delete(cell.key);
      const record = await runCell({
        task: cell.task,
        arm: cell.arm,
        rep: cell.rep,
        runDir,
        tempRoot,
        model,
        timeoutSec: cellTimeout,
        retries,
        retryWait,
        template: templates.get(`${cell.task.name}|${cell.arm}`),
        skillNames,
        providerBlock,
        retriesLog,
      });
      records.set(cell.key, record);
      writeRecords();
      if (!record.pass) failed += 1;
    }
  });
  await Promise.all(workers);

  aggregate(runDir);
  console.log(failed ? `done: ${failed} cell(s) did not pass` : 'done: all cells passed');
}

if (MAIN_MODULE) {
  main().catch((error) => {
    console.error(error?.stack ?? error?.message ?? String(error));
    process.exit(1);
  });
}
