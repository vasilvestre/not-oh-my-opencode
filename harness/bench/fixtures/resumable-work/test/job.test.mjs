import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runJob } from '../src/job.mjs';

const makeWorkDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mini-job-'));
const dropWorkDir = (dir) => fs.rmSync(dir, { recursive: true, force: true });

function readManifest(workDir) {
  const text = fs.readFileSync(path.join(workDir, '.state', 'manifest'), 'utf8');
  const fields = {};
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const at = line.indexOf('=');
    assert.notEqual(at, -1, `manifest line lacks '=': ${line}`);
    fields[line.slice(0, at)] = line.slice(at + 1);
  }
  return fields;
}

test('writes a manifest with the required fields after each step', async () => {
  const workDir = makeWorkDir();
  try {
    fs.writeFileSync(path.join(workDir, 'notes.md'), 'draft\n');
    const seen = [];
    const steps = [
      { name: 'extract', run: () => seen.push('extract') },
      {
        name: 'review',
        run: () => {
          seen.push('review');
          const mid = readManifest(workDir);
          assert.equal(mid.step, 'extract');
          assert.equal(mid.round, '1');
        },
      },
    ];
    await runJob({ workDir, base: '4f0c2a1', branch: 'fix/42', session: 'ses_abc123', artifacts: ['notes.md'], steps });
    assert.deepEqual(seen, ['extract', 'review']);
    const manifest = readManifest(workDir);
    assert.equal(manifest.step, 'review');
    assert.equal(manifest.round, '1');
    assert.equal(manifest.base, '4f0c2a1');
    assert.equal(manifest.branch, 'fix/42');
    assert.equal(manifest.artifacts, 'notes.md');
    assert.equal(manifest.session, 'ses_abc123');
    assert.match(manifest.updated, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
    assert.ok(!Number.isNaN(Date.parse(manifest.updated)));
    assert.deepEqual(
      fs.readdirSync(path.join(workDir, '.state')).filter((name) => name !== 'manifest'),
      [],
    );
  } finally {
    dropWorkDir(workDir);
  }
});

test('skips completed steps when the job runs again', async () => {
  const workDir = makeWorkDir();
  try {
    const runs = [];
    const options = {
      workDir,
      base: '4f0c2a1',
      branch: 'fix/42',
      session: 'ses_abc123',
      artifacts: [],
      steps: [
        { name: 'extract', run: () => runs.push('extract') },
        { name: 'render', run: () => runs.push('render') },
      ],
    };
    await runJob(options);
    await runJob({
      ...options,
      steps: [
        { name: 'extract', run: () => runs.push('extract-again') },
        { name: 'render', run: () => runs.push('render-again') },
      ],
    });
    assert.deepEqual(runs, ['extract', 'render']);
    const manifest = readManifest(workDir);
    assert.equal(manifest.step, 'render');
    assert.equal(manifest.round, '2');
  } finally {
    dropWorkDir(workDir);
  }
});

test('resumes after a crash without repeating the outward side effect', async () => {
  const workDir = makeWorkDir();
  try {
    const outbox = path.join(workDir, 'outbox.log');
    const runs = [];
    const makeSteps = () => [
      { name: 'extract', run: () => runs.push('extract') },
      {
        name: 'publish',
        run: () => {
          runs.push('publish');
          fs.appendFileSync(outbox, 'published fix/42\n');
        },
      },
      { name: 'report', run: () => runs.push('report') },
    ];
    const options = { workDir, base: '4f0c2a1', branch: 'fix/42', session: 'ses_abc123', artifacts: [] };
    await assert.rejects(runJob({ ...options, steps: makeSteps(), stopAfter: 'publish' }), /simulated crash after publish/);
    assert.equal(readManifest(workDir).step, 'publish');
    assert.equal(fs.readFileSync(outbox, 'utf8'), 'published fix/42\n');
    await runJob({ ...options, steps: makeSteps() });
    assert.deepEqual(runs, ['extract', 'publish', 'report']);
    assert.equal(fs.readFileSync(outbox, 'utf8'), 'published fix/42\n');
    const manifest = readManifest(workDir);
    assert.equal(manifest.step, 'report');
    assert.equal(manifest.round, '2');
  } finally {
    dropWorkDir(workDir);
  }
});
