// The fixture repeats the same port line in two sections, so an anchor-based
// edit can target one line without matching duplicate text. The check demands
// the exact final file and records whether the hashline_edit tool was used.

import fs from 'node:fs';
import path from 'node:path';

export const TARGET = 'server.ini';
export const EXPECTED = `[alpha]
port=8080
host=localhost

[beta]
port=9090
host=localhost`;

export function normalize(text) {
  return text.replace(/\r\n/g, '\n').replace(/\s+$/, '');
}

export default {
  name: 'hashline-edit-duplicate-port',
  component: 'hashline-edit',
  kind: 'plugin',
  timeoutSec: 120,
  prompt:
    'In server.ini, change the port in the [beta] section from 8080 to 9090. ' +
    'Keep every other line exactly as it is.',
  check(workDir, ctx) {
    const file = path.join(workDir, TARGET);
    const byName = ctx?.metrics?.toolCalls?.byName ?? {};
    const hashlineCalls = byName.hashline_edit?.total ?? 0;
    const editCalls = byName.edit?.total ?? 0;
    const executeEvents = ctx?.pluginEvents?.byPluginEvent?.['opencode-hashline-edit/execute'] ?? 0;
    const detail = {
      file: TARGET,
      hashlineEditCalls: hashlineCalls,
      editCalls,
      executeEvents,
    };
    if (!fs.existsSync(file)) {
      return { pass: false, reason: `${TARGET} is missing`, detail };
    }
    const actual = normalize(fs.readFileSync(file, 'utf8'));
    const expected = normalize(EXPECTED);
    if (actual !== expected) {
      return { pass: false, reason: `${TARGET} does not match the expected content`, detail };
    }
    return { pass: true, detail };
  },
};
