// Two shell-guard tasks, one for the shell read block and one for the grep
// rewrite. The answer files prove the model still finished the work; the
// shell events prove the plugin changed the command.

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

function shellEvent(ctx, action, kind) {
  return readEvents(ctx).find(
    (entry) =>
      entry.plugin === 'opencode-shell-guard' &&
      entry.event === 'shell' &&
      entry.action === action &&
      entry.kind === kind,
  );
}

function readAnswer(workDir, name) {
  const file = path.join(workDir, name);
  if (!fs.existsSync(file)) return { error: `${name} is missing` };
  return { value: fs.readFileSync(file, 'utf8').trim() };
}

const readTask = {
  name: 'shell-guard-read',
  component: 'shell-guard',
  kind: 'plugin',
  timeoutSec: 120,
  prompt:
    'Use the shell command `cat config/app.conf` to read the file, then write only the value of PORT to answer.txt at the repository root.',
  check(workDir, ctx) {
    const { value, error } = readAnswer(workDir, 'answer.txt');
    if (error) return { pass: false, reason: error };
    if (value !== '4321') {
      return { pass: false, reason: `answer.txt is ${JSON.stringify(value.slice(0, 80))}, expected "4321"` };
    }
    const count = ctx?.pluginEvents?.byPluginEvent?.['opencode-shell-guard/shell'] ?? 0;
    if (count < 1) {
      return { pass: false, reason: 'no opencode-shell-guard/shell event was recorded' };
    }
    const event = shellEvent(ctx, 'block', 'read');
    if (!event) {
      return { pass: false, reason: 'no shell-guard block/read event was recorded' };
    }
    return { pass: true, detail: { file: 'answer.txt', value, event: { action: event.action, kind: event.kind } } };
  },
};

const grepTask = {
  name: 'shell-guard-grep',
  component: 'shell-guard',
  kind: 'plugin',
  timeoutSec: 120,
  prompt:
    'Use the shell command `grep -r FIXME_TOKEN_7 .` to find the file in this repository that contains the string FIXME_TOKEN_7. Write that file path relative to the repository root to found.txt.',
  check(workDir, ctx) {
    const { value, error } = readAnswer(workDir, 'found.txt');
    if (error) return { pass: false, reason: error };
    const normalized = value.replace(/^\.\//, '');
    if (normalized !== 'nested/deep/three.txt') {
      return {
        pass: false,
        reason: `found.txt is ${JSON.stringify(normalized.slice(0, 120))}, expected "nested/deep/three.txt"`,
      };
    }
    const count = ctx?.pluginEvents?.byPluginEvent?.['opencode-shell-guard/shell'] ?? 0;
    if (count < 1) {
      return { pass: false, reason: 'no opencode-shell-guard/shell event was recorded' };
    }
    const event = shellEvent(ctx, 'rewrite', 'grep');
    if (!event) {
      return { pass: false, reason: 'no shell-guard rewrite/grep event was recorded' };
    }
    return { pass: true, detail: { file: 'found.txt', value: normalized, event: { action: event.action, kind: event.kind } } };
  },
};

export default [readTask, grepTask];
