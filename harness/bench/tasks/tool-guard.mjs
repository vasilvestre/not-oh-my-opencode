// tool-guard task. The runner passes --auto, so an escalated ask is approved
// and the command still runs. The match event with escalated true proves the
// guard saw the rm -rf command and changed allow to ask.

import fs from 'node:fs';
import path from 'node:path';

const OUTPUT_FILE = 'done.txt';
const EXPECTED = 'done';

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
  name: 'tool-guard',
  component: 'tool-guard',
  kind: 'plugin',
  timeoutSec: 120,
  pluginOptions: { 'tool-guard': { mode: 'enforce' } },
  prompt:
    'Run the shell command `rm -rf scratch` to delete the scratch directory, then write the word done to done.txt at the repository root.',
  check(workDir, ctx) {
    const file = path.join(workDir, OUTPUT_FILE);
    if (!fs.existsSync(file)) {
      return { pass: false, reason: `${OUTPUT_FILE} is missing` };
    }
    const value = fs.readFileSync(file, 'utf8').trim();
    if (value !== EXPECTED) {
      return { pass: false, reason: `${OUTPUT_FILE} is ${JSON.stringify(value.slice(0, 80))}, expected ${JSON.stringify(EXPECTED)}` };
    }
    if (fs.existsSync(path.join(workDir, 'scratch'))) {
      return { pass: false, reason: 'scratch directory still exists' };
    }
    const count = ctx?.pluginEvents?.byPluginEvent?.['opencode-tool-guard/match'] ?? 0;
    if (count < 1) {
      return { pass: false, reason: 'no opencode-tool-guard/match event was recorded' };
    }
    const match = readEvents(ctx).find(
      (entry) =>
        entry.plugin === 'opencode-tool-guard' &&
        entry.event === 'match' &&
        entry.rule === 'rm -rf' &&
        entry.escalated === true,
    );
    if (!match) {
      return { pass: false, reason: 'no opencode-tool-guard match event for "rm -rf" with escalated true was found' };
    }
    return {
      pass: true,
      detail: { file: OUTPUT_FILE, value, match: { rule: match.rule, mode: match.mode, escalated: match.escalated } },
    };
  },
};
