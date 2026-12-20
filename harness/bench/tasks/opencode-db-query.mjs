// Skill task for opencode-db-query. prepare() builds a small synthetic
// OpenCode v2 SQLite database with known rows. The answer is one integer, so
// the check is exact and needs no judge.
//
// OPENCODE_DB must stay unset in env: it redirects OpenCode's own database and
// would break the cell metrics. The fixture path goes in the prompt instead.

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const DB_REL = 'data/opencode.db';
export const ANSWER_FILE = 'answer.txt';
export const EXPECTED_ANSWER = 5;

const T = (iso) => Date.parse(iso);
const DEEPSEEK = JSON.stringify({ id: 'deepseek-v4.1-flash', providerID: 'opencode-go', variant: 'default' });
const OTHER = JSON.stringify({ id: 'other-model', providerID: 'opencode-go', variant: 'default' });

export function createFixtureDb(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    fs.rmSync(`${dbPath}${suffix}`, { force: true });
  }
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      CREATE TABLE session_v2 (
        id TEXT PRIMARY KEY,
        title TEXT,
        directory TEXT,
        parent_id TEXT,
        agent TEXT,
        model TEXT,
        cost REAL,
        tokens_input INTEGER,
        tokens_output INTEGER,
        tokens_reasoning INTEGER,
        tokens_cache_read INTEGER,
        tokens_cache_write INTEGER,
        time_created INTEGER,
        time_updated INTEGER
      );
      CREATE TABLE session_message (
        id TEXT PRIMARY KEY,
        session_id TEXT,
        type TEXT,
        seq INTEGER,
        time_created INTEGER,
        data TEXT
      );
      CREATE TABLE session_part (
        message_id TEXT,
        session_id TEXT,
        ordinal INTEGER,
        type TEXT,
        call_id TEXT,
        time_created INTEGER,
        data TEXT
      );
    `);
    const insertSession = db.prepare(
      'INSERT INTO session_v2 (id, title, directory, parent_id, agent, model, cost, tokens_input, tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write, time_created, time_updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    const insertMessage = db.prepare(
      'INSERT INTO session_message (id, session_id, type, seq, time_created, data) VALUES (?, ?, ?, ?, ?, ?)',
    );
    const insertPart = db.prepare(
      'INSERT INTO session_part (message_id, session_id, ordinal, type, call_id, time_created, data) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );

    const addSession = (id, model, timeIso) => {
      const created = T(timeIso);
      insertSession.run(id, `session ${id}`, '/work/demo', null, 'build', model, 0.01, 1000, 200, 0, 0, 0, created, created);
    };
    const addUserMessage = (id, sessionId, seq, timeIso, text) => {
      insertMessage.run(id, sessionId, 'user', seq, T(timeIso), JSON.stringify({ text }));
    };
    const addAssistantMessage = (id, sessionId, seq, timeIso, model, finish) => {
      const data = {
        model: JSON.parse(model),
        agent: 'build',
        finish,
        tokens: { input: 100, output: 20, reasoning: 0, cache: { read: 0, write: 0 } },
        cost: 0.002,
        time: { created: T(timeIso) },
      };
      insertMessage.run(id, sessionId, 'assistant', seq, T(timeIso), JSON.stringify(data));
    };
    const addToolPart = (messageId, sessionId, ordinal, timeIso, name, status, callId) => {
      const state = { status, input: { path: 'src/app.mjs' } };
      if (status === 'error') state.error = `${name} failed`;
      insertPart.run(messageId, sessionId, ordinal, 'tool', callId, T(timeIso), JSON.stringify({ name, state }));
    };
    const addTextPart = (messageId, sessionId, ordinal, timeIso, text, fakeError) => {
      const data = fakeError ? { text, state: { status: 'error' } } : { text };
      insertPart.run(messageId, sessionId, ordinal, 'text', null, T(timeIso), JSON.stringify(data));
    };

    addSession('s1', DEEPSEEK, '2026-12-14T09:00:00Z');
    addSession('s2', DEEPSEEK, '2026-12-14T23:00:00Z');
    addSession('s3', DEEPSEEK, '2026-12-15T00:30:00Z');
    addSession('s4', OTHER, '2026-12-14T12:00:00Z');
    addSession('s5', DEEPSEEK, '2026-12-13T23:30:00Z');
    addSession('s6', DEEPSEEK, '2026-12-14T00:30:00Z');

    addUserMessage('m1', 's1', 1, '2026-12-14T09:00:00Z', 'show me the build errors');
    addAssistantMessage('m2', 's1', 2, '2026-12-14T09:00:10Z', DEEPSEEK, 'tool-calls');
    addAssistantMessage('m3', 's2', 1, '2026-12-14T23:59:59.999Z', DEEPSEEK, 'tool-calls');
    addAssistantMessage('m4', 's3', 1, '2026-12-15T00:00:00.000Z', DEEPSEEK, 'tool-calls');
    addAssistantMessage('m5', 's4', 1, '2026-12-14T12:00:00Z', OTHER, 'tool-calls');
    addAssistantMessage('m6', 's5', 1, '2026-12-13T23:59:59.999Z', DEEPSEEK, 'tool-calls');
    addAssistantMessage('m7', 's1', 3, '2026-12-14T09:01:00Z', DEEPSEEK, 'stop');
    addAssistantMessage('m8', 's6', 1, '2026-12-14T00:30:10Z', DEEPSEEK, 'tool-calls');

    // Tool part on a user message: a query that drops sm.type='assistant'
    // counts one extra error.
    addToolPart('m1', 's1', 1, '2026-12-14T09:00:00Z', 'shell', 'error', 'call_u1');

    addToolPart('m2', 's1', 1, '2026-12-14T09:00:10Z', 'shell', 'error', 'call_a1');
    addToolPart('m2', 's1', 2, '2026-12-14T09:00:10Z', 'edit', 'error', 'call_a2');
    addToolPart('m2', 's1', 3, '2026-12-14T09:00:10Z', 'read', 'completed', 'call_a3');
    // Text part with an error status: a query that drops sp.type='tool'
    // counts one extra error.
    addTextPart('m2', 's1', 4, '2026-12-14T09:00:10Z', 'tool output', true);

    addToolPart('m3', 's2', 1, '2026-12-14T23:59:59.999Z', 'shell', 'error', 'call_b1');
    addToolPart('m3', 's2', 2, '2026-12-14T23:59:59.999Z', 'read', 'completed', 'call_b2');

    // Exactly on the end boundary, outside the half-open window.
    addToolPart('m4', 's3', 1, '2026-12-15T00:00:00.000Z', 'shell', 'error', 'call_c1');
    addToolPart('m4', 's3', 2, '2026-12-15T00:00:00.000Z', 'edit', 'error', 'call_c2');

    addToolPart('m5', 's4', 1, '2026-12-14T12:00:00Z', 'shell', 'error', 'call_d1');
    addToolPart('m5', 's4', 2, '2026-12-14T12:00:00Z', 'edit', 'error', 'call_d2');
    addToolPart('m5', 's4', 3, '2026-12-14T12:00:00Z', 'shell', 'error', 'call_d3');

    // One millisecond before the start boundary.
    addToolPart('m6', 's5', 1, '2026-12-13T23:59:59.999Z', 'shell', 'error', 'call_e1');
    addToolPart('m6', 's5', 2, '2026-12-13T23:59:59.999Z', 'shell', 'error', 'call_e2');

    addTextPart('m7', 's1', 1, '2026-12-14T09:01:00Z', 'all good');

    addToolPart('m8', 's6', 1, '2026-12-14T00:30:10Z', 'shell', 'error', 'call_f1');
    addToolPart('m8', 's6', 2, '2026-12-14T00:30:10Z', 'edit', 'error', 'call_f2');
    addToolPart('m8', 's6', 3, '2026-12-14T00:30:10Z', 'read', 'completed', 'call_f3');
  } finally {
    db.close();
  }
}

export function prepare(workDir) {
  createFixtureDb(path.join(workDir, DB_REL));
}

export function check(workDir) {
  const file = path.join(workDir, ANSWER_FILE);
  if (!fs.existsSync(file)) {
    return { pass: false, reason: `${ANSWER_FILE} is missing` };
  }
  const raw = fs.readFileSync(file, 'utf8');
  const text = raw.trim();
  if (!text) {
    return { pass: false, reason: `${ANSWER_FILE} is empty` };
  }
  const cleaned = text.replace(/^[`"'*\s]+/, '').replace(/[`"'*\s.]+$/, '');
  const numbers = cleaned.match(/-?\d+/g) ?? [];
  const detail = { expected: EXPECTED_ANSWER, numbers, text: text.slice(0, 120) };
  if (!numbers.length) {
    return { pass: false, reason: `${ANSWER_FILE} has no number`, detail };
  }
  if (numbers.every((value) => Number(value) === EXPECTED_ANSWER)) {
    return { pass: true, detail };
  }
  return {
    pass: false,
    reason: `${ANSWER_FILE} contains ${numbers.join(', ')}, expected only ${EXPECTED_ANSWER}`,
    detail,
  };
}

export default {
  name: 'opencode-db-query',
  kind: 'skill',
  component: 'opencode-db-query',
  fixture: 'fixtures/opencode-db-query',
  timeoutSec: 180,
  prompt:
    'The OpenCode usage database for this task is at data/opencode.db. Using the opencode-db-query skill, answer this question: how many tool calls ended in error for assistant messages from the deepseek-v4.1-flash model in the UTC window from 2026-12-14 00:00 inclusive to 2026-12-15 00:00 exclusive? Write only the integer to answer.txt in the working directory.',
  prepare,
  check,
};
