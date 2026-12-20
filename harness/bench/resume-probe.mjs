// Measures session resume after an interruption. It runs the fix-add-bug
// fixture twice: once with a model run killed after its first completed edit
// and continued with `opencode run --session`, and once from scratch. It reads
// token counts from the local OpenCode session messages and writes result.json
// under its temporary run directory. No secret is printed.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import { cellEnv, materializeReplica } from './run.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODEL = process.env.BENCH_MODEL || 'opencode-go/deepseek-v4.1-flash';
const OPENCODE = process.env.OPENCODE_BIN || path.join(os.homedir(), '.opencode/bin/opencode');
const DB = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share'), 'opencode/opencode.db');
const TASK_SRC = path.join(HERE, 'harbor/suite/tasks/fix-add-bug/environment');
const ROOT = `/tmp/opencode/resume-probe-${Date.now()}`;
const CONFIG_XDG = path.join(ROOT, 'config-xdg');
const HOME = path.join(ROOT, 'home');
const PROMPT = 'Fix the issue described in ISSUE.md. Run `node --test` until it passes.';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function readProviderBlock() {
  const live = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'opencode/opencode.jsonc');
  const stripped = fs
    .readFileSync(live, 'utf8')
    .split(/\r?\n/)
    .filter((line) => !/^\s*\/\//.test(line))
    .join('\n')
    .replace(/,(\s*[}\]])/g, '$1');
  const parsed = JSON.parse(stripped);
  return parsed.providers?.['opencode-go'] ?? parsed.provider?.['opencode-go'] ?? {};
}

function makeEnv() {
  fs.mkdirSync(ROOT, { recursive: true });
  materializeReplica({
    xdgDir: CONFIG_XDG,
    homeDir: HOME,
    task: { name: 'resume-probe', kind: 'plugin', component: 'awf', pluginOptions: {} },
    arm: 'base',
    model: MODEL,
    providerBlock: readProviderBlock(),
    logPath: null,
    stubs: {},
    skillNames: [],
  });
  return cellEnv(CONFIG_XDG, HOME);
}

function makeWork(name) {
  const dir = path.join(ROOT, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(TASK_SRC, dir, { recursive: true });
  return dir;
}

function sessionTokens(sessionID) {
  const db = new DatabaseSync(DB, { readOnly: true });
  try {
    const rows = db
      .prepare("SELECT data FROM session_message WHERE session_id = ? AND type = 'assistant' ORDER BY seq")
      .all(sessionID);
    const requests = rows.map((row) => JSON.parse(row.data));
    const input = requests.reduce((total, msg) => total + (msg.tokens?.input ?? 0) + (msg.tokens?.cache?.read ?? 0), 0);
    return {
      requests: requests.length,
      input,
      rawInput: requests.reduce((total, msg) => total + (msg.tokens?.input ?? 0), 0),
      cacheRead: requests.reduce((total, msg) => total + (msg.tokens?.cache?.read ?? 0), 0),
      output: requests.reduce((total, msg) => total + (msg.tokens?.output ?? 0), 0),
      finishes: requests.map((msg) => msg.finish ?? null),
    };
  } finally {
    db.close();
  }
}

function sessionTools(sessionID) {
  const db = new DatabaseSync(DB, { readOnly: true });
  try {
    const rows = db.prepare("SELECT type, data FROM session_part WHERE session_id = ? ORDER BY rowid").all(sessionID);
    const tools = [];
    for (const row of rows) {
      if (row.type !== 'tool') continue;
      const data = JSON.parse(row.data);
      tools.push({ name: data.name, status: data.state?.status ?? null });
    }
    return tools;
  } finally {
    db.close();
  }
}

function spawnRun(env, workDir, prompt, sessionID = '') {
  const args = ['--standalone', 'run', '--archived', '--format', 'json', '--auto', '-m', MODEL];
  if (sessionID) args.push('--session', sessionID);
  args.push(prompt);
  const child = spawn(OPENCODE, args, {
    cwd: workDir,
    env,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => (stdout += chunk));
  child.stderr.on('data', (chunk) => (stderr += chunk));
  const done = new Promise((resolve) => {
    child.on('error', (error) => resolve({ code: null, signal: null, error: error.message, stdout, stderr }));
    child.on('close', (code, signal) => resolve({ code, signal, error: null, stdout, stderr }));
  });
  return { child, done, stdout: () => stdout, stderr: () => stderr };
}

function sessionFromStdout(text) {
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const event = JSON.parse(line);
      const id = event.sessionID ?? event.part?.sessionID;
      if (typeof id === 'string' && id.startsWith('ses_')) return id;
    } catch {
      // A partial JSON line from a terminated stream.
    }
  }
  return '';
}

async function waitForSessionId(run, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const id = sessionFromStdout(run.stdout());
    if (id) return id;
    await sleep(100);
  }
  return '';
}

async function runToEnd(env, workDir, prompt, sessionID = '', timeoutMs = 180000) {
  const run = spawnRun(env, workDir, prompt, sessionID);
  const timer = setTimeout(() => {
    try {
      process.kill(-run.child.pid, 'SIGKILL');
    } catch {
      // The process already exited.
    }
  }, timeoutMs);
  const result = await run.done;
  clearTimeout(timer);
  return { result, sessionID: sessionID || sessionFromStdout(run.stdout()), stdout: run.stdout(), stderr: run.stderr() };
}

function testsPass(workDir) {
  const result = spawnSync('node', ['--test'], { cwd: workDir, encoding: 'utf8', timeout: 30000 });
  return result.status === 0;
}

function editValue(workDir) {
  return fs.readFileSync(path.join(workDir, 'src/math.mjs'), 'utf8').trim().slice(0, 200);
}

async function interruptedRun(env) {
  const workDir = makeWork('interrupted');
  const started = Date.now();
  const run = spawnRun(env, workDir, PROMPT);
  const sessionID = await waitForSessionId(run);
  if (!sessionID) throw new Error('interrupted run did not emit a session id');
  const deadline = Date.now() + 120000;
  let stopped = false;
  while (Date.now() < deadline) {
    const tools = sessionTools(sessionID);
    // Stop once the first edit is durable and before the remaining test and reply turns.
    if (tools.some((tool) => (tool.name === 'edit' || tool.name === 'hashline_edit') && tool.status === 'completed')) {
      try {
        process.kill(-run.child.pid, 'SIGKILL');
      } catch {
        // The process already exited.
      }
      stopped = true;
      break;
    }
    if (await Promise.race([run.done.then(() => true), sleep(100).then(() => false)])) break;
  }
  const first = await run.done;
  const beforeKill = sessionTokens(sessionID);
  const toolsAtKill = sessionTools(sessionID);
  const fixedByKill = fs.readFileSync(path.join(workDir, 'src/math.mjs'), 'utf8').includes('a + b');
  const resumePrompt = 'Continue from where you stopped. Run `node --test` and finish the task.';
  const resumeStarted = Date.now();
  const resumed = await runToEnd(env, workDir, resumePrompt, sessionID);
  const afterResume = sessionTokens(sessionID);
  const resumeLeg = {
    requests: afterResume.requests - beforeKill.requests,
    input: afterResume.input - beforeKill.input,
    output: afterResume.output - beforeKill.output,
  };
  return {
    sessionID,
    stopped,
    killWallSec: Math.round((Date.now() - started) / 100) / 10,
    firstExit: { code: first.code, signal: first.signal },
    beforeKill,
    toolsAtKill: toolsAtKill.map((tool) => `${tool.name}:${tool.status}`),
    fixedByKill,
    resumePrompt,
    resumeExit: { code: resumed.result.code, signal: resumed.result.signal },
    resumeWallSec: Math.round((resumeStarted ? Date.now() - resumeStarted : 0) / 100) / 10,
    resumeLeg,
    total: afterResume,
    finalTestsPass: testsPass(workDir),
    finalEditValue: editValue(workDir),
  };
}

async function freshRun(env) {
  const workDir = makeWork('fresh');
  const started = Date.now();
  const run = await runToEnd(env, workDir, PROMPT);
  return {
    sessionID: run.sessionID,
    exit: { code: run.result.code, signal: run.result.signal },
    wallSec: Math.round((Date.now() - started) / 100) / 10,
    tokens: sessionTokens(run.sessionID),
    finalTestsPass: testsPass(workDir),
    finalEditValue: editValue(workDir),
  };
}

const mode = process.argv[2] || 'all';
if (!['all', 'interrupted', 'fresh'].includes(mode)) {
  console.error('usage: node harness/bench/resume-probe.mjs [all|interrupted|fresh]');
  process.exit(2);
}
const env = makeEnv();
const out = { model: MODEL, root: ROOT };
if (mode === 'all' || mode === 'interrupted') out.interrupted = await interruptedRun(env);
if (mode === 'all' || mode === 'fresh') out.fresh = await freshRun(env);
fs.writeFileSync(path.join(ROOT, 'result.json'), `${JSON.stringify(out, null, 2)}\n`);
console.log(JSON.stringify(out, null, 2));
