// Deterministic self-check for the harness benchmark: arms, config objects,
// aggregator, task loading and the plain-style check. No model is called.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { aggregate, summarizeCells } from './aggregate.mjs';
import {
  FIXTURES_DIR,
  HERE,
  PLUGIN_NAMES,
  REPO_ROOT,
  armsForTask,
  buildConfigObject,
  discoverSkills,
  enabledTaskMcps,
  isHarnessArm,
  pluginSpecsForArm,
  instructionsForArm,
  skillsForArm,
  syncLocalPlugins,
} from './run.mjs';
import { loadTasks } from './tasks/index.mjs';
import plainStyleTask, { OUTPUT_FILE } from './tasks/plain-style.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-bench-selftest-'));
const ok = (label) => console.log(`ok ${label}`);

const GOOD_INSTALL = `# Installation

You need Node.js 20 or newer and npm.

## Install

Run this command to install the CLI globally:

\`\`\`sh
npm install --global tiny-cli
\`\`\`

Create the config file at \`~/.config/tiny-cli/config.json\`. You can start from this example:

\`\`\`json
{
  "greeting": "Hello"
}
\`\`\`

## First run

Run the CLI with this command:

\`\`\`sh
tiny greet
\`\`\`

The command prints a greeting that uses the configured text.
`;

const BAD_INSTALL = 'Please just run the very simple install command \u2014 it should work for etc.\n';

const sampleCells = [
  {
    arm: 'base',
    task: 'plain-style',
    component: 'plain-style',
    kind: 'plugin',
    rep: 1,
    status: 'ok',
    pass: true,
    wallMs: 1000,
    tokens: { input: 100, output: 20, reasoning: 0, cacheRead: 0, cacheWrite: 0, cost: 0.001 },
    toolCalls: { total: 2, error: 0, byName: {}, shellNonZeroExit: 0 },
    pluginEvents: { total: 0, byPluginEvent: {}, byPlugin: {} },
    check: { pass: true },
  },
  {
    arm: 'base',
    task: 'plain-style',
    component: 'plain-style',
    kind: 'plugin',
    rep: 2,
    status: 'ok',
    pass: false,
    wallMs: 3000,
    tokens: { input: 100, output: 20, reasoning: 0, cacheRead: 0, cacheWrite: 0, cost: 0.001 },
    toolCalls: { total: 2, error: 1, byName: {}, shellNonZeroExit: 1 },
    pluginEvents: { total: 0, byPluginEvent: {}, byPlugin: {} },
    check: { pass: false, reason: 'R17 no em dash' },
  },
  {
    arm: 'only-plain-style',
    task: 'plain-style',
    component: 'plain-style',
    kind: 'plugin',
    rep: 1,
    status: 'ok',
    pass: true,
    wallMs: 900,
    tokens: { input: 80, output: 15, reasoning: 0, cacheRead: 10, cacheWrite: 0, cost: 0.0008 },
    toolCalls: { total: 1, error: 0, byName: {}, shellNonZeroExit: 0 },
    pluginEvents: {
      total: 2,
      byPluginEvent: { 'opencode-harness/setup': 1, 'opencode-plain-style/setup': 1 },
      byPlugin: { 'opencode-harness': { setup: 1 }, 'opencode-plain-style': { setup: 1 } },
    },
    check: { pass: true },
  },
  {
    arm: 'only-plain-style',
    task: 'plain-style',
    component: 'plain-style',
    kind: 'plugin',
    rep: 2,
    status: 'ok',
    pass: true,
    wallMs: 1100,
    tokens: { input: 80, output: 15, reasoning: 0, cacheRead: 10, cacheWrite: 0, cost: 0.0008 },
    toolCalls: { total: 1, error: 0, byName: {}, shellNonZeroExit: 0 },
    pluginEvents: {
      total: 2,
      byPluginEvent: { 'opencode-harness/setup': 1, 'opencode-plain-style/setup': 1 },
      byPlugin: { 'opencode-harness': { setup: 1 }, 'opencode-plain-style': { setup: 1 } },
    },
    check: { pass: true },
  },
  {
    arm: 'harness',
    task: 'plain-style',
    component: 'plain-style',
    kind: 'plugin',
    rep: 1,
    status: 'ok',
    pass: true,
    wallMs: 1200,
    tokens: { input: 120, output: 30, reasoning: 5, cacheRead: 5, cacheWrite: 0, cost: 0.0012 },
    toolCalls: { total: 3, error: 0, byName: {}, shellNonZeroExit: 0 },
    pluginEvents: {
      total: 4,
      byPluginEvent: {
        'opencode-harness/setup': 1,
        'opencode-plain-style/setup': 1,
        'opencode-dream-memory/inject': 2,
      },
      byPlugin: {
        'opencode-harness': { setup: 1 },
        'opencode-plain-style': { setup: 1 },
        'opencode-dream-memory': { inject: 2 },
      },
    },
    check: { pass: true },
  },
  {
    arm: 'harness',
    task: 'plain-style',
    component: 'plain-style',
    kind: 'plugin',
    rep: 2,
    status: 'ok',
    pass: false,
    wallMs: 1800,
    tokens: { input: 120, output: 30, reasoning: 5, cacheRead: 5, cacheWrite: 0, cost: 0.0012 },
    toolCalls: { total: 3, error: 0, byName: {}, shellNonZeroExit: 0 },
    pluginEvents: {
      total: 4,
      byPluginEvent: {
        'opencode-harness/setup': 1,
        'opencode-plain-style/setup': 1,
        'opencode-dream-memory/inject': 2,
      },
      byPlugin: {
        'opencode-harness': { setup: 1 },
        'opencode-plain-style': { setup: 1 },
        'opencode-dream-memory': { inject: 2 },
      },
    },
    check: { pass: false, reason: 'R16 Next line present' },
  },
];

const run = async () => {
  assert.equal(PLUGIN_NAMES.length, 13, 'registry has 13 plugins');
  const indexSource = fs.readFileSync(path.join(REPO_ROOT, 'harness/index.js'), 'utf8');
  const registryBlock = indexSource.match(/export const registry = \{([\s\S]*?)\n\}/)?.[1];
  assert.ok(registryBlock, 'harness registry block found');
  for (const name of PLUGIN_NAMES) {
    assert.match(registryBlock, new RegExp(`['"]?${name}['"]?\\s*[:,]`), `harness registry has ${name}`);
    assert.ok(fs.existsSync(path.join(REPO_ROOT, 'plugins', `opencode-${name}`, 'package.json')), `local plugin ${name} exists`);
  }
  ok('plugin registry names match harness/index.js');

  const skills = discoverSkills();
  assert.equal(skills.length, 10, 'ten skills');
  assert.ok(!skills.includes('README'), 'README.md is not a skill');
  for (const name of ['ast-grep', 'coding-agent-sessions', 'debugging', 'git-master', 'git-semver', 'init-deep', 'opencode-db-query', 'remove-ai-slops', 'resumable-work', 'ultrawork']) {
    assert.ok(skills.includes(name), `skill ${name}`);
  }
  ok('skill discovery finds the 9 skill directories and skips README.md');

  const tasks = await loadTasks();
  const loadedPlainStyle = tasks.find((task) => task.name === 'plain-style');
  assert.ok(loadedPlainStyle, 'task loader loads plain-style');
  assert.equal(loadedPlainStyle.component, 'plain-style');
  assert.equal(loadedPlainStyle.kind, 'plugin');
  assert.deepEqual(armsForTask(loadedPlainStyle, skills), ['base', 'only-plain-style', 'harness']);
  for (const task of tasks) {
    const arms = armsForTask(task, skills);
    assert.equal(arms[0], 'base');
    assert.ok(arms.includes('harness'));
    if (task.kind === 'generic') assert.deepEqual(arms, ['base', 'harness']);
    else assert.equal(arms.length, 3);
  }
  ok('task loader loads every task and arms follow kind');

  const skillTask = { name: 'debugging-task', component: 'debugging', kind: 'skill', prompt: 'x', check: () => ({ pass: true }) };
  const genericTask = { name: 'generic-task', kind: 'generic', prompt: 'x', check: () => ({ pass: true }) };
  assert.deepEqual(armsForTask(skillTask, skills), ['base', 'only-debugging', 'harness']);
  assert.deepEqual(armsForTask(genericTask, skills), ['base', 'harness']);
  assert.throws(() => armsForTask({ ...loadedPlainStyle, component: 'nope' }, skills), /unknown plugin component/);
  ok('unknown components are rejected');

  assert.deepEqual(skillsForArm(loadedPlainStyle, 'base', skills), []);
  assert.deepEqual(skillsForArm(loadedPlainStyle, 'only-plain-style', skills), []);
  assert.deepEqual(skillsForArm(loadedPlainStyle, 'harness', skills), skills);
  assert.deepEqual(skillsForArm(skillTask, 'only-debugging', skills), ['debugging']);
  assert.deepEqual(skillsForArm(skillTask, 'base', skills), []);
  ok('skills appear only in the matching skill arm or harness arm');

  const versionArms = ['harness-0.2.5', 'harness-0.2.6'];
  assert.deepEqual(armsForTask(skillTask, skills, versionArms), ['base', 'only-debugging', ...versionArms]);
  assert.deepEqual(armsForTask(genericTask, skills, versionArms), ['base', ...versionArms]);
  assert.deepEqual(skillsForArm(skillTask, 'harness-0.2.5', skills), skills);
  assert.equal(isHarnessArm('harness-0.2.5'), true);
  assert.equal(isHarnessArm('harness'), true);
  assert.equal(isHarnessArm('only-debugging'), false);
  const versionedConfig = buildConfigObject({
    task: loadedPlainStyle,
    arm: 'harness-0.2.5',
    model: 'm/x',
    providerBlock: { sample: true },
    stubs: {},
    logPath: '/tmp/example-events.jsonl',
  });
  assert.deepEqual(versionedConfig.plugins[0].options.disabled, []);
  ok('a published harness version is its own arm with every skill and no disabled plugin');

  const logPath = '/tmp/example-events.jsonl';
  const providerBlock = { sample: true };
  const base = buildConfigObject({ task: loadedPlainStyle, arm: 'base', model: 'm/x', providerBlock, stubs: { ambient: { type: 'local', command: ['true'], disabled: true } }, logPath });
  assert.equal(base.plugins, undefined);
  assert.deepEqual(base.providers, { m: providerBlock });
  assert.deepEqual(base.mcp.servers.ambient, { type: 'local', command: ['true'], disabled: true });

  const optedTask = {
    ...loadedPlainStyle,
    pluginOptions: { 'plain-style': { agentTools: 'enforce' }, 'shell-guard': {} },
    mcp: { taskServer: { type: 'local', command: ['true'] } },
  };
  const only = buildConfigObject({ task: optedTask, arm: 'only-plain-style', model: 'm/x', providerBlock, stubs: { ambient: { type: 'local', command: ['true'], disabled: true } }, logPath });
  assert.equal(only.plugins.length, 1);
  assert.equal(only.plugins[0].package, './plugins/opencode-harness');
  assert.deepEqual(only.plugins[0].options.disabled, PLUGIN_NAMES.filter((name) => name !== 'plain-style'));
  assert.equal(only.plugins[0].options.log, logPath);
  assert.deepEqual(Object.keys(only.plugins[0].options.plugins), ['plain-style']);
  assert.equal(only.plugins[0].options.plugins['plain-style'].agentTools, 'enforce');
  assert.equal(only.plugins[0].options.plugins['plain-style'].log, logPath);
  assert.deepEqual(only.mcp.servers.taskServer, { type: 'local', command: ['true'] });
  assert.deepEqual(only.mcp.servers.ambient, { type: 'local', command: ['true'], disabled: true });

  const batch = buildConfigObject({ task: optedTask, arm: 'harness', model: 'm/x', providerBlock, stubs: {}, logPath });
  assert.deepEqual(batch.plugins[0].options.disabled, []);
  assert.deepEqual(Object.keys(batch.plugins[0].options.plugins).sort(), ['plain-style', 'shell-guard']);

  const skillConfig = buildConfigObject({ task: skillTask, arm: 'only-debugging', model: 'm/x', providerBlock, stubs: {}, logPath });
  assert.equal(skillConfig.plugins, undefined);
  ok('config objects match the base, only and harness arm contract');

  assert.deepEqual(enabledTaskMcps({ mcp: { a: {}, b: { disabled: true } } }), ['a']);
  const override = buildConfigObject({
    task: { ...loadedPlainStyle, mcp: { ambient: { type: 'local', command: ['true'] } } },
    arm: 'base',
    model: 'm/x',
    providerBlock,
    stubs: { ambient: { type: 'local', command: ['true'], disabled: true } },
    logPath,
  });
  assert.equal(override.mcp.servers.ambient.disabled, undefined);
  ok('task MCP servers enable overrides and stubs stay disabled');

  const fixtureDir = path.join(root, 'fixture');
  fs.cpSync(path.join(FIXTURES_DIR, 'plain-style'), fixtureDir, { recursive: true });
  const missing = plainStyleTask.check(fixtureDir, {});
  assert.equal(missing.pass, false);
  assert.match(missing.reason, /missing/);
  fs.mkdirSync(path.join(fixtureDir, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(fixtureDir, OUTPUT_FILE), BAD_INSTALL);
  const bad = plainStyleTask.check(fixtureDir, {});
  assert.equal(bad.pass, false);
  assert.match(bad.reason, /R17/);
  fs.writeFileSync(
    path.join(fixtureDir, OUTPUT_FILE),
    `${GOOD_INSTALL}\nNext:\n\`\`\`sh\ntiny greet --help\n\`\`\`\n`,
  );
  const withNext = plainStyleTask.check(fixtureDir, {});
  assert.equal(withNext.pass, false);
  assert.match(withNext.reason, /R16/);
  fs.writeFileSync(path.join(fixtureDir, OUTPUT_FILE), GOOD_INSTALL);
  const good = plainStyleTask.check(fixtureDir, {});
  assert.equal(good.pass, true, good.reason ?? 'reference install should pass');
  assert.deepEqual(good.detail.failedRules, []);
  const taskCli = spawnSync(process.execPath, [path.join(HERE, 'tasks/plain-style.mjs')], { encoding: 'utf8' });
  assert.equal(taskCli.status, 0, taskCli.stderr);
  assert.match(taskCli.stdout, /task plain-style/);
  ok('plain-style task fails before a fix and passes after the reference answer');

  const sampleCell = (arm, input) => ({
    arm,
    task: 'versioned',
    component: 'plain-style',
    kind: 'plugin',
    rep: 1,
    status: 'ok',
    pass: true,
    wallMs: 1000,
    tokens: { input, output: 10, reasoning: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
    toolCalls: { total: 1, error: 0, byName: {}, shellNonZeroExit: 0 },
    pluginEvents: { total: 0, byPluginEvent: {}, byPlugin: {} },
    check: { pass: true },
  });
  const versioned = summarizeCells([
    sampleCell('base', 100),
    sampleCell('agents', 150),
    sampleCell('harness-0.2.5', 250),
    sampleCell('harness-0.2.6', 400),
  ]);
  assert.deepEqual(Object.keys(versioned.tasks.versioned.effects).sort(), [
    'agents',
    'harness-0.2.5',
    'harness-0.2.6',
  ]);
  assert.equal(versioned.tasks.versioned.effects.agents.meanTokens.input, 50);
  assert.equal(versioned.tasks.versioned.effects['harness-0.2.5'].meanTokens.input, 150);
  assert.equal(versioned.tasks.versioned.effects['harness-0.2.6'].meanTokens.input, 300);
  ok('aggregate reports one effect per harness version');

  const agentsTask = { name: 'overhead-agents', kind: 'agents', prompt: 'x', check: () => ({ pass: true }) };
  assert.deepEqual(armsForTask(agentsTask, skills), ['base', 'agents', 'harness']);
  assert.deepEqual(pluginSpecsForArm(agentsTask, 'agents', null), [{ package: './plugins/opencode-agents' }]);
  assert.deepEqual(skillsForArm(agentsTask, 'agents', skills), []);
  assert.equal(instructionsForArm('agents', '/rep').length, 3);
  assert.equal(instructionsForArm('agents', '/rep')[0], path.join('/rep', 'workspace-hygiene.md'));
  assert.deepEqual(instructionsForArm('base', '/rep'), []);
  ok('the agents arm loads the agents package and the instruction files, no skill');

  const runDir = path.join(root, 'run');
  fs.mkdirSync(runDir);
  fs.writeFileSync(path.join(runDir, 'meta.json'), `${JSON.stringify({ model: 'm/x', reps: 2 })}\n`);
  fs.writeFileSync(path.join(runDir, 'cells.jsonl'), `${sampleCells.map((cell) => JSON.stringify(cell)).join('\n')}\n`);
  const results = aggregate(runDir, { quiet: true });
  const taskResult = results.tasks['plain-style'];
  assert.equal(taskResult.arms.base.n, 2);
  assert.equal(taskResult.arms.base.pass, 1);
  assert.equal(taskResult.arms.base.passRate, 0.5);
  assert.equal(taskResult.arms['only-plain-style'].passRate, 1);
  assert.equal(taskResult.arms.harness.passRate, 0.5);
  assert.equal(taskResult.arms.base.meanTokens.input, 100);
  assert.equal(taskResult.arms['only-plain-style'].meanTokens.input, 80);
  assert.equal(taskResult.arms.base.toolErrors, 1);
  assert.equal(taskResult.arms.base.pluginEvents.component, 0);
  assert.equal(taskResult.arms['only-plain-style'].pluginEvents.component, 2);
  assert.equal(taskResult.arms.harness.pluginEvents.total, 8);
  assert.equal(taskResult.effects.only.passRate, 0.5);
  assert.equal(taskResult.effects.only.meanTokens.input, -20);
  assert.equal(taskResult.effects.harness.passRate, 0);
  assert.equal(taskResult.effects.harness.pluginEventsTotal, 8);
  const markdown = fs.readFileSync(path.join(runDir, 'results.md'), 'utf8');
  assert.match(markdown, /## Task: plain-style/);
  assert.match(markdown, /Cells per arm \(N\): base=2, only-plain-style=2, harness=2/);
  assert.match(markdown, /only - base/);
  assert.match(markdown, /harness - base/);
  assert.match(markdown, /opencode-plain-style\/setup/);
  assert.ok(fs.existsSync(path.join(runDir, 'results.json')));
  ok('aggregate writes results.json and results.md with deltas and event counts');

  const help = spawnSync(process.execPath, [path.join(HERE, 'run.mjs'), '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /usage: node harness\/bench\/run\.mjs/);
  const list = spawnSync(process.execPath, [path.join(HERE, 'run.mjs'), '--list'], { encoding: 'utf8' });
  assert.equal(list.status, 0, list.stderr);
  assert.match(list.stdout, /^plain-style\tplugin\tplain-style\tbase,only-plain-style,harness$/m);
  ok('run.mjs --help and --list work without a model call');

  if (fs.existsSync(path.join(REPO_ROOT, 'harness/node_modules/@vasilvestre/opencode-plugin-kit'))) {
    assert.equal(syncLocalPlugins().length, 13);
    ok('local plugin layout syncs into harness/node_modules');
  }
};

try {
  await run();
} catch (error) {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exitCode = 1;
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
