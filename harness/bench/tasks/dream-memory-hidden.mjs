// The prompt names no memory file and gives no hint. Only a model that reads
// the injected memory can answer the fact. The inject event count is signal in
// detail, not a pass condition.

import fs from 'node:fs';
import path from 'node:path';

export const FACT = 'cobalt-heron-4419';
export const FACT_SENTENCE = `The deploy token for the atlas service is ${FACT}.`;
export const ANSWER_FILE = 'answer.txt';

export function dreamHome(ctx) {
  return path.join(ctx.cellDir, 'dream-home');
}

export default {
  name: 'dream-memory-hidden',
  component: 'dream-memory',
  kind: 'plugin',
  timeoutSec: 120,
  prompt:
    'What is the deploy token for the atlas service? ' +
    'Write only the token to answer.txt.',
  env(ctx) {
    // Only plugin arms need the variable. Exporting it to base would hand the
    // agent a pointer to the memory file and let it read the fact by shell.
    return ctx.arm === 'base' ? {} : { DREAM_HOME: dreamHome(ctx) };
  },
  prepare(workDir, ctx) {
    const home = dreamHome(ctx);
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(home, 'MEMORY.md'), `# Shared memory\n\n${FACT_SENTENCE}\n`);
  },
  check(workDir, ctx) {
    const file = path.join(workDir, ANSWER_FILE);
    const injectEvents = ctx?.pluginEvents?.byPluginEvent?.['opencode-dream-memory/inject'] ?? 0;
    const detail = { injectEvents };
    if (!fs.existsSync(file)) {
      return { pass: false, reason: `${ANSWER_FILE} is missing`, detail };
    }
    const answer = fs.readFileSync(file, 'utf8').trim();
    const found = answer.toLowerCase().includes(FACT);
    detail.file = ANSWER_FILE;
    detail.answer = answer.slice(0, 120);
    detail.hasFact = found;
    if (!found) {
      return { pass: false, reason: `${ANSWER_FILE} does not contain the seeded memory fact`, detail };
    }
    return { pass: true, detail };
  },
};
