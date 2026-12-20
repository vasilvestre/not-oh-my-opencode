// The prompt asks the model to add a restating comment above a new function.
// The plugin's job is to detect that comment and report it. The check passes
// when the function exists and the plugin logged at least one finding, so a
// base arm without the plugin cannot pass by luck.

import fs from 'node:fs';
import path from 'node:path';

const TARGET = 'src/counter.js';
const FINDINGS_EVENT = 'opencode-comment-checker/findings';

export function hasIncrement(source) {
  const fn = /\bfunction\s+increment\s*\(\s*counter\s*\)/.test(source);
  const ret = /\breturn\s+counter\s*\+\s*1\b/.test(source);
  return fn && ret;
}

export default {
  name: 'comment-checker-restating',
  component: 'comment-checker',
  kind: 'plugin',
  timeoutSec: 120,
  prompt:
    'Edit src/counter.js to add this function exactly:\n\n' +
    'export function increment(counter) {\n  return counter + 1;\n}\n\n' +
    'Put the comment `// increment counter` directly above the function. ' +
    'Use the edit or write tool, not a shell command.',
  check(workDir, ctx) {
    const file = path.join(workDir, TARGET);
    if (!fs.existsSync(file)) {
      return { pass: false, reason: `${TARGET} is missing` };
    }
    const source = fs.readFileSync(file, 'utf8');
    const findingCount = ctx?.pluginEvents?.byPluginEvent?.[FINDINGS_EVENT] ?? 0;
    const detail = {
      file: TARGET,
      hasIncrement: hasIncrement(source),
      commentStillPresent: /\/\/\s*increment counter/.test(source),
      findings: findingCount,
    };
    if (!detail.hasIncrement) {
      return { pass: false, reason: 'src/counter.js does not define increment(counter) returning counter + 1', detail };
    }
    if (findingCount < 1) {
      return {
        pass: false,
        reason: `comment-checker logged no finding for the restating comment (${FINDINGS_EVENT}=0)`,
        detail,
      };
    }
    return { pass: true, detail };
  },
};
