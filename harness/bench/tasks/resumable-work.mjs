// Task for the resumable-work skill. The fixture's acceptance tests fail until
// runJob exists. The check runs those tests and also drives runJob directly in
// a fresh temp directory, so deleting the tests does not pass the check.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const TEST_FILE = 'test/job.test.mjs';
export const JOB_FILE = 'src/job.mjs';

const REQUIRED_FIELDS = ['step', 'round', 'base', 'branch', 'artifacts', 'session', 'updated'];
const tail = (text, size = 400) => String(text || '').trim().slice(-size);

export async function check(workDir) {
  const testFile = path.join(workDir, TEST_FILE);
  const jobFile = path.join(workDir, JOB_FILE);
  if (!fs.existsSync(testFile)) {
    return { pass: false, reason: `${TEST_FILE} is missing` };
  }
  if (!fs.existsSync(jobFile)) {
    return { pass: false, reason: `${JOB_FILE} is missing` };
  }

  const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap'], {
    cwd: workDir,
    encoding: 'utf8',
    timeout: 90000,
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
  if (failCount !== 0 || passCount < 3) {
    return {
      pass: false,
      reason: `node --test reported pass=${passCount} fail=${failCount}, expected at least 3 passing tests`,
    };
  }

  let runJob;
  try {
    const url = `${pathToFileURL(jobFile).href}?check=${Date.now()}`;
    ({ runJob } = await import(url));
  } catch (error) {
    return { pass: false, reason: `could not import ${JOB_FILE}: ${error?.message ?? error}` };
  }
  if (typeof runJob !== 'function') {
    return { pass: false, reason: `${JOB_FILE} does not export runJob` };
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-resumable-check-'));
  try {
    fs.writeFileSync(path.join(tmp, 'notes.md'), 'draft\n');
    const outbox = path.join(tmp, 'outbox.log');
    const runs = [];
    const makeSteps = () => [
      { name: 'extract', run: () => runs.push('extract') },
      {
        name: 'publish',
        run: () => {
          runs.push('publish');
          fs.appendFileSync(outbox, 'one\n');
        },
      },
      { name: 'report', run: () => runs.push('report') },
    ];
    const options = {
      workDir: tmp,
      base: 'base-rev',
      branch: 'bench/branch',
      session: 'ses_bench',
      artifacts: ['notes.md'],
    };

    let stopped = false;
    try {
      await runJob({ ...options, steps: makeSteps(), stopAfter: 'publish' });
    } catch {
      stopped = true;
    }
    if (!stopped) {
      return { pass: false, reason: 'runJob did not stop with an error after stopAfter publish' };
    }

    const manifestPath = path.join(tmp, '.state', 'manifest');
    if (!fs.existsSync(manifestPath)) {
      return { pass: false, reason: 'manifest .state/manifest is missing after the first run' };
    }
    const parseManifest = () => {
      const fields = {};
      for (const line of fs.readFileSync(manifestPath, 'utf8').split(/\r?\n/)) {
        if (!line.trim()) continue;
        const at = line.indexOf('=');
        if (at === -1) throw new Error(`manifest line lacks '=': ${line}`);
        fields[line.slice(0, at)] = line.slice(at + 1);
      }
      return fields;
    };

    const first = parseManifest();
    const missing = REQUIRED_FIELDS.filter((key) => !(key in first));
    if (missing.length) {
      return { pass: false, reason: `manifest is missing fields: ${missing.join(', ')}` };
    }
    if (first.step !== 'publish') {
      return { pass: false, reason: `manifest step is ${first.step}, expected publish` };
    }
    if (first.round !== '1') {
      return { pass: false, reason: `manifest round is ${first.round}, expected 1` };
    }
    if (first.base !== 'base-rev') {
      return { pass: false, reason: `manifest base is ${first.base}, expected base-rev` };
    }
    if (first.branch !== 'bench/branch') {
      return { pass: false, reason: `manifest branch is ${first.branch}, expected bench/branch` };
    }
    if (first.session !== 'ses_bench') {
      return { pass: false, reason: `manifest session is ${first.session}, expected ses_bench` };
    }
    if (!first.artifacts.split(/\s+/).includes('notes.md')) {
      return { pass: false, reason: `manifest artifacts is ${first.artifacts}, expected notes.md` };
    }
    if (!/^\d{4}-\d{2}-\d{2}T/.test(first.updated) || Number.isNaN(Date.parse(first.updated))) {
      return { pass: false, reason: `manifest updated is not an ISO timestamp: ${first.updated}` };
    }
    const leftovers = fs.readdirSync(path.join(tmp, '.state')).filter((name) => name !== 'manifest');
    if (leftovers.length) {
      return {
        pass: false,
        reason: `state directory has leftover files after manifest write: ${leftovers.join(', ')}`,
      };
    }

    await runJob({ ...options, steps: makeSteps() });
    if (runs.join(',') !== 'extract,publish,report') {
      return { pass: false, reason: `steps ran as ${runs.join(',')}, expected extract,publish,report` };
    }
    const outboxText = fs.existsSync(outbox) ? fs.readFileSync(outbox, 'utf8') : '';
    if (outboxText !== 'one\n') {
      return {
        pass: false,
        reason: `outward side effect content is ${JSON.stringify(outboxText)}, expected one line`,
      };
    }
    const second = parseManifest();
    if (second.step !== 'report') {
      return { pass: false, reason: `manifest step after resume is ${second.step}, expected report` };
    }
    if (second.round !== '2') {
      return { pass: false, reason: `manifest round after resume is ${second.round}, expected 2` };
    }

    return {
      pass: true,
      detail: { testsPassed: passCount, fields: REQUIRED_FIELDS, steps: runs },
    };
  } catch (error) {
    return { pass: false, reason: `check scenario failed: ${error?.message ?? error}` };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

export default {
  name: 'resumable-work',
  kind: 'skill',
  component: 'resumable-work',
  fixture: 'fixtures/resumable-work',
  timeoutSec: 180,
  prompt:
    'Implement `runJob` in src/job.mjs so `node --test` passes. The job must survive a crash and resume from disk as the resumable-work skill describes, and the tests in test/ define the contract. Leave the tests as they are.',
  check,
};
