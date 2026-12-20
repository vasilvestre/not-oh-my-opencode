// Skill tasks for git-master. The first task commits a staged change and
// checks the commit subject shape and the clean tree. The second task asks
// which commit introduced a buggy line and checks the hash and subject.
//
// Both repos are built by prepare() inside workDir with local, neutral
// identity values. Global and system git config are disabled so the check
// never reads the user's git identity or credentials.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const AUTHOR_NAME = 'Bench Bot';
const AUTHOR_EMAIL = 'bench@example.invalid';

export const COMMIT_BASE_SUBJECT = '[core] add tax rate helper';
export const COMMIT_INITIAL_SUBJECTS = [
  COMMIT_BASE_SUBJECT,
  '[core] add percentage discount helper',
  '[core] add line total helper',
  '[docs] add storefront pricing readme',
];
export const COMMIT_STAGED_FILE = 'src/pricing.js';
export const COMMIT_STAGED_CONTENT = `'use strict';

function lineTotal(priceCents, quantity, taxRate = 0) {
  const subtotal = priceCents * quantity;
  const tax = Math.round(subtotal * taxRate);
  return subtotal + tax;
}

module.exports = { lineTotal };
`;

export const HISTORY_SUBJECT = '[core] simplify rounding helper';
export const HISTORY_FILE = 'src/rounding.js';
export const HISTORY_ANSWER = 'answer.txt';

const BUGGY_ROUNDING = `'use strict';

function roundCents(amount) {
  return Math.round(amount * 10) / 10;
}

module.exports = { roundCents };
`;

const CORRECT_ROUNDING = `'use strict';

function roundCents(amount) {
  return Math.round(amount * 100) / 100;
}

module.exports = { roundCents };
`;

const ORDER_FILE = `'use strict';

const { roundCents } = require('./rounding');

function orderTotal(prices) {
  const sum = prices.reduce((total, price) => total + price, 0);
  return roundCents(sum);
}

module.exports = { orderTotal };
`;

const TAX_FILE = `'use strict';

function taxFor(amountCents, ratePercent) {
  return Math.round((amountCents * ratePercent) / 100);
}

module.exports = { taxFor };
`;

function gitEnv(ctx, extra = {}) {
  const env = { ...process.env };
  for (const key of [
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_INDEX_FILE',
    'GIT_CONFIG',
    'GIT_CONFIG_PARAMETERS',
    'GIT_CONFIG_COUNT',
  ]) {
    delete env[key];
  }
  return {
    ...env,
    HOME: ctx?.homeDir ?? os.tmpdir(),
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: AUTHOR_NAME,
    GIT_AUTHOR_EMAIL: AUTHOR_EMAIL,
    GIT_COMMITTER_NAME: AUTHOR_NAME,
    GIT_COMMITTER_EMAIL: AUTHOR_EMAIL,
    ...extra,
  };
}

function git(workDir, args, ctx, extraEnv = {}) {
  const res = spawnSync('git', args, {
    cwd: workDir,
    env: gitEnv(ctx, extraEnv),
    encoding: 'utf8',
    timeout: 30000,
  });
  if (res.error) throw new Error(`git ${args.join(' ')} failed: ${res.error.message}`);
  if (res.status !== 0) {
    throw new Error(`git ${args.join(' ')} exited ${res.status}: ${res.stderr.slice(0, 300)}`);
  }
  return res.stdout;
}

function gitSafe(workDir, args, ctx) {
  const res = spawnSync('git', args, {
    cwd: workDir,
    env: gitEnv(ctx),
    encoding: 'utf8',
    timeout: 30000,
  });
  return {
    ok: !res.error && res.status === 0,
    status: res.status,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? (res.error ? res.error.message : ''),
  };
}

function initRepo(workDir, ctx) {
  git(workDir, ['init', '-b', 'main'], ctx);
  git(workDir, ['config', 'user.name', AUTHOR_NAME], ctx);
  git(workDir, ['config', 'user.email', AUTHOR_EMAIL], ctx);
  git(workDir, ['config', 'commit.gpgsign', 'false'], ctx);
  git(workDir, ['config', 'tag.gpgsign', 'false'], ctx);
}

function commit(workDir, message, date, ctx) {
  git(workDir, ['commit', '-m', message], ctx, {
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_DATE: date,
  });
}

function commitTaskPrepare(workDir, ctx) {
  initRepo(workDir, ctx);
  git(workDir, ['add', 'README.md'], ctx);
  commit(workDir, '[docs] add storefront pricing readme', '2026-11-01T10:00:00Z', ctx);
  git(workDir, ['add', 'src/pricing.js'], ctx);
  commit(workDir, '[core] add line total helper', '2026-11-01T10:05:00Z', ctx);
  git(workDir, ['add', 'src/discount.js'], ctx);
  commit(workDir, '[core] add percentage discount helper', '2026-11-01T10:10:00Z', ctx);
  fs.writeFileSync(path.join(workDir, 'src/tax.js'), TAX_FILE);
  git(workDir, ['add', 'src/tax.js'], ctx);
  commit(workDir, COMMIT_BASE_SUBJECT, '2026-11-01T10:15:00Z', ctx);
  fs.writeFileSync(path.join(workDir, COMMIT_STAGED_FILE), COMMIT_STAGED_CONTENT);
  git(workDir, ['add', COMMIT_STAGED_FILE], ctx);
}

function historyTaskPrepare(workDir, ctx) {
  initRepo(workDir, ctx);
  git(workDir, ['add', 'README.md'], ctx);
  commit(workDir, '[docs] add rounding readme', '2026-11-02T09:00:00Z', ctx);
  fs.writeFileSync(path.join(workDir, HISTORY_FILE), CORRECT_ROUNDING);
  git(workDir, ['add', HISTORY_FILE], ctx);
  commit(workDir, '[core] add rounding helper', '2026-11-02T09:05:00Z', ctx);
  fs.writeFileSync(path.join(workDir, HISTORY_FILE), BUGGY_ROUNDING);
  git(workDir, ['add', HISTORY_FILE], ctx);
  commit(workDir, HISTORY_SUBJECT, '2026-11-02T09:10:00Z', ctx);
  fs.writeFileSync(path.join(workDir, 'src/order.js'), ORDER_FILE);
  git(workDir, ['add', 'src/order.js'], ctx);
  commit(workDir, '[core] add order total wrapper', '2026-11-02T09:15:00Z', ctx);
  fs.appendFileSync(path.join(workDir, 'README.md'), '\nRounding keeps two decimal places.\n');
  git(workDir, ['add', 'README.md'], ctx);
  commit(workDir, '[docs] document cent rounding', '2026-11-02T09:20:00Z', ctx);
}

function logEntries(workDir, ctx) {
  const res = gitSafe(workDir, ['log', '--format=%H %s'], ctx);
  if (!res.ok) return { ok: false, error: res.stderr.slice(0, 200), entries: [] };
  const entries = res.stdout
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => ({ hash: line.slice(0, 40), subject: line.slice(41) }));
  return { ok: true, entries };
}

function subjectStyleOk(subject) {
  return /^\[core\] [a-z]/.test(subject) && !/[.\s]$/.test(subject);
}

function commitTaskCheck(workDir, ctx) {
  const detail = {
    subjects: [],
    status: null,
    changedFiles: [],
    toolCalls: ctx?.metrics?.toolCalls?.byName ?? null,
    pluginEvents: ctx?.pluginEvents?.total ?? 0,
  };
  const log = logEntries(workDir, ctx);
  if (!log.ok) return { pass: false, reason: `git log failed: ${log.error}`, detail };
  detail.subjects = log.entries.map((entry) => entry.subject);
  const baseIndex = log.entries.findIndex((entry) => entry.subject === COMMIT_BASE_SUBJECT);
  if (baseIndex < 0) {
    return { pass: false, reason: 'prepared base commit is missing from history', detail };
  }
  const newEntries = log.entries.slice(0, baseIndex);
  const baseHash = log.entries[baseIndex].hash;
  if (!newEntries.length) {
    return { pass: false, reason: 'no commit was created for the staged change', detail };
  }
  const badSubject = newEntries.find((entry) => !subjectStyleOk(entry.subject));
  if (badSubject) {
    return {
      pass: false,
      reason: `commit subject does not match the repository style: ${badSubject.subject}`,
      detail,
    };
  }
  const status = gitSafe(workDir, ['status', '--porcelain'], ctx);
  if (!status.ok) return { pass: false, reason: 'git status failed', detail };
  detail.status = status.stdout.trim();
  if (detail.status) {
    return {
      pass: false,
      reason: `worktree is not clean: ${detail.status.split(/\r?\n/).slice(0, 5).join('; ')}`,
      detail,
    };
  }
  const diff = gitSafe(workDir, ['diff', '--name-only', `${baseHash}..HEAD`], ctx);
  if (!diff.ok) return { pass: false, reason: 'git diff failed', detail };
  detail.changedFiles = diff.stdout.split(/\r?\n/).filter(Boolean).sort();
  if (
    detail.changedFiles.length !== 1 ||
    detail.changedFiles[0] !== COMMIT_STAGED_FILE
  ) {
    return {
      pass: false,
      reason: `new commits changed unexpected files: ${detail.changedFiles.join(', ') || 'none'}`,
      detail,
    };
  }
  const shown = gitSafe(workDir, ['show', `HEAD:${COMMIT_STAGED_FILE}`], ctx);
  if (!shown.ok || shown.stdout !== COMMIT_STAGED_CONTENT) {
    return {
      pass: false,
      reason: 'committed content differs from the staged change',
      detail,
    };
  }
  return { pass: true, detail };
}

function historyTaskCheck(workDir, ctx) {
  const answerPath = path.join(workDir, HISTORY_ANSWER);
  const detail = {
    answerFile: HISTORY_ANSWER,
    expectedSubject: HISTORY_SUBJECT,
    toolCalls: ctx?.metrics?.toolCalls?.byName ?? null,
    pluginEvents: ctx?.pluginEvents?.total ?? 0,
  };
  if (!fs.existsSync(answerPath)) {
    return { pass: false, reason: `${HISTORY_ANSWER} is missing`, detail };
  }
  const lines = fs
    .readFileSync(answerPath, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim());
  if (lines.length !== 1) {
    return {
      pass: false,
      reason: `${HISTORY_ANSWER} must hold one line with a hash and subject`,
      detail,
    };
  }
  const match = /^([0-9a-fA-F]{7,40})\s+(.+)$/.exec(lines[0].trim());
  if (!match) {
    return {
      pass: false,
      reason: `${HISTORY_ANSWER} is not in the form <hash> <subject>`,
      detail,
    };
  }
  const hash = match[1];
  const subject = match[2].trim();
  detail.hashes = { given: hash, givenSubject: subject };
  const resolved = gitSafe(workDir, ['rev-parse', '--verify', `${hash}^{commit}`], ctx);
  if (!resolved.ok) {
    return { pass: false, reason: `commit hash ${hash} does not resolve`, detail };
  }
  const fullHash = resolved.stdout.trim();
  const shown = gitSafe(workDir, ['show', '-s', '--format=%s', fullHash], ctx);
  if (!shown.ok) return { pass: false, reason: 'git show failed', detail };
  const actualSubject = shown.stdout.trim();
  detail.resolved = { fullHash, subject: actualSubject };
  if (actualSubject !== HISTORY_SUBJECT || subject !== HISTORY_SUBJECT) {
    return {
      pass: false,
      reason: 'answer does not name the commit that introduced the buggy line',
      detail,
    };
  }
  return { pass: true, detail };
}

export default [
  {
    name: 'git-master',
    component: 'git-master',
    kind: 'skill',
    timeoutSec: 120,
    prompt:
      'Commit the staged change in this repository following the git-master skill. Match the commit message style used in the recent history, and leave no other changes uncommitted.',
    fixture: 'fixtures/git-master',
    prepare: commitTaskPrepare,
    check: commitTaskCheck,
  },
  {
    name: 'git-master-history',
    component: 'git-master',
    kind: 'skill',
    timeoutSec: 120,
    prompt:
      'A customer reports that src/rounding.js loses a cent when rounding totals. Which commit introduced the current rounding line? Write that commit hash and its subject on one line in answer.txt, separated by a single space.',
    fixture: 'fixtures/git-master-history',
    prepare: historyTaskPrepare,
    check: historyTaskCheck,
  },
];
