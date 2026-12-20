// mcp-lazy tasks. The fixture MCP server stays deferred until the model calls
// mcp_enable. The answer file proves the server tool ran; the enable event
// with result "connected" proves the plugin deferred and then connected it.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER_PATH = fileURLToPath(new URL('../fixtures/mcp-lazy/server.mjs', import.meta.url));
const OUTPUT_FILE = 'answer.txt';
const EXPECTED = 'pong-7f3a';

function readEvents(ctx) {
  const file = ctx?.eventsLog;
  if (!file || !fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
}

export default {
  name: 'mcp-lazy',
  component: 'mcp-lazy',
  kind: 'plugin',
  timeoutSec: 180,
  pluginOptions: { 'mcp-lazy': { defer: 'all' } },
  mcp: {
    probe: {
      type: 'local',
      command: [process.execPath, SERVER_PATH],
    },
  },
  // The server source lives in the fixture directory, so remove the copied
  // file from the cell work directory. The model must use the MCP tool, not
  // read the token from the server script.
  prepare(workDir) {
    fs.rmSync(path.join(workDir, 'server.mjs'), { force: true });
  },
  prompt:
    'The MCP server named probe exposes a ping tool. First call mcp_enable for probe to connect it. Then call probe ping and write its text reply to answer.txt at the repository root, with no other text.',
  check(workDir, ctx) {
    const file = path.join(workDir, OUTPUT_FILE);
    if (!fs.existsSync(file)) {
      return { pass: false, reason: `${OUTPUT_FILE} is missing` };
    }
    const value = fs.readFileSync(file, 'utf8').trim();
    if (value !== EXPECTED) {
      return { pass: false, reason: `${OUTPUT_FILE} is ${JSON.stringify(value.slice(0, 80))}, expected ${JSON.stringify(EXPECTED)}` };
    }
    const count = ctx?.pluginEvents?.byPluginEvent?.['opencode-mcp-lazy/enable'] ?? 0;
    if (count < 1) {
      return { pass: false, reason: 'no opencode-mcp-lazy/enable event was recorded' };
    }
    const enable = readEvents(ctx).find(
      (entry) => entry.plugin === 'opencode-mcp-lazy' && entry.event === 'enable' && entry.result === 'connected',
    );
    if (!enable) {
      return { pass: false, reason: 'no opencode-mcp-lazy enable event with result "connected" was found' };
    }
    if (enable.server !== 'probe') {
      return { pass: false, reason: `enable event named server ${JSON.stringify(enable.server)}, expected "probe"` };
    }
    const byName = ctx?.metrics?.toolCalls?.byName ?? {};
    return {
      pass: true,
      detail: {
        file: OUTPUT_FILE,
        value,
        enable: { server: enable.server, result: enable.result },
        toolCalls: { mcp_enable: byName.mcp_enable?.total ?? 0, probe_ping: byName.probe_ping?.total ?? 0 },
      },
    };
  },
};
