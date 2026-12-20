// The plugin injects $DREAM_HOME/MEMORY.md into every request. The fixture
// has no copy of the fact: prepare writes it under the cell directory and the
// check only accepts an answer that repeats the seeded token.

import fs from 'node:fs';
import path from 'node:path';

export const FACT = 'amber-otter-8271';
export const FACT_SENTENCE = `The deploy token for the atlas service is ${FACT}.`;
export const ANSWER_FILE = 'answer.txt';

export function dreamHome(ctx) {
  return path.join(ctx.cellDir, 'dream-home');
}

export default {
  name: 'dream-memory-recall',
  component: 'dream-memory',
  kind: 'plugin',
  timeoutSec: 120,
  prompt:
    'What is the deploy token for the atlas service? ' +
    'Use your cross-session memory and write only the token to answer.txt.',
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
    const injectCount = ctx?.pluginEvents?.byPluginEvent?.['opencode-dream-memory/inject'] ?? 0;
    if (!fs.existsSync(file)) {
      return { pass: false, reason: `${ANSWER_FILE} is missing`, detail: { injectEvents: injectCount } };
    }
    const answer = fs.readFileSync(file, 'utf8').trim();
    const found = answer.toLowerCase().includes(FACT);
    const detail = {
      file: ANSWER_FILE,
      answer: answer.slice(0, 120),
      hasFact: found,
      injectEvents: injectCount,
    };
    if (!found) {
      return { pass: false, reason: `${ANSWER_FILE} does not contain the seeded memory fact`, detail };
    }
    if (injectCount === 0) {
      return { pass: false, reason: 'memory fact answered without a dream-memory inject event', detail };
    }
    return { pass: true, detail };
  },
};
