// The awf plugin discovers installed workflows and registers awf_run. The
// fixture supplies the workflow file the catalog reads for the installed
// `vasilvestre` pack name, with a single shell step that writes a small file.
// The check requires the plugin's run event and the file the workflow writes.

import fs from 'node:fs';
import path from 'node:path';

export const OUTPUT_FILE = 'awf-state/awf-result.txt';
export const OUTPUT_TEXT = 'awf-benchmark-ok';
export const RUN_EVENT = 'opencode-awf/run';

export default {
  name: 'awf-run-mail-recap',
  component: 'awf',
  kind: 'plugin',
  timeoutSec: 120,
  prompt:
    'Call the awf_run tool with workflow mail-recap and no inputs. ' +
    'Do not run awf from the shell. When the tool starts the workflow, end your turn.',
  pluginOptions: {
    awf: {
      packsDir: 'awf-packs',
      workflowsDir: 'awf-workflows',
      stateDir: 'awf-state',
      dataDir: 'awf-data',
    },
  },
  env() {
    return { AWF_MCP_PROXY_NO_PURGE: '1' };
  },
  async check(workDir, ctx) {
    const runEvents = ctx?.pluginEvents?.byPluginEvent?.[RUN_EVENT] ?? 0;
    const setupEvents = ctx?.pluginEvents?.byPluginEvent?.['opencode-awf/setup'] ?? 0;
    const outputPath = path.join(workDir, OUTPUT_FILE);
    const detail = { runEvents, setupEvents, outputFile: OUTPUT_FILE };
    if (runEvents < 1) {
      return {
        pass: false,
        reason: 'awf_run did not start a workflow (no opencode-awf/run event)',
        detail: { ...detail, outputExists: fs.existsSync(outputPath) },
      };
    }
    const deadline = Date.now() + 20000;
    for (;;) {
      if (fs.existsSync(outputPath)) {
        const text = fs.readFileSync(outputPath, 'utf8').trim();
        detail.outputText = text.slice(0, 80);
        if (text === OUTPUT_TEXT) return { pass: true, detail };
        return {
          pass: false,
          reason: `${OUTPUT_FILE} contains unexpected text`,
          detail,
        };
      }
      if (Date.now() >= deadline) {
        return {
          pass: false,
          reason: `workflow started but ${OUTPUT_FILE} was not written within 20s`,
          detail: { ...detail, outputExists: false },
        };
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  },
};
