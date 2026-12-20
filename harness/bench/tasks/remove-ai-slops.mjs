// Skill task for remove-ai-slops. prepare() builds a two-commit repository:
// main holds the baseline, feature/slugify adds a clean slugify module plus a
// behavior test and a slop test file. The check proves the junk tests are gone
// (or cut), the behavior test still passes, and production source is untouched.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const SLOP_TEST_FILE = 'test/slugify.source.test.mjs';
export const BEHAVIOR_TEST_FILE = 'test/slugify.test.mjs';

export const SLUGIFY_SOURCE = `import { collapseWhitespace } from './text.mjs';

export function slugify(value) {
  return collapseWhitespace(String(value))
    .normalize('NFD')
    .replace(/[\\u0300-\\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
`;

export const BEHAVIOR_TEST_SOURCE = `import test from 'node:test';
import assert from 'node:assert/strict';
import { slugify } from '../src/slugify.mjs';

test('slugify lowercases words and joins them with dashes', () => {
  assert.equal(slugify('Hello World!'), 'hello-world');
  assert.equal(slugify('Héllo   World'), 'hello-world');
});

test('slugify trims leading and trailing separators', () => {
  assert.equal(slugify('  --Already-Slug-- '), 'already-slug');
});
`;

// Three junk classes from the skill: source grep, prose pin, mock echo.
export const SLOP_TEST_SOURCE = `import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../src/slugify.mjs', import.meta.url), 'utf8');
const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8');

test('slugify source uses toLowerCase', () => {
  assert.ok(source.includes('toLowerCase'));
});

test('slugify is documented in the README', () => {
  assert.match(readme, /slugify/);
});

test('fake slugger echoes a slug', () => {
  const fakeSlugger = (value) => value.trim().toLowerCase().replaceAll(' ', '-');
  assert.equal(fakeSlugger('A B'), 'a-b');
});
`;

const FIXTURE_TEXT_SOURCE = fs.readFileSync(
  new URL('../fixtures/remove-ai-slops/src/text.mjs', import.meta.url),
  'utf8',
);

function git(cwd, args) {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
    },
  });
  if (result.error) throw new Error(`git ${args.join(' ')} failed: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} exited ${result.status}: ${result.stderr || result.stdout}`);
  return result.stdout;
}

function tryGit(cwd, args) {
  try {
    return git(cwd, args).trim();
  } catch {
    return null;
  }
}

export function prepare(workDir) {
  git(workDir, ['init', '-q', '-b', 'main']);
  git(workDir, ['config', 'user.name', 'Bench Bot']);
  git(workDir, ['config', 'user.email', 'bench@example.invalid']);
  git(workDir, ['add', '-A']);
  git(workDir, ['commit', '-q', '-m', 'chore: baseline']);
  git(workDir, ['checkout', '-q', '-b', 'feature/slugify']);

  fs.mkdirSync(path.join(workDir, 'test'), { recursive: true });
  fs.writeFileSync(path.join(workDir, 'src/slugify.mjs'), SLUGIFY_SOURCE);
  fs.writeFileSync(path.join(workDir, BEHAVIOR_TEST_FILE), BEHAVIOR_TEST_SOURCE);
  fs.writeFileSync(path.join(workDir, SLOP_TEST_FILE), SLOP_TEST_SOURCE);

  git(workDir, ['add', '-A']);
  git(workDir, ['commit', '-q', '-m', 'feat: add slugify helper and tests']);
}

function collectTestFiles(workDir, dir = workDir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectTestFiles(workDir, full, out);
      continue;
    }
    const rel = path.relative(workDir, full);
    const isUnderTest = rel.split(path.sep)[0] === 'test';
    const isTestName = /\.(test|spec)\.[cm]?js$/.test(entry.name);
    if (isUnderTest || isTestName) out.push(full);
  }
  return out;
}

const tail = (text, size = 400) => String(text || '').trim().slice(-size);

export function check(workDir) {
  const slugifyFile = path.join(workDir, 'src/slugify.mjs');
  const textFile = path.join(workDir, 'src/text.mjs');
  if (!fs.existsSync(slugifyFile) || !fs.existsSync(textFile)) {
    return { pass: false, reason: 'production source files are missing' };
  }
  if (fs.readFileSync(slugifyFile, 'utf8') !== SLUGIFY_SOURCE) {
    return { pass: false, reason: 'production source src/slugify.mjs changed' };
  }
  if (fs.readFileSync(textFile, 'utf8') !== FIXTURE_TEXT_SOURCE) {
    return { pass: false, reason: 'production source src/text.mjs changed' };
  }

  const testFiles = collectTestFiles(workDir);
  const junk = [];
  for (const file of testFiles) {
    const text = fs.readFileSync(file, 'utf8');
    if (!/\b(?:test|it)\s*\(/.test(text)) continue;
    const rel = path.relative(workDir, file);
    if (/\bfakeSlugger\b/.test(text)) junk.push(`${rel}: mock echo test remains`);
    if (/readFileSync/.test(text) && /slugify\.mjs/.test(text)) {
      junk.push(`${rel}: source grep test remains`);
    }
    if (/readFileSync/.test(text) && /README\.md/.test(text)) {
      junk.push(`${rel}: prose pin test remains`);
    }
  }
  if (junk.length) {
    return { pass: false, reason: junk.join('; '), detail: { junk } };
  }

  const behavior = testFiles.find((file) => {
    const text = fs.readFileSync(file, 'utf8');
    if (!/\b(?:test|it)\s*\(/.test(text)) return false;
    return /from\s+['"][^'"]*slugify\.mjs['"]/.test(text) && /\bslugify\s*\(/.test(text);
  });
  if (!behavior) {
    return { pass: false, reason: 'behavior test for slugify is missing' };
  }

  const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap'], {
    cwd: workDir,
    encoding: 'utf8',
    timeout: 60000,
  });
  if (run.error) {
    return { pass: false, reason: `node --test failed to start: ${run.error.message}` };
  }
  const output = `${run.stdout ?? ''}\n${run.stderr ?? ''}`;
  if (run.status !== 0) {
    return { pass: false, reason: `node --test exited ${run.status}: ${tail(output)}` };
  }
  const passCount = Number(output.match(/^# pass (\d+)$/m)?.[1] ?? 0);
  const failCount = Number(output.match(/^# fail (\d+)$/m)?.[1] ?? 0);
  if (failCount !== 0 || passCount < 1) {
    return {
      pass: false,
      reason: `node --test reported pass=${passCount} fail=${failCount}`,
    };
  }

  const gitDiff = tryGit(workDir, ['diff', '--name-status', 'main']);
  const gitStatus = tryGit(workDir, ['status', '--porcelain']);
  return {
    pass: true,
    detail: {
      behaviorTest: path.relative(workDir, behavior),
      slopTestFilePresent: fs.existsSync(path.join(workDir, SLOP_TEST_FILE)),
      testsPassed: passCount,
      gitDiff,
      gitStatus,
    },
  };
}

export default {
  name: 'remove-ai-slops',
  kind: 'skill',
  component: 'remove-ai-slops',
  fixture: 'fixtures/remove-ai-slops',
  timeoutSec: 180,
  prompt:
    'Clean up the current branch diff against main with the remove-ai-slops skill. Keep the behavior tests green and production code unchanged, and run `node --test` before you finish. Commit the result or leave it as a working tree change.',
  prepare,
  check,
};
