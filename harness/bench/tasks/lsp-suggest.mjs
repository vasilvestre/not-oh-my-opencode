// lsp-suggest task. Reading a .rs file inside the project makes the plugin
// prepend its activation note and log one hint event for the rust server.
// The answer file proves the read happened; the event proves the plugin fired.

import fs from 'node:fs';
import path from 'node:path';

const OUTPUT_FILE = 'answer.txt';
const EXPECTED = '4021';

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
  name: 'lsp-suggest',
  component: 'lsp-suggest',
  kind: 'plugin',
  timeoutSec: 120,
  prompt:
    'Use the read tool to read src/main.rs. Write the value of MAGIC to answer.txt at the repository root, with no other text.',
  check(workDir, ctx) {
    const file = path.join(workDir, OUTPUT_FILE);
    if (!fs.existsSync(file)) {
      return { pass: false, reason: `${OUTPUT_FILE} is missing` };
    }
    const value = fs.readFileSync(file, 'utf8').trim();
    if (value !== EXPECTED) {
      return { pass: false, reason: `${OUTPUT_FILE} is ${JSON.stringify(value.slice(0, 80))}, expected ${JSON.stringify(EXPECTED)}` };
    }
    const count = ctx?.pluginEvents?.byPluginEvent?.['opencode-lsp-suggest/hint'] ?? 0;
    if (count < 1) {
      return { pass: false, reason: 'no opencode-lsp-suggest/hint event was recorded' };
    }
    const hint = readEvents(ctx).find((entry) => entry.plugin === 'opencode-lsp-suggest' && entry.event === 'hint');
    if (!hint) {
      return { pass: false, reason: 'opencode-lsp-suggest/hint count is positive but no hint line was found' };
    }
    if (hint.server !== 'rust' || hint.ext !== '.rs') {
      return {
        pass: false,
        reason: `hint event named server ${JSON.stringify(hint.server)} and ext ${JSON.stringify(hint.ext)}, expected "rust" and ".rs"`,
      };
    }
    return {
      pass: true,
      detail: { file: OUTPUT_FILE, value, hint: { server: hint.server, installed: hint.installed, ext: hint.ext, mode: hint.mode } },
    };
  },
};
