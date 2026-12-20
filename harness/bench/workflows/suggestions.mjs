// Reads AWF gap records and reports uncovered command signatures, the
// suggested workflow name for each, whether a candidate pack defines it, and
// whether a workflow spec exists. No model call.
//
// Usage:
//   node harness/bench/workflows/suggestions.mjs [--gaps PATH] [--pack DIR]
//     [--specs DIR] [--json]

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { summarizeGaps, suggestedWorkflow } from '../../../plugins/opencode-awf/lib/gaps.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../..');
const DEFAULT_GAPS = path.join(
  process.env.HOME || os.homedir(),
  '.local/share/opencode/awf/gaps.jsonl',
);

const USAGE = `usage: node harness/bench/workflows/suggestions.mjs [options]

Options:
  --gaps <file>   Gaps JSONL file. Default $HOME/.local/share/opencode/awf/gaps.jsonl.
  --pack <dir>    Workflow pack directory to check for suggested workflows.
  --specs <dir>   Spec directory to check for <suggested>.json files.
  --json          Print JSON instead of text.
  --help          Show this text.`;

function fail(message) {
  const error = new Error(message);
  error.userFacing = true;
  throw error;
}

function existsFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

function existsDir(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function scalar(text) {
  let value = String(text ?? '').trim();
  if (
    (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
    (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
  ) {
    return value.slice(1, -1);
  }
  const comment = value.indexOf(' #');
  if (comment >= 0) value = value.slice(0, comment).trim();
  return value;
}

function parseArgs(argv) {
  const opts = { gaps: DEFAULT_GAPS, pack: null, specs: null, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) fail(`missing value for ${arg}`);
      i += 1;
      return argv[i];
    };
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--gaps') opts.gaps = next();
    else if (arg === '--pack') opts.pack = next();
    else if (arg === '--specs') opts.specs = next();
    else if (arg === '--json') opts.json = true;
    else if (arg.startsWith('-')) fail(`unknown option: ${arg}`);
    else fail(`unexpected argument: ${arg}`);
  }
  return opts;
}

function resolveDir(value) {
  if (!value) return null;
  if (path.isAbsolute(value)) return value;
  const fromCwd = path.resolve(process.cwd(), value);
  if (existsDir(fromCwd)) return fromCwd;
  const fromRepo = path.resolve(REPO_ROOT, value);
  if (existsDir(fromRepo)) return fromRepo;
  return fromCwd;
}

function summarizeFromFile(gapsPath) {
  const records = [];
  if (existsFile(gapsPath)) {
    for (const line of readText(gapsPath).split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line);
        if (parsed && typeof parsed === 'object') records.push(parsed);
      } catch {
        // skip a torn line
      }
    }
  }
  const uncovered = new Map();
  const matched = new Map();
  for (const record of records) {
    for (const signature of Array.isArray(record.uncovered) ? record.uncovered : []) {
      const entry = uncovered.get(signature) ?? {
        signature,
        sessions: 0,
        suggested: suggestedWorkflow(signature),
      };
      entry.sessions += 1;
      uncovered.set(signature, entry);
    }
    for (const workflow of Array.isArray(record.matched) ? record.matched : []) {
      const entry = matched.get(workflow) ?? { workflow, sessions: 0 };
      entry.sessions += 1;
      matched.set(workflow, entry);
    }
  }
  return {
    total: records.length,
    uncovered: [...uncovered.values()].sort((a, b) => b.sessions - a.sessions),
    missed: [...matched.values()].sort((a, b) => b.sessions - a.sessions),
    recent: records.slice(-200).reverse(),
  };
}

function readSummary(gapsPath) {
  if (path.basename(gapsPath) === 'gaps.jsonl') {
    return summarizeGaps(path.dirname(gapsPath));
  }
  return summarizeFromFile(gapsPath);
}

function readPack(packDir) {
  const workflows = new Set();
  let name = null;
  const manifestPath = path.join(packDir, 'manifest.yaml');
  if (existsFile(manifestPath)) {
    const lines = readText(manifestPath).split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (!line.trim() || line.trim().startsWith('#')) continue;
      const nameMatch = line.match(/^name\s*:\s*(.*)$/);
      if (nameMatch && name === null) {
        name = scalar(nameMatch[1]);
        continue;
      }
      const workflowsMatch = line.match(/^workflows\s*:\s*(.*)$/);
      if (!workflowsMatch) continue;
      const inline = workflowsMatch[1].trim();
      if (inline.startsWith('[')) {
        for (const part of inline.replace(/^\[/, '').replace(/\]\s*$/, '').split(',')) {
          const item = scalar(part).replace(/\.ya?ml$/i, '');
          if (item) workflows.add(item);
        }
        continue;
      }
      for (let j = i + 1; j < lines.length; j += 1) {
        const itemLine = lines[j];
        if (!itemLine.trim() || itemLine.trim().startsWith('#')) continue;
        const itemMatch = itemLine.match(/^\s*-\s+(.*)$/);
        if (itemMatch) {
          const item = scalar(itemMatch[1]).replace(/\.ya?ml$/i, '');
          if (item) workflows.add(item);
          continue;
        }
        if (/^\s+\S/.test(itemLine)) continue;
        i = j - 1;
        break;
      }
    }
  }
  const workflowsDir = path.join(packDir, 'workflows');
  if (existsDir(workflowsDir)) {
    for (const entry of fs.readdirSync(workflowsDir).sort()) {
      if (!/\.ya?ml$/i.test(entry)) continue;
      workflows.add(entry.replace(/\.ya?ml$/i, ''));
      const fileText = readText(path.join(workflowsDir, entry));
      const match = fileText.match(/^name\s*:\s*(.*)$/m);
      if (match && scalar(match[1])) workflows.add(scalar(match[1]));
    }
  }
  return { name, workflows: [...workflows].sort() };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(USAGE);
    return;
  }
  const gapsPath = path.isAbsolute(opts.gaps) ? opts.gaps : path.resolve(process.cwd(), opts.gaps);
  const summary = readSummary(gapsPath);
  const packDir = resolveDir(opts.pack);
  const specsDir = resolveDir(opts.specs);
  if (packDir && !existsDir(packDir)) fail(`pack directory not found: ${opts.pack}`);
  if (specsDir && !existsDir(specsDir)) fail(`specs directory not found: ${opts.specs}`);
  const pack = packDir ? readPack(packDir) : null;
  const packSet = new Set(pack ? pack.workflows : []);

  const uncovered = [...summary.uncovered]
    .sort((a, b) => b.sessions - a.sessions || a.signature.localeCompare(b.signature))
    .map((entry) => {
      const suggested = entry.suggested || suggestedWorkflow(entry.signature);
      const specPath = specsDir ? path.join(specsDir, `${suggested}.json`) : null;
      return {
        signature: entry.signature,
        sessions: entry.sessions,
        suggested,
        inPack: pack ? packSet.has(suggested) : null,
        specExists: specPath ? existsFile(specPath) : null,
        specPath,
      };
    });

  const matched = (summary.missed || []).map((entry) => ({
    workflow: entry.workflow,
    sessions: entry.sessions,
    inPack: pack ? packSet.has(entry.workflow) : null,
  }));

  const result = {
    gapsFile: gapsPath,
    gapsFileExists: existsFile(gapsPath),
    totalRecords: summary.total,
    uncovered,
    matched,
    pack: pack ? { dir: packDir, name: pack.name, workflows: pack.workflows } : null,
    specsDir,
  };

  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  console.log(`Gaps file: ${gapsPath}${result.gapsFileExists ? '' : ' (missing)'}`);
  console.log(`Gap records: ${summary.total}`);
  console.log('');
  if (pack) {
    console.log(`Pack: ${pack.name ?? '(unnamed)'} (${packDir})`);
    console.log(`Pack workflows: ${pack.workflows.join(', ') || '(none)'}`);
  } else {
    console.log('Pack: not provided');
  }
  console.log(`Specs directory: ${specsDir ?? 'not provided'}`);
  console.log('');
  console.log('Uncovered signatures (sorted by session count):');
  if (uncovered.length === 0) {
    console.log('  none');
  } else {
    for (const entry of uncovered) {
      const packState = entry.inPack === null ? 'pack=unknown' : `pack=${entry.inPack ? 'yes' : 'no'}`;
      const specState = entry.specExists === null ? 'spec=unknown' : `spec=${entry.specExists ? 'yes' : 'no'}`;
      console.log(
        `  ${entry.signature.padEnd(22)} sessions=${String(entry.sessions).padStart(3)}  suggested=${entry.suggested.padEnd(22)} ${packState}  ${specState}`,
      );
    }
  }
  console.log('');
  console.log('Existing workflows matched by gap records (available but not used):');
  if (matched.length === 0) {
    console.log('  none');
  } else {
    for (const entry of matched) {
      const packState = entry.inPack === null ? '' : `  pack=${entry.inPack ? 'yes' : 'no'}`;
      console.log(`  ${entry.workflow.padEnd(22)} sessions=${String(entry.sessions).padStart(3)}${packState}`);
    }
  }
  console.log('');
  if (uncovered.length) {
    const missingPack = uncovered.filter((entry) => entry.inPack === false).map((entry) => entry.suggested);
    const missingSpec = uncovered.filter((entry) => entry.specExists === false).map((entry) => entry.suggested);
    if (pack) {
      console.log(
        `Suggested workflows with no YAML in the pack: ${missingPack.length ? missingPack.join(', ') : 'none'}`,
      );
    }
    if (specsDir) {
      console.log(
        `Suggested workflows with no spec in the specs directory: ${missingSpec.length ? missingSpec.join(', ') : 'none'}`,
      );
    }
    const noYamlAndNoSpec = uncovered
      .filter((entry) => entry.inPack === false || entry.specExists === false)
      .map((entry) => entry.suggested);
    if (pack && specsDir) {
      console.log(
        `Suggested workflows missing YAML or spec: ${noYamlAndNoSpec.length ? noYamlAndNoSpec.join(', ') : 'none'}`,
      );
    }
  } else {
    console.log('No uncovered signatures in the gaps file.');
  }
}

try {
  main();
} catch (error) {
  if (error?.userFacing) {
    console.error(`suggestions: ${error.message}`);
  } else {
    console.error(error instanceof Error ? error.stack ?? error.message : error);
  }
  process.exitCode = 1;
}
