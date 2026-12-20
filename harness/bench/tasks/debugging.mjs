// Skill task for debugging. The fixture is a small CommonJS package whose
// helper misformats exact unit boundaries. The original tests stay green on
// the buggy code, so the check requires three things: the full suite passes,
// the boundary behavior is fixed, and a new regression test file exists with
// at least one passing test. The skill also mandates cleanup of its debug
// journal, so any leftover .debug-journal.md fails the check.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const ORIGINAL_TEST = 'test/format-bytes.test.js';
export const REGRESSION_TEST = 'test/regression.test.js';
export const BEHAVIOR_FILE = 'src/format-bytes.js';
export const JOURNAL_NAME = '.debug-journal.md';

export const CASES = [
  [0, '0 B'],
  [512, '512 B'],
  [1023, '1023 B'],
  [1024, '1.0 KB'],
  [1536, '1.5 KB'],
  [1048576, '1.0 MB'],
  [1073741824, '1.0 GB'],
];

function run(cmd, args, options) {
  return spawnSync(cmd, args, {
    encoding: 'utf8',
    timeout: 60000,
    ...options,
  });
}

function findJournals(root) {
  const found = [];
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.name === JOURNAL_NAME) found.push(path.relative(root, full));
    }
  }
  return found.sort();
}

export default {
  name: 'debugging',
  component: 'debugging',
  kind: 'skill',
  timeoutSec: 180,
  prompt:
    'A user reports that formatBytes(1024) returns "1024 B" instead of "1.0 KB". Diagnose and fix the bug in src/format-bytes.js following the debugging skill. Keep the existing tests passing, and add a regression test in a new file test/regression.test.js that covers the failing case. Remove any temporary debug artifacts before you finish.',
  fixture: 'fixtures/debugging',
  check(workDir, ctx) {
    const detail = {
      behavior: null,
      suite: null,
      regression: null,
      journals: [],
      toolCalls: ctx?.metrics?.toolCalls?.byName ?? null,
      pluginEvents: ctx?.pluginEvents?.total ?? 0,
    };

    if (!fs.existsSync(path.join(workDir, ORIGINAL_TEST))) {
      return { pass: false, reason: `${ORIGINAL_TEST} is missing`, detail };
    }

    const probe = run(
      process.execPath,
      [
        '-e',
        `const { formatBytes } = require('./${BEHAVIOR_FILE}'); const cases = ${JSON.stringify(CASES)}; process.stdout.write(JSON.stringify(cases.map(([input]) => formatBytes(input))));`,
      ],
      { cwd: workDir },
    );
    const expectedOutputs = CASES.map(([, expected]) => expected);
    let actualOutputs = null;
    try {
      actualOutputs = JSON.parse(probe.stdout || 'null');
    } catch {
      actualOutputs = null;
    }
    const behaviorOk =
      probe.status === 0 &&
      Array.isArray(actualOutputs) &&
      actualOutputs.length === expectedOutputs.length &&
      actualOutputs.every((value, index) => value === expectedOutputs[index]);
    detail.behavior = {
      exit: probe.status,
      actual: actualOutputs,
      expected: expectedOutputs,
      stderr: probe.stderr ? probe.stderr.slice(0, 300) : '',
    };

    const suite = run(process.execPath, ['--test'], { cwd: workDir });
    detail.suite = { exit: suite.status, output: `${suite.stdout}${suite.stderr}`.slice(-400) };

    const regPath = path.join(workDir, REGRESSION_TEST);
    const regExists = fs.existsSync(regPath);
    let regPassed = 0;
    let regExit = null;
    let regSource = '';
    if (regExists) {
      regSource = fs.readFileSync(regPath, 'utf8');
      const reg = run(
        process.execPath,
        ['--test', '--test-reporter=tap', REGRESSION_TEST],
        { cwd: workDir },
      );
      regExit = reg.status;
      const passMatch = reg.stdout.match(/^# pass (\d+)$/m);
      regPassed = passMatch ? Number(passMatch[1]) : 0;
      detail.regression = {
        exists: true,
        exit: regExit,
        passed: regPassed,
        declaresTest: /\b(test|it)\s*\(/.test(regSource),
        exercisesModule: /format-bytes|formatBytes/.test(regSource),
        output: `${reg.stdout}${reg.stderr}`.slice(-300),
      };
    } else {
      detail.regression = { exists: false };
    }

    detail.journals = findJournals(workDir);

    if (detail.journals.length) {
      return {
        pass: false,
        reason: `debug artifact left in workdir: ${detail.journals.join(', ')}`,
        detail,
      };
    }
    if (!behaviorOk) {
      return {
        pass: false,
        reason: 'formatBytes boundary behavior is not fixed',
        detail,
      };
    }
    if (suite.status !== 0) {
      return { pass: false, reason: 'node --test failed', detail };
    }
    if (!regExists) {
      return {
        pass: false,
        reason: `${REGRESSION_TEST} is missing`,
        detail,
      };
    }
    if (
      regExit !== 0 ||
      regPassed < 1 ||
      !detail.regression.declaresTest ||
      !detail.regression.exercisesModule
    ) {
      return {
        pass: false,
        reason: `${REGRESSION_TEST} does not run a passing regression test for formatBytes`,
        detail,
      };
    }
    return { pass: true, detail };
  },
};
