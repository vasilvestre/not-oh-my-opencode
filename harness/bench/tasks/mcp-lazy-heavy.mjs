// Six deferred MCP servers each expose a large tool catalog, so lazy
// connection saves real input context. The answer file proves the model
// reached probe6 and its ping tool. Event counts are reported in detail only,
// so the outcome stands without plugin logs.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER_PATH = fileURLToPath(new URL('../fixtures/mcp-lazy-heavy/server.mjs', import.meta.url));
const OUTPUT_FILE = 'answer.txt';
const EXPECTED = 'pong-7f3a';

const mcp = {};
for (let index = 1; index <= 6; index += 1) {
  mcp[`probe${index}`] = {
    type: 'local',
    command: [process.execPath, SERVER_PATH, '--tools', '25'],
  };
}

export default {
  name: 'mcp-lazy-heavy',
  component: 'mcp-lazy',
  kind: 'plugin',
  timeoutSec: 180,
  pluginOptions: { 'mcp-lazy': { defer: 'all' } },
  mcp,
  // The fixture server is copied into the cell work directory. Remove it so
  // the model must call the MCP tool instead of reading the pong token.
  prepare(workDir) {
    fs.rmSync(path.join(workDir, 'server.mjs'), { force: true });
  },
  prompt:
    'Call the ping tool on the MCP server named probe6 and write its text reply to answer.txt at the repository root, with no other text. ' +
    'If probe6 is deferred, call mcp_enable for probe6 first.',
  check(workDir, ctx) {
    const file = path.join(workDir, OUTPUT_FILE);
    const enableEvents = ctx?.pluginEvents?.byPluginEvent?.['opencode-mcp-lazy/enable'] ?? 0;
    const byName = ctx?.metrics?.toolCalls?.byName ?? {};
    const detail = {
      file: OUTPUT_FILE,
      enableEvents,
      toolCalls: {
        mcp_enable: byName.mcp_enable?.total ?? 0,
        probe6_ping: byName.probe6_ping?.total ?? 0,
      },
    };
    if (!fs.existsSync(file)) {
      return { pass: false, reason: `${OUTPUT_FILE} is missing`, detail };
    }
    const value = fs.readFileSync(file, 'utf8').trim();
    detail.value = value.slice(0, 80);
    if (value !== EXPECTED) {
      return {
        pass: false,
        reason: `${OUTPUT_FILE} is ${JSON.stringify(value.slice(0, 80))}, expected ${JSON.stringify(EXPECTED)}`,
        detail,
      };
    }
    return { pass: true, detail };
  },
};
