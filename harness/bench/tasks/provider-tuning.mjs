// provider-tuning task. With titles set to local, the title hook derives the
// session title from the first user message and logs one title event. The
// check reads the session row from opencode.db, because metrics does not
// expose the title.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const PROMPT = 'Write the word banana to answer.txt';
const OUTPUT_FILE = 'answer.txt';
const EXPECTED = 'banana';

function dataDbPath() {
  const dataHome = path.resolve(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share'));
  return path.join(dataHome, 'opencode', 'opencode.db');
}

function readTitle(sessionId) {
  const file = dataDbPath();
  if (!sessionId || !fs.existsSync(file)) return { error: `session id or database missing at ${file}` };
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const row = db.prepare('SELECT title FROM session_v2 WHERE id = ?').get(sessionId);
    if (!row) return { error: `session ${sessionId} is not in session_v2` };
    return { title: row.title };
  } catch (error) {
    return { error: `could not read session title: ${error?.message ?? error}` };
  } finally {
    db?.close();
  }
}

function readEvents(ctx) {
  const file = ctx?.eventsLog;
  if (!file || !fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
}

export default {
  name: 'provider-tuning',
  component: 'provider-tuning',
  kind: 'plugin',
  timeoutSec: 120,
  pluginOptions: { 'provider-tuning': { titles: 'local' } },
  prompt: PROMPT,
  check(workDir, ctx) {
    const file = path.join(workDir, OUTPUT_FILE);
    if (!fs.existsSync(file)) {
      return { pass: false, reason: `${OUTPUT_FILE} is missing` };
    }
    const value = fs.readFileSync(file, 'utf8').trim();
    if (value !== EXPECTED) {
      return { pass: false, reason: `${OUTPUT_FILE} is ${JSON.stringify(value.slice(0, 80))}, expected ${JSON.stringify(EXPECTED)}` };
    }
    const count = ctx?.pluginEvents?.byPluginEvent?.['opencode-provider-tuning/title'] ?? 0;
    if (count < 1) {
      return { pass: false, reason: 'no opencode-provider-tuning/title event was recorded' };
    }
    const titleEvent = readEvents(ctx).find((entry) => entry.plugin === 'opencode-provider-tuning' && entry.event === 'title');
    if (!titleEvent) {
      return { pass: false, reason: 'opencode-provider-tuning/title count is positive but no title line was found' };
    }
    const { title, error } = readTitle(ctx?.sessionId);
    if (error) return { pass: false, reason: error };
    // OpenCode 2.6.3 passes the title-request messages to the hook, so the
    // stored title is the local derivation of that text, not the prompt. The
    // hook logs the title length; the persisted title must match it.
    if (typeof title !== 'string' || !title) {
      return { pass: false, reason: 'session title is empty' };
    }
    if (typeof titleEvent.chars === 'number' && title.length !== titleEvent.chars) {
      return {
        pass: false,
        reason: `session title length ${title.length} does not match the local title event length ${titleEvent.chars}`,
      };
    }
    return { pass: true, detail: { file: OUTPUT_FILE, value, title, event: { chars: titleEvent.chars } } };
  },
};
