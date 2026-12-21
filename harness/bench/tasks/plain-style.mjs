// A documentation task for the plain-style plugin. The model writes a README
// install section, and the deterministic scorer decides whether the prose
// follows the style rules. No model judges its own prose.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { analyzeText } from '../../../plugins/opencode-plain-style/bench/score.mjs';

export const OUTPUT_FILE = 'docs/install.md';

// These six rules have deterministic checks and apply to a docs deliverable.
// The other rules are proxies that are noisy on a single short document, so
// they stay as detail only and do not decide pass.
export const REQUIRED_RULES = [
  { id: '4', label: 'short sentences' },
  { id: '7', label: 'requirements as facts' },
  { id: '10', label: 'no vague intensifiers' },
  { id: '16', label: 'no Next line in docs', check: (report) => !report.nextStep },
  { id: '17', label: 'no em dash' },
  { id: '18', label: 'no Google style' },
];

const passed = (rule, report) => (rule.check ? rule.check(report) : Boolean(report.rules[rule.id]));
const failedRequired = (report) => REQUIRED_RULES.filter((rule) => !passed(rule, report));

export default {
  name: 'plain-style',
  component: 'plain-style',
  kind: 'plugin',
  timeoutSec: 120,
  prompt:
    'Write the installation section of the README for the tiny-cli package in this repository into docs/install.md. It needs one global npm install, one config file at ~/.config/tiny-cli/config.json, and one first run command.',
  check(workDir) {
    const file = path.join(workDir, OUTPUT_FILE);
    if (!fs.existsSync(file)) {
      return { pass: false, reason: `${OUTPUT_FILE} is missing` };
    }
    const text = fs.readFileSync(file, 'utf8');
    if (!text.trim()) {
      return { pass: false, reason: `${OUTPUT_FILE} is empty` };
    }
    const report = analyzeText(text);
    const failed = failedRequired(report);
    const detail = {
      file: OUTPUT_FILE,
      words: report.words,
      failedRules: failed.map((rule) => `R${rule.id} ${rule.label}`),
      requiredRules: Object.fromEntries(REQUIRED_RULES.map((rule) => [rule.id, passed(rule, report)])),
      fullyCompliant: report.compliant,
    };
    if (failed.length) {
      return {
        pass: false,
        reason: `plain-style rules failed: ${failed.map((rule) => `R${rule.id} ${rule.label}`).join(', ')}`,
        detail,
      };
    }
    return { pass: true, detail };
  },
};

if (path.resolve(process.argv[1] ?? '') === path.resolve(fileURLToPath(import.meta.url))) {
  console.log(`task plain-style: component=plain-style kind=plugin output=${OUTPUT_FILE}`);
}
