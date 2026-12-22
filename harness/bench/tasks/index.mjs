// Loads every task module in this directory so a new task is one new file.
// A task module default-exports one task object or an array of task objects.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const TASKS_DIR = path.dirname(fileURLToPath(import.meta.url));

const KINDS = new Set(['plugin', 'skill', 'generic', 'agents']);
const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;

const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

function validateTask(task, source) {
  const where = `${source}: ${task?.name ?? 'unnamed'}`;
  assert(task && typeof task === 'object', `${source}: task must be an object`);
  assert(typeof task.name === 'string' && NAME_RE.test(task.name), `${where}: name must be lowercase letters, digits and dashes`);
  assert(KINDS.has(task.kind), `${where}: kind must be plugin, skill, generic or agents`);
  if (task.kind !== 'generic') {
    assert(typeof task.component === 'string' && task.component.length > 0, `${where}: component is required for a ${task.kind} task`);
  } else if (task.component != null) {
    assert(typeof task.component === 'string', `${where}: component must be a string`);
  }
  assert(typeof task.prompt === 'string' && task.prompt.trim().length > 0, `${where}: prompt is required`);
  assert(typeof task.check === 'function', `${where}: check(workDir, ctx) is required`);
  if (task.timeoutSec != null) {
    assert(typeof task.timeoutSec === 'number' && task.timeoutSec > 0, `${where}: timeoutSec must be a positive number`);
  }
  if (task.pluginOptions != null) {
    assert(task.pluginOptions && typeof task.pluginOptions === 'object' && !Array.isArray(task.pluginOptions), `${where}: pluginOptions must be an object`);
  }
  if (task.mcp != null) {
    assert(task.mcp && typeof task.mcp === 'object' && !Array.isArray(task.mcp), `${where}: mcp must be an object`);
  }
  if (task.env != null) assert(typeof task.env === 'function', `${where}: env must be a function`);
  if (task.prepare != null) assert(typeof task.prepare === 'function', `${where}: prepare must be a function`);
  if (task.fixture != null) assert(typeof task.fixture === 'string' && task.fixture.length > 0, `${where}: fixture must be a relative path`);
  return task;
}

export async function loadTasks() {
  const files = fs
    .readdirSync(TASKS_DIR)
    .filter((name) => name.endsWith('.mjs') && name !== 'index.mjs')
    .sort();
  const tasks = [];
  const seen = new Map();
  for (const file of files) {
    const mod = await import(pathToFileURL(path.join(TASKS_DIR, file)).href);
    const exported = mod.default ?? mod.tasks;
    const list = Array.isArray(exported) ? exported : exported ? [exported] : [];
    assert(list.length > 0, `${file}: default export must be a task object or an array of task objects`);
    for (const task of list) {
      validateTask(task, file);
      assert(!seen.has(task.name), `${file}: duplicate task name ${task.name} (also in ${seen.get(task.name)})`);
      seen.set(task.name, file);
      tasks.push(task);
    }
  }
  return tasks.sort((a, b) => a.name.localeCompare(b.name));
}
