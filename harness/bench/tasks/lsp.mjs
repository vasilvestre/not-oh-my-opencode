// The model has no lsp_diagnostics tool in the base arm. The only language
// server installed here is pyright inside OpenCode's data directory, so the
// task points the plugin's documented servers option at it. The bridge sits in
// the fixture because pyright waits for a configuration notification the
// plugin client does not send. The check holds the exact fixed source and
// records whether the tool ran.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const TARGET = 'src/app.py';
export const BRIDGE = 'lsp-pyright-bridge.mjs';

const DATA_HOME = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
export const PYRIGHT = path.join(DATA_HOME, 'opencode', 'bin', 'node_modules', '.bin', 'pyright-langserver');

export const EXPECTED = `def squared(n: int) -> int:
    return n * n


def total(values: list[int]) -> int:
    return sum(squared(v) for v in values)


def main() -> None:
    result: int = total([1, 2, 3])
    print(result)`;

function normalize(text) {
  return text.replace(/\r\n/g, '\n').replace(/\s+$/, '');
}

export default {
  name: 'lsp-pyright-type',
  component: 'lsp',
  kind: 'plugin',
  timeoutSec: 180,
  prompt:
    'Run lsp_diagnostics on src/app.py to find the type error. ' +
    'Fix the incorrect annotation in src/app.py so the value stays an int, and change nothing else.',
  pluginOptions: {
    lsp: {
      timeoutMs: 30000,
      servers: {
        python: {
          command: [process.execPath, BRIDGE, PYRIGHT, '--stdio'],
          extensions: ['.py'],
          markers: ['pyproject.toml', 'setup.py', 'setup.cfg', 'requirements.txt'],
        },
      },
    },
  },
  check(workDir, ctx) {
    const file = path.join(workDir, TARGET);
    const lspCalls = ctx?.metrics?.toolCalls?.byName?.lsp_diagnostics?.total ?? 0;
    const callEvents = ctx?.pluginEvents?.byPluginEvent?.['opencode-lsp/call'] ?? 0;
    const detail = {
      file: TARGET,
      lspDiagnosticsCalls: lspCalls,
      lspCallEvents: callEvents,
    };
    if (!fs.existsSync(file)) {
      return { pass: false, reason: `${TARGET} is missing`, detail };
    }
    const actual = normalize(fs.readFileSync(file, 'utf8'));
    if (actual !== normalize(EXPECTED)) {
      const stillStr = /result\s*:\s*str\b/.test(actual);
      detail.stillAnnotatedStr = stillStr;
      return {
        pass: false,
        reason: stillStr
          ? `${TARGET} still declares result as str`
          : `${TARGET} does not match the expected fixed source`,
        detail,
      };
    }
    return { pass: true, detail };
  },
};
