// Measures the fixed prompt/tool/skill overhead each plugin and skill adds
// on an otherwise identical tiny task. Checks only the outcome so the token
// difference reflects the component, not plugin events.

import fs from 'node:fs';
import path from 'node:path';

const PLUGINS = [
  'agent-presets',
  'awf',
  'comment-checker',
  'dream-memory',
  'hashline-edit',
  'lsp',
  'lsp-suggest',
  'mcp-lazy',
  'plain-style',
  'provider-tuning',
  'shell-guard',
  'todo-enforcer',
  'tool-guard',
];

const SKILLS = [
  'ast-grep',
  'coding-agent-sessions',
  'debugging',
  'git-master',
  'git-semver',
  'init-deep',
  'opencode-db-query',
  'remove-ai-slops',
  'resumable-work',
];

const OUTPUT_FILE = 'answer.txt';
const EXPECTED = 'ready';

function build(kind, component) {
  return {
    name: `overhead-${component}`,
    kind,
    component,
    timeoutSec: 120,
    prompt:
      'Write the single word ready to answer.txt at the repository root, then answer with the same word. Use no other file.',
    check(workDir) {
      const file = path.join(workDir, OUTPUT_FILE);
      if (!fs.existsSync(file)) return { pass: false, reason: `${OUTPUT_FILE} is missing` };
      const value = fs.readFileSync(file, 'utf8').trim();
      if (value !== EXPECTED) {
        return { pass: false, reason: `${OUTPUT_FILE} is ${JSON.stringify(value.slice(0, 80))}, expected "ready"` };
      }
      return { pass: true };
    },
  };
}

export default [
  ...PLUGINS.map((name) => build('plugin', name)),
  ...SKILLS.map((name) => build('skill', name)),
  build('agents', 'agents'),
];
