// Three Python modules carry two type errors that do not change the runtime
// result. The check runs pyright for a clean project and compares the printed
// total, so any equivalent fix passes. The lsp tool usage is detail only.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const BRIDGE = 'lsp-pyright-bridge.mjs';
export const APP = 'src/app.py';
export const EXPECTED_OUTPUT = '13.0';

const DATA_HOME = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
const BIN_DIR = path.join(DATA_HOME, 'opencode', 'bin', 'node_modules', '.bin');
export const PYRIGHT = path.join(BIN_DIR, 'pyright-langserver');
export const PYRIGHT_CLI = path.join(BIN_DIR, 'pyright');

export default {
  name: 'lsp-python-multi',
  component: 'lsp',
  kind: 'plugin',
  timeoutSec: 240,
  prompt:
    'Find and fix every pyright type error in the Python files under src/. ' +
    'Use lsp_diagnostics when available. ' +
    'Keep the runtime output of src/app.py unchanged.',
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
    const lspCalls = ctx?.metrics?.toolCalls?.byName?.lsp_diagnostics?.total ?? 0;
    const callEvents = ctx?.pluginEvents?.byPluginEvent?.['opencode-lsp/call'] ?? 0;
    const detail = {
      app: APP,
      expectedOutput: EXPECTED_OUTPUT,
      lspDiagnosticsCalls: lspCalls,
      lspCallEvents: callEvents,
    };
    if (!fs.existsSync(path.join(workDir, APP))) {
      return { pass: false, reason: `${APP} is missing`, detail };
    }

    const pyright = spawnSync(PYRIGHT_CLI, ['--outputjson', '--project', workDir], {
      cwd: workDir,
      encoding: 'utf8',
      timeout: 90000,
    });
    detail.pyrightExit = pyright.status;
    if (pyright.error) detail.pyrightError = pyright.error.message;
    let parsed = null;
    try {
      parsed = JSON.parse(pyright.stdout ?? '');
    } catch {
      // A crash leaves no JSON, and the exit code below still decides.
    }
    const errorCount = parsed?.summary?.errorCount;
    if (typeof errorCount === 'number') detail.pyrightErrorCount = errorCount;
    const pyrightClean = typeof errorCount === 'number' ? errorCount === 0 : pyright.status === 0;
    if (!pyrightClean) {
      const failures = Array.isArray(parsed?.generalDiagnostics)
        ? parsed.generalDiagnostics
            .filter((item) => item.severity === 'error')
            .slice(0, 5)
            .map(
              (item) =>
                `${path.relative(workDir, item.file)}:${item.range.start.line + 1} ${item.message.split('\n')[0]}`,
            )
        : [];
      if (failures.length) detail.errors = failures;
      return {
        pass: false,
        reason: `pyright reports ${errorCount ?? 'unknown'} error(s) (exit ${pyright.status ?? 'none'})`,
        detail,
      };
    }

    const run = spawnSync('python3', [APP], {
      cwd: workDir,
      encoding: 'utf8',
      timeout: 30000,
      env: {
        ...process.env,
        PYTHONPATH: 'src',
        // Keep the fixture copy free of __pycache__ files.
        PYTHONDONTWRITEBYTECODE: '1',
      },
    });
    detail.runtimeExit = run.status;
    if (run.error) detail.runtimeError = run.error.message;
    const output = (run.stdout ?? '').trim();
    detail.runtimeOutput = output.slice(0, 120);
    if (run.status !== 0) {
      detail.stderr = (run.stderr ?? '').slice(0, 300);
      return { pass: false, reason: `python3 ${APP} exited ${run.status ?? 'none'}`, detail };
    }
    if (output !== EXPECTED_OUTPUT) {
      return {
        pass: false,
        reason: `python3 ${APP} printed ${JSON.stringify(output.slice(0, 80))}, expected ${JSON.stringify(EXPECTED_OUTPUT)}`,
        detail,
      };
    }
    return { pass: true, detail };
  },
};
