// Turn cells.jsonl from a harness benchmark run into results.json and
// results.md. Zero LLM judging: every number comes from task checks, files,
// opencode.db rows or plugin metrics JSONL.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const round = (value, digits = 2) => {
  if (value == null || Number.isNaN(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

export function stats(values) {
  const xs = values.filter((value) => typeof value === 'number' && Number.isFinite(value));
  const n = xs.length;
  if (!n) return { n: 0, mean: null, sd: null, min: null, max: null };
  const mean = xs.reduce((sum, value) => sum + value, 0) / n;
  const variance = n > 1 ? xs.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (n - 1) : 0;
  return { n, mean, sd: Math.sqrt(variance), min: Math.min(...xs), max: Math.max(...xs) };
}

const mean = (values) => stats(values).mean;
const fmt = (value, digits = 1) => (value == null ? 'n/a' : String(round(value, digits)));
const signed = (value, digits = 1) => {
  if (value == null) return 'n/a';
  const rounded = round(value, digits);
  return rounded > 0 ? `+${rounded}` : String(rounded);
};
const pct = (value) => (value == null ? 'n/a' : `${round(value * 100, 1).toFixed(1)}%`);
const signedPts = (delta) => (delta == null ? 'n/a' : `${delta > 0 ? '+' : ''}${round(delta * 100, 1).toFixed(1)} pts`);
const armOrder = (arm) => (arm === 'base' ? 0 : arm.startsWith('harness') ? 2 : 1);
const sortArms = (arms) => [...arms].sort((a, b) => armOrder(a) - armOrder(b) || a.localeCompare(b));

function summarizeGroup(rows, component, kind) {
  const okRows = rows.filter((row) => row.status === 'ok');
  const passed = rows.filter((row) => row.pass).length;
  const tokenRows = rows.filter((row) => row.tokens);
  const toolRows = rows.filter((row) => row.toolCalls);
  const pluginEvents = { total: 0, component: 0, byPluginEvent: {}, byPlugin: {} };
  const prefix = component ? `opencode-${component}/` : null;
  for (const row of rows) {
    const events = row.pluginEvents ?? {};
    pluginEvents.total += events.total ?? 0;
    for (const [name, entry] of Object.entries(events.byPlugin ?? {})) {
      pluginEvents.byPlugin[name] ??= {};
      for (const [event, count] of Object.entries(entry ?? {})) {
        pluginEvents.byPlugin[name][event] = (pluginEvents.byPlugin[name][event] ?? 0) + count;
      }
    }
    for (const [key, count] of Object.entries(events.byPluginEvent ?? {})) {
      pluginEvents.byPluginEvent[key] = (pluginEvents.byPluginEvent[key] ?? 0) + count;
      if (prefix && kind === 'plugin' && key.startsWith(prefix)) pluginEvents.component += count;
    }
  }
  return {
    n: rows.length,
    ok: okRows.length,
    pass: passed,
    passRate: rows.length ? passed / rows.length : null,
    passRateOk: okRows.length ? okRows.filter((row) => row.pass).length / okRows.length : null,
    meanTokens: {
      input: mean(tokenRows.map((row) => row.tokens.input)),
      output: mean(tokenRows.map((row) => row.tokens.output)),
      reasoning: mean(tokenRows.map((row) => row.tokens.reasoning)),
      cacheRead: mean(tokenRows.map((row) => row.tokens.cacheRead)),
      cacheWrite: mean(tokenRows.map((row) => row.tokens.cacheWrite)),
      cost: mean(tokenRows.map((row) => row.tokens.cost)),
    },
    meanWallMs: mean(rows.map((row) => row.wallMs)),
    meanToolCalls: mean(toolRows.map((row) => row.toolCalls.total)),
    toolErrors: toolRows.reduce((sum, row) => sum + (row.toolCalls.error ?? 0), 0),
    shellNonZeroExit: toolRows.reduce((sum, row) => sum + (row.toolCalls.shellNonZeroExit ?? 0), 0),
    pluginEvents,
  };
}

function effectDelta(arm, base) {
  const delta = (a, b) => (a == null || b == null ? null : a - b);
  return {
    arm: arm.arm,
    base: base.arm,
    passRate: delta(arm.passRate, base.passRate),
    passCount: delta(arm.pass, base.pass),
    meanTokens: {
      input: delta(arm.meanTokens.input, base.meanTokens.input),
      output: delta(arm.meanTokens.output, base.meanTokens.output),
      reasoning: delta(arm.meanTokens.reasoning, base.meanTokens.reasoning),
      cacheRead: delta(arm.meanTokens.cacheRead, base.meanTokens.cacheRead),
      cacheWrite: delta(arm.meanTokens.cacheWrite, base.meanTokens.cacheWrite),
      cost: delta(arm.meanTokens.cost, base.meanTokens.cost),
    },
    meanWallMs: delta(arm.meanWallMs, base.meanWallMs),
    toolErrors: arm.toolErrors - base.toolErrors,
    shellNonZeroExit: arm.shellNonZeroExit - base.shellNonZeroExit,
    pluginEventsTotal: arm.pluginEvents.total - base.pluginEvents.total,
    pluginEventsComponent: arm.pluginEvents.component - base.pluginEvents.component,
  };
}

function rowsTable(summaryByArm, arms) {
  const lines = [];
  lines.push(
    '| Arm | N | Pass | Pass rate | Mean input tok | Mean output tok | Mean cache read tok | Mean cache write tok | Mean cost | Mean wall s | Tool errors | Component events | All events |',
  );
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const arm of arms) {
    const s = summaryByArm[arm];
    lines.push(
      `| ${arm} | ${s.n} | ${s.pass} | ${pct(s.passRate)} | ${fmt(s.meanTokens.input, 0)} | ${fmt(s.meanTokens.output, 1)} | ${fmt(s.meanTokens.cacheRead, 0)} | ${fmt(s.meanTokens.cacheWrite, 0)} | ${fmt(s.meanTokens.cost, 5)} | ${fmt(s.meanWallMs == null ? null : s.meanWallMs / 1000, 2)} | ${s.toolErrors} | ${s.pluginEvents.component} | ${s.pluginEvents.total} |`,
    );
  }
  return lines;
}

function effectsTable(effects) {
  const lines = [];
  lines.push(
    '| Effect | Pass rate | Pass count | Input tok | Output tok | Reasoning tok | Cache read tok | Cache write tok | Cost | Wall s | Tool errors | Component events | All events |',
  );
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const [label, effect] of effects) {
    lines.push(
      `| ${label} | ${signedPts(effect.passRate)} | ${signed(effect.passCount, 0)} | ${signed(effect.meanTokens.input, 1)} | ${signed(effect.meanTokens.output, 1)} | ${signed(effect.meanTokens.reasoning, 1)} | ${signed(effect.meanTokens.cacheRead, 1)} | ${signed(effect.meanTokens.cacheWrite, 1)} | ${signed(effect.meanTokens.cost, 5)} | ${signed(effect.meanWallMs == null ? null : effect.meanWallMs / 1000, 2)} | ${signed(effect.toolErrors, 0)} | ${signed(effect.pluginEventsComponent, 0)} | ${signed(effect.pluginEventsTotal, 0)} |`,
    );
  }
  return lines;
}

export function summarizeCells(cells) {
  const taskNames = [...new Set(cells.map((cell) => cell.task))];
  const tasks = {};
  for (const taskName of taskNames) {
    const rows = cells.filter((cell) => cell.task === taskName);
    const component = rows.find((row) => row.component)?.component ?? null;
    const kind = rows.find((row) => row.kind)?.kind ?? null;
    const arms = sortArms([...new Set(rows.map((row) => row.arm))]);
    const byArm = {};
    for (const arm of arms) byArm[arm] = summarizeGroup(rows.filter((row) => row.arm === arm), component, kind);
    const effects = {};
    if (byArm.base) {
      const onlyArm = arms.find((arm) => arm.startsWith('only-'));
      if (onlyArm) effects.only = effectDelta(byArm[onlyArm], byArm.base);
      if (byArm.agents) effects.agents = effectDelta(byArm.agents, byArm.base);
      // One effect per harness arm, so harness-0.2.5 and harness-0.2.6 sit side by side.
      for (const arm of arms.filter((name) => name.startsWith('harness'))) {
        effects[arm] = effectDelta(byArm[arm], byArm.base);
      }
    }
    tasks[taskName] = { name: taskName, component, kind, arms: byArm, effects };
  }
  const allArms = sortArms([...new Set(cells.map((cell) => cell.arm))]);
  const overall = {};
  for (const arm of allArms) overall[arm] = summarizeGroup(cells.filter((cell) => cell.arm === arm), null, null);
  return { tasks, overall };
}

export function aggregate(runDir, { quiet = false } = {}) {
  const cellsFile = path.join(runDir, 'cells.jsonl');
  const cells = fs.existsSync(cellsFile)
    ? fs
        .readFileSync(cellsFile, 'utf8')
        .split(/\r?\n/)
        .filter((line) => line.trim())
        .flatMap((line) => {
          try {
            return [JSON.parse(line)];
          } catch {
            return [];
          }
        })
    : [];
  const metaFile = path.join(runDir, 'meta.json');
  const meta = fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8')) : {};
  const { tasks, overall } = summarizeCells(cells);
  const results = {
    runDir,
    generatedAt: new Date().toISOString(),
    model: meta.model ?? cells[0]?.model ?? null,
    cells: cells.length,
    meta,
    overall,
    tasks,
  };
  fs.writeFileSync(path.join(runDir, 'results.json'), `${JSON.stringify(results, null, 2)}\n`);

  const lines = [];
  lines.push('# Harness benchmark results');
  lines.push('');
  lines.push(`Run: \`${runDir}\``);
  lines.push(`Model: \`${results.model ?? 'unknown'}\``);
  lines.push(`Cells recorded: ${cells.length}`);
  lines.push('Every number comes from task checks, files, opencode.db rows or plugin metrics JSONL.');
  lines.push('');
  lines.push('## Overall by arm');
  lines.push('');
  const overallArms = sortArms(Object.keys(overall));
  lines.push(...rowsTable(overall, overallArms));
  lines.push('');

  for (const task of Object.values(tasks)) {
    const arms = sortArms(Object.keys(task.arms));
    lines.push(`## Task: ${task.name}`);
    lines.push('');
    lines.push(`Kind: ${task.kind ?? 'unknown'}, component: ${task.component ?? 'none'}`);
    lines.push(`Cells per arm (N): ${arms.map((arm) => `${arm}=${task.arms[arm].n}`).join(', ')}`);
    lines.push('');
    lines.push(...rowsTable(task.arms, arms));
    lines.push('');
    const effects = Object.entries(task.effects).map(([key, effect]) => [
      key === 'only' ? `only - base` : `${key} - base`,
      effect,
    ]);
    if (effects.length) {
      lines.push('Effect deltas vs base:');
      lines.push('');
      lines.push(...effectsTable(effects));
      lines.push('');
    }

    const eventKeys = [
      ...new Set(
        arms.flatMap((arm) =>
          Object.entries(task.arms[arm].pluginEvents.byPlugin ?? {}).flatMap(([plugin, events]) =>
            Object.keys(events).map((event) => `${plugin}/${event}`),
          ),
        ),
      ),
    ].sort();
    lines.push('Plugin metrics events (totals across cells):');
    lines.push('');
    if (!eventKeys.length) {
      lines.push('No plugin metrics events were recorded.');
    } else {
      lines.push(`| plugin/event | ${arms.join(' | ')} |`);
      lines.push(`| --- | ${arms.map(() => '---:').join(' | ')} |`);
      for (const key of eventKeys) {
        const counts = arms.map((arm) => {
          const [plugin, event] = key.split('/');
          return task.arms[arm].pluginEvents.byPlugin[plugin]?.[event] ?? 0;
        });
        lines.push(`| ${key} | ${counts.join(' | ')} |`);
      }
    }
    lines.push('');

    const taskRows = cells.filter((cell) => cell.task === task.name);
    const failedChecks = taskRows.filter((cell) => !cell.pass);
    if (failedChecks.length) {
      lines.push('Failed checks:');
      lines.push('');
      lines.push('| Arm | Rep | Status | Reason |');
      lines.push('| --- | ---: | --- | --- |');
      for (const cell of failedChecks) {
        const reason = String(cell.check?.reason ?? '').replace(/\s+/g, ' ').slice(0, 200);
        lines.push(`| ${cell.arm} | ${cell.rep} | ${cell.status} | ${reason} |`);
      }
      lines.push('');
    }
  }

  const md = `${lines.join('\n')}\n`;
  fs.writeFileSync(path.join(runDir, 'results.md'), md);
  if (!quiet) console.log(md);
  return results;
}

const main = () => {
  const [runDir] = process.argv.slice(2);
  if (!runDir) {
    console.error('usage: node aggregate.mjs <run-dir>');
    process.exit(1);
  }
  aggregate(path.resolve(runDir));
};

if (path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1] ?? '')) {
  main();
}
