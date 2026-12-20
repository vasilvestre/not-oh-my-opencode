// Prints input and output tokens per OpenCode session and per user prompt from
// Harbor trial opencode.db files. This makes the cost of each workflow step
// visible: fix, review, parent verification and so on. It reads only local
// trial artifacts and makes no model call.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const USAGE = `usage: node harness/bench/token-breakdown.mjs <job-dir-or-trial-dir> [--json]

Reads <trial>/agent/opencode-v2/xdg-data/opencode/opencode.db under the given
Harbor job or trial directory. Prints each session's assistant requests grouped
by user prompt, with raw input, cache read, total input, output and request
count. Use --json for machine-readable rows.`;

function number(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function openDb(file) {
  const copyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-breakdown-'));
  const copy = path.join(copyDir, 'opencode.db');
  fs.copyFileSync(file, copy);
  for (const sidecar of ['-wal', '-shm']) {
    if (fs.existsSync(`${file}${sidecar}`)) fs.copyFileSync(`${file}${sidecar}`, `${copy}${sidecar}`);
  }
  return { db: new DatabaseSync(copy, { readOnly: true }), copyDir };
}

function promptLabel(text) {
  const oneLine = String(text ?? '').replace(/\s+/g, ' ').trim();
  return oneLine.length > 64 ? `${oneLine.slice(0, 61)}...` : oneLine;
}

function rowsForDb(file) {
  const { db, copyDir } = openDb(file);
  try {
    const trials = [];
    for (const session of db.prepare('SELECT id, title FROM session_v2 ORDER BY time_created').all()) {
      const messages = db
        .prepare('SELECT type, data FROM session_message WHERE session_id = ? ORDER BY seq')
        .all(session.id);
      const prompts = [];
      let current = null;
      for (const message of messages) {
        let data;
        try {
          data = JSON.parse(message.data);
        } catch {
          continue;
        }
        if (message.type === 'user') {
          current = {
            prompt: promptLabel(data.text ?? ''),
            requests: 0,
            input: 0,
            rawInput: 0,
            cacheRead: 0,
            cacheWrite: 0,
            output: 0,
            firstInput: null,
          };
          prompts.push(current);
          continue;
        }
        if (message.type !== 'assistant') continue;
        if (!current) {
          current = { prompt: '(before a user prompt)', requests: 0, input: 0, rawInput: 0, cacheRead: 0, cacheWrite: 0, output: 0, firstInput: null };
          prompts.push(current);
        }
        const tokens = data.tokens ?? {};
        const cache = tokens.cache ?? {};
        const rawInput = number(tokens.input);
        const cacheRead = number(cache.read);
        const totalInput = rawInput + cacheRead;
        current.requests += 1;
        current.rawInput += rawInput;
        current.cacheRead += cacheRead;
        current.cacheWrite += number(cache.write);
        current.input += totalInput;
        current.output += number(tokens.output);
        if (current.firstInput === null) current.firstInput = totalInput;
      }
      const worker = String(session.title ?? '').startsWith('AWF ');
      trials.push({
        sessionID: session.id,
        title: session.title ?? '',
        role: worker ? 'worker' : 'main',
        prompts: prompts.filter((entry) => entry.requests > 0),
      });
    }
    return trials;
  } finally {
    db.close();
    fs.rmSync(copyDir, { recursive: true, force: true });
  }
}

function trialDirs(root, depth = 0, out = []) {
  const db = path.join(root, 'agent/opencode-v2/xdg-data/opencode/opencode.db');
  if (fs.existsSync(db)) {
    out.push(root);
    return out;
  }
  if (depth >= 3) return out;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.isDirectory()) trialDirs(path.join(root, entry.name), depth + 1, out);
  }
  return out.sort();
}

function formatTable(rows) {
  const header = ['trial', 'role', 'session', 'requests', 'input', 'rawInput', 'cacheRead', 'output', 'prompt'];
  const widths = header.map((label) => label.length);
  for (const row of rows) {
    const cells = [
      row.trial,
      row.role,
      row.session,
      String(row.requests),
      String(row.input),
      String(row.rawInput),
      String(row.cacheRead),
      String(row.output),
      row.prompt,
    ];
    cells.forEach((cell, index) => {
      widths[index] = Math.max(widths[index], cell.length);
    });
  }
  const line = (cells) => cells.map((cell, index) => cell.padEnd(widths[index])).join('  ').trimEnd();
  const out = [line(header), line(widths.map((width) => '-'.repeat(width)))];
  for (const row of rows) {
    out.push(
      line([
        row.trial,
        row.role,
        row.session,
        String(row.requests),
        String(row.input),
        String(row.rawInput),
        String(row.cacheRead),
        String(row.output),
        row.prompt,
      ]),
    );
  }
  return out.join('\n');
}

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h') || args.length === 0) {
  console.log(USAGE);
  process.exit(args.length === 0 ? 2 : 0);
}
const json = args.includes('--json');
const root = path.resolve(args.find((arg) => !arg.startsWith('-')) ?? '');
if (!fs.existsSync(root)) {
  console.error(`path not found: ${root}`);
  process.exit(2);
}
const rows = [];
const totals = {
  main: { requests: 0, input: 0, rawInput: 0, cacheRead: 0, output: 0 },
  worker: { requests: 0, input: 0, rawInput: 0, cacheRead: 0, output: 0 },
};
for (const dir of trialDirs(root)) {
  const trial = path.basename(dir).split('__')[0];
  for (const session of rowsForDb(path.join(dir, 'agent/opencode-v2/xdg-data/opencode/opencode.db'))) {
    for (const prompt of session.prompts) {
      rows.push({ trial, role: session.role, session: session.sessionID.slice(0, 12), ...prompt });
      totals[session.role].requests += prompt.requests;
      totals[session.role].input += prompt.input;
      totals[session.role].rawInput += prompt.rawInput;
      totals[session.role].cacheRead += prompt.cacheRead;
      totals[session.role].output += prompt.output;
    }
  }
}
if (json) {
  console.log(JSON.stringify({ root, rows, totals }, null, 2));
} else {
  console.log(formatTable(rows));
  console.log('');
  console.log(JSON.stringify(totals, null, 2));
}
