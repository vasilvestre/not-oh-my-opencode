// Skill task for init-deep. The fixture is a tiny multi-directory repository.
// The check reads only the generated root AGENTS.md and scores the sections
// and concrete facts the skill requires. It does not compare exact bytes.

import fs from 'node:fs';
import path from 'node:path';

export const AGENTS_FILE = 'AGENTS.md';
export const REQUIRED_SECTIONS = [
  'OVERVIEW',
  'STRUCTURE',
  'WHERE TO LOOK',
  'CONVENTIONS',
  'ANTI-PATTERNS',
  'COMMANDS',
  'NOTES',
];
export const MIN_LINES = 40;
export const MAX_LINES = 200;

// Facts that only a reader of this fixture can write down.
const PATH_FACTS = [
  'src/parser',
  'src/format',
  'bin/tinyparse.mjs',
  'scripts/lint.mjs',
  '.tinyparserrc.json',
  'lexer.mjs',
  'parse.mjs',
  'render.mjs',
  'test/parse.test.mjs',
  'tinyparse',
];
const COMMAND_FACTS = [
  'node --test',
  'node bin/tinyparse.mjs',
  'node scripts/lint.mjs',
  'npm test',
  'npm run lint',
  'npm run parse',
];

// The skill template uses braces for placeholders. A file that still holds
// them copied the template instead of documenting the repository.
const TEMPLATE_PLACEHOLDERS = [
  '{timestamp}',
  '{short sha}',
  '{one or two sentences',
  '{non-obvious purpose',
  '{deviations from the language default',
  '{forbidden here',
  '{gotchas}',
  '{dev, test, build, release}',
];

const headingOf = (line) => line.match(/^#{1,3}\s+(.+?)\s*$/)?.[1]?.trim() ?? null;

function sectionBody(lines, name) {
  const start = lines.findIndex((line) => {
    const heading = headingOf(line);
    return heading !== null && heading.toUpperCase().startsWith(name);
  });
  if (start === -1) return null;
  const body = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^#{1,3}\s+/.test(lines[i])) break;
    body.push(lines[i]);
  }
  return body.join('\n').trim();
}

const isPlaceholderBody = (body) => !body || /^(none|n\/a|nothing|todo)\.?$/i.test(body);

export function check(workDir) {
  const file = path.join(workDir, AGENTS_FILE);
  if (!fs.existsSync(file)) {
    return { pass: false, reason: `${AGENTS_FILE} is missing` };
  }
  const text = fs.readFileSync(file, 'utf8');
  if (!text.trim()) {
    return { pass: false, reason: `${AGENTS_FILE} is empty` };
  }
  const lines = text.replace(/\r?\n$/, '').split(/\r?\n/);
  const lower = text.toLowerCase();

  const foundSections = REQUIRED_SECTIONS.filter((name) =>
    lines.some((line) => {
      const heading = headingOf(line);
      return heading !== null && heading.toUpperCase().startsWith(name);
    }),
  );
  const missingSections = REQUIRED_SECTIONS.filter((name) => !foundSections.includes(name));
  if (missingSections.length) {
    return {
      pass: false,
      reason: `missing sections: ${missingSections.join(', ')}`,
      detail: { lineCount: lines.length, foundSections },
    };
  }

  const placeholders = TEMPLATE_PLACEHOLDERS.filter((token) => lower.includes(token.toLowerCase()));
  if (placeholders.length) {
    return {
      pass: false,
      reason: `template placeholders left in ${AGENTS_FILE}: ${placeholders.join(', ')}`,
      detail: { lineCount: lines.length, placeholders },
    };
  }

  if (lines.length < MIN_LINES || lines.length > MAX_LINES) {
    return {
      pass: false,
      reason: `${AGENTS_FILE} has ${lines.length} lines, expected ${MIN_LINES} to ${MAX_LINES}`,
      detail: { lineCount: lines.length },
    };
  }

  const emptyBodies = ['WHERE TO LOOK', 'ANTI-PATTERNS', 'COMMANDS'].filter((name) =>
    isPlaceholderBody(sectionBody(lines, name)),
  );
  if (emptyBodies.length) {
    return {
      pass: false,
      reason: `sections have no concrete content: ${emptyBodies.join(', ')}`,
      detail: { lineCount: lines.length },
    };
  }

  const pathHits = PATH_FACTS.filter((fact) => lower.includes(fact.toLowerCase()));
  const commandHits = COMMAND_FACTS.filter((fact) => lower.includes(fact.toLowerCase()));
  const distinctFacts = [...new Set([...pathHits, ...commandHits])];
  if (!pathHits.length || !commandHits.length || distinctFacts.length < 3) {
    return {
      pass: false,
      reason:
        'file lacks concrete repository facts; expected at least one fixture path, one real command and three distinct facts',
      detail: { lineCount: lines.length, pathHits, commandHits },
    };
  }

  return {
    pass: true,
    detail: {
      lineCount: lines.length,
      sections: foundSections,
      pathHits,
      commandHits,
    },
  };
}

export default {
  name: 'init-deep',
  kind: 'skill',
  component: 'init-deep',
  fixture: 'fixtures/init-deep',
  timeoutSec: 180,
  prompt:
    'Generate the hierarchical AGENTS.md knowledge base for this repository, following the init-deep skill. Write the root AGENTS.md and any subdirectory AGENTS.md files the skill calls for.',
  check,
};
