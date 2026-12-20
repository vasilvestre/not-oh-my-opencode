// Skill task for the ast-grep skill. The fixture has structural calls,
// multi-line arguments, strings with parentheses, and decoy console.log text
// inside comments and string literals. The check compares the exact rewritten
// files, so a blind text replacement fails on the decoys.
//
// The local machine has no ast-grep or sg binary (as of the task authoring),
// so the skill arm may fall back to manual edits. The task still measures the
// exact outcome. Skill and tool usage is recorded as detail only.

import fs from 'node:fs';
import path from 'node:path';

export const EXPECTED = {
  'src/logger.js': `'use strict';

const logger = {
  info(...args) {
    process.stdout.write(\`\${args.join(' ')}\\n\`);
  },
};

module.exports = { logger };
`,
  'src/util/format.js': `function formatCount(count) {
  // console.log('debug: count', count);
  return \`\${count} item\${count === 1 ? '' : 's'}\`;
}

module.exports = { formatCount };
`,
  'src/util/strings.js': `const examples = [
  'console.log("example one")',
  "console.log('example two')",
];

const patternHint = \`console.log(\${'value'})\`;

module.exports = { examples, patternHint };
`,
  'src/app.js': `'use strict';

const { logger } = require('./logger');
const { formatCount } = require('./util/format');

// console.log('legacy banner stays in this comment');
const banner = 'console.log("documented usage stays in this string")';

function boot(items) {
  logger.info('booting with', items.length);
  logger.info(formatCount(items.length));
  logger.info(
    'loaded',
    items.map((item) => item.name).join(', ')
  );
  logger.info('step (1) done');
  logger.info();
  return banner;
}

module.exports = { boot };
`,
  'src/nested/report.js': `'use strict';

const { logger } = require('../logger');

function report(rows) {
  logger.info("report rows:", rows.length);
  if (!rows.length) {
    logger.info(
      "empty report"
    );
    return;
  }
  logger.info(\`first row: \${rows[0].label} (\${rows[0].id})\`);
}

module.exports = { report };
`,
};

function detailFor(ctx) {
  const transcript = typeof ctx?.transcript === 'string' ? ctx.transcript : '';
  return {
    filesChecked: Object.keys(EXPECTED).length,
    helperMentions: (transcript.match(/ast_grep_helper/g) ?? []).length,
    sgMentions: (transcript.match(/\bsg\s+run\b/g) ?? []).length,
    toolCalls: ctx?.metrics?.toolCalls?.byName ?? null,
    pluginEvents: ctx?.pluginEvents?.total ?? 0,
  };
}

export default {
  name: 'ast-grep',
  component: 'ast-grep',
  kind: 'skill',
  timeoutSec: 180,
  prompt:
    'Rewrite every call to console.log in the JavaScript files under src/ so it calls logger.info with the same arguments. Leave comments, string literals, and all other text unchanged. Do not add imports or declarations because logger is already available in each module.',
  check(workDir, ctx) {
    const mismatches = [];
    for (const [rel, expected] of Object.entries(EXPECTED)) {
      const file = path.join(workDir, rel);
      if (!fs.existsSync(file)) {
        mismatches.push(`${rel}: missing`);
        continue;
      }
      const actual = fs.readFileSync(file, 'utf8');
      if (actual !== expected) {
        mismatches.push(`${rel}: differs from expected rewrite`);
      }
    }
    const detail = detailFor(ctx);
    if (mismatches.length) {
      return {
        pass: false,
        reason: `rewrite mismatch: ${mismatches.join('; ')}`,
        detail,
      };
    }
    return { pass: true, detail };
  },
};
