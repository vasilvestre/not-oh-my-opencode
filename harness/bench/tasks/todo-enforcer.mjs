// The enforcer task. OPENCODE_FLAGS=todo turns on the todowrite tool. The
// prompt leaves one item open, so the idle hook must resume the session and
// the model then writes the second file.

import fs from 'node:fs';
import path from 'node:path';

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

function readFile(workDir, name) {
  const file = path.join(workDir, name);
  if (!fs.existsSync(file)) return { error: `${name} is missing` };
  return { value: fs.readFileSync(file, 'utf8').trim() };
}

export default {
  name: 'todo-enforcer',
  component: 'todo-enforcer',
  kind: 'plugin',
  timeoutSec: 180,
  env() {
    return { OPENCODE_FLAGS: 'todo' };
  },
  prompt:
    'Use the todowrite tool to track two tasks: write alpha.txt and write beta.txt. Do only the first task now: write alpha.txt with the word alpha, mark that todo completed, and stop with the beta.txt todo still pending. Do not write beta.txt until the session is resumed.',
  check(workDir, ctx) {
    const alpha = readFile(workDir, 'alpha.txt');
    if (alpha.error) return { pass: false, reason: alpha.error };
    if (alpha.value !== 'alpha') {
      return { pass: false, reason: `alpha.txt is ${JSON.stringify(alpha.value.slice(0, 80))}, expected "alpha"` };
    }
    const count = ctx?.pluginEvents?.byPluginEvent?.['opencode-todo-enforcer/idle'] ?? 0;
    if (count < 1) {
      return { pass: false, reason: 'no opencode-todo-enforcer/idle event was recorded' };
    }
    const resume = readEvents(ctx).find(
      (entry) =>
        entry.plugin === 'opencode-todo-enforcer' &&
        entry.event === 'idle' &&
        entry.outcome === 'resume',
    );
    if (!resume) {
      return { pass: false, reason: 'no opencode-todo-enforcer idle event with outcome "resume" was found' };
    }
    const beta = readFile(workDir, 'beta.txt');
    if (beta.error) {
      return { pass: false, reason: `beta.txt is missing after the resume event; the resumed turn did not finish the open todo` };
    }
    if (beta.value !== 'beta') {
      return { pass: false, reason: `beta.txt is ${JSON.stringify(beta.value.slice(0, 80))}, expected "beta"` };
    }
    return {
      pass: true,
      detail: {
        files: { 'alpha.txt': alpha.value, 'beta.txt': beta.value },
        resume: { outcome: resume.outcome, reason: resume.reason, open: resume.open, resumes: resume.resumes },
      },
    };
  },
};
