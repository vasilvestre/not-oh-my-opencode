// AWF workflow test bench: validates a candidate workflow pack against a
// Harbor task, prepares a derived image and two job configs, runs the
// workflow and optional control arms, and writes a report. Preflight and
// --prepare-only make no model call. Only a real run calls Harbor.
//
// Usage:
//   node harness/bench/workflows/bench.mjs --spec <spec.json> [--runs N]
//     [--model MODEL] [--run-dir DIR] [--prepare-only] [--no-control] [--keep]

import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../..');
const RUN_HARBOR = path.join(REPO_ROOT, 'harness/bench/harbor/run-harbor.sh');
const BASE_IMAGE = 'opencode-harness:local';
const DEFAULT_MODEL = 'opencode-go/deepseek-v4.1-flash';
const SAFE_NAME = /^[a-z][a-z0-9-]*$/;

const USAGE = `usage: node harness/bench/workflows/bench.mjs --spec <spec.json> [options]

Test one candidate AWF workflow pack and workflow against one Harbor task.
Preflight checks the manifest, workflow YAML, prompts, inputs, derived image,
task copies and generated Harbor jobs. No model is called unless you omit
--prepare-only (and supply OPENCODE_API_KEY).

Options:
  --spec <file>       Workflow spec JSON. Required.
  --runs <N>          Samples per arm. Default 1.
  --model <MODEL>     Override the job agent model and the workflow model
                      input when the spec or workflow has one.
  --run-dir <dir>     Output directory. Default
                      harness/bench/workflows/runs/<name>-<timestamp>.
  --prepare-only      Stop after preflight, image build, task copies, job
                      generation, --print-config and --dry-run. Exits 0.
  --no-control        Skip the control arm even when the spec enables it.
  --keep              Keep the temporary Docker build context.
  --report-only <dir> Rebuild report.json and report.md from an existing
                      run directory. No model call and no API key.
  --help              Show this text.

Spec fields:
  name        string, report and job prefix
  pack        path relative to the repository root
  workflow    workflow name listed in the pack manifest
  inputs      object of workflow inputs, passed as --input k=v
  task        path relative to the repository root
  skills      optional array of skill paths (relative to the repo root)
  instruction optional string that replaces the copied task instruction.md
  control     optional boolean, default true

Spec and workflow paths resolve from the repository root. Task copies live
under <run-dir>/tasks/<task>/workflow and <run-dir>/tasks/<task>/control.
Generated job files are <run-dir>/job-workflow.yaml and job-control.yaml.`;

class BenchError extends Error {}

const fail = (message) => {
  throw new BenchError(message);
};

const ok = (label, detail) => ({ label, detail, status: 'ok' });

function parseArgs(argv) {
  const opts = {
    spec: null,
    runs: null,
    model: null,
    runDir: null,
    prepareOnly: false,
    noControl: false,
    keep: false,
    reportOnly: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) fail(`missing value for ${arg}`);
      i += 1;
      return argv[i];
    };
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--spec') opts.spec = next();
    else if (arg === '--runs') opts.runs = next();
    else if (arg === '--model') opts.model = next();
    else if (arg === '--run-dir') opts.runDir = next();
    else if (arg === '--prepare-only') opts.prepareOnly = true;
    else if (arg === '--no-control') opts.noControl = true;
    else if (arg === '--keep') opts.keep = true;
    else if (arg === '--report-only') opts.reportOnly = next();
    else if (arg.startsWith('-')) fail(`unknown option: ${arg}`);
    else fail(`unexpected argument: ${arg}`);
  }
  if (opts.help) return opts;
  if (!opts.spec && !opts.reportOnly) fail('missing required --spec <spec.json> (or --report-only <runDir>)');
  if (opts.runs !== null) {
    const runs = Number(opts.runs);
    if (!Number.isInteger(runs) || runs < 1) fail(`--runs must be a positive integer, got: ${opts.runs}`);
    opts.runs = runs;
  }
  return opts;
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

function readText(file, label) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    fail(`${label}: cannot read ${file}: ${error.message}`);
  }
}

function rel(file) {
  if (!file) return '';
  const relative = path.relative(REPO_ROOT, file);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return file;
  return relative.split(path.sep).join('/');
}

function clip(text, max = 4000) {
  const value = String(text ?? '').trim();
  if (value.length <= max) return value;
  return `... ${value.slice(-max)}`;
}

function redact(text, secret) {
  let value = String(text ?? '');
  if (secret && secret !== 'placeholder') value = value.split(secret).join('[redacted]');
  return value;
}

function timestamp() {
  const iso = new Date().toISOString();
  return iso.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

function sanitizeName(value) {
  const cleaned = String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'spec';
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

function parseManifest(text) {
  const lines = text.split(/\r?\n/);
  let name = null;
  const workflows = [];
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
        const item = scalar(part);
        if (item) workflows.push(item);
      }
      continue;
    }
    for (let j = i + 1; j < lines.length; j += 1) {
      const itemLine = lines[j];
      if (!itemLine.trim() || itemLine.trim().startsWith('#')) continue;
      const itemMatch = itemLine.match(/^\s*-\s+(.*)$/);
      if (itemMatch) {
        const item = scalar(itemMatch[1]);
        if (item) workflows.push(item);
        continue;
      }
      if (/^\s+\S/.test(itemLine)) continue;
      i = j - 1;
      break;
    }
  }
  return { name, workflows };
}

function parseWorkflowInputs(text) {
  const lines = text.split(/\r?\n/);
  const inputs = [];
  let inBlock = false;
  let current = null;
  for (const line of lines) {
    if (/^inputs\s*:/.test(line)) {
      inBlock = true;
      const inline = scalar(line.replace(/^inputs\s*:/, ''));
      if (inline === '[]') return [];
      continue;
    }
    if (!inBlock) continue;
    if (line.trim().startsWith('#') || !line.trim()) continue;
    if (/^\S/.test(line)) break;
    if (/^\s*-\s*/.test(line)) {
      const rest = line.replace(/^\s*-\s*/, '').trim();
      current = { name: null, required: false, hasDefault: false };
      inputs.push(current);
      const nameMatch = rest.match(/^name\s*:\s*(.*)$/);
      if (nameMatch) current.name = scalar(nameMatch[1]);
      continue;
    }
    if (!current) continue;
    const field = line.trim().match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!field) continue;
    const key = field[1];
    const value = scalar(field[2]);
    if (key === 'name' && !current.name) current.name = value;
    else if (key === 'required') current.required = value === 'true';
    else if (key === 'default') current.hasDefault = true;
  }
  return inputs.filter((item) => item.name);
}

function collectPromptRefs(text) {
  const refs = [];
  const re = /^\s*prompt_file\s*:\s*(.+)$/gm;
  let match;
  while ((match = re.exec(text))) {
    const ref = scalar(match[1]);
    if (ref) refs.push(ref);
  }
  return refs;
}

function scanInputRefs(text) {
  const refs = new Set();
  const re = /\{\{\s*\.inputs\.([A-Za-z0-9_-]+)\s*\}\}/g;
  let match;
  while ((match = re.exec(text))) refs.add(match[1]);
  return refs;
}

function walkFiles(dir, out = []) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function runCommand(command, args, options = {}) {
  const { cwd = REPO_ROOT, timeout = 30000, env = process.env, maxBuffer = 50 * 1024 * 1024 } = options;
  const result = spawnSync(command, args, {
    cwd,
    env,
    encoding: 'utf8',
    timeout,
    maxBuffer,
  });
  return result;
}

function commandOutput(result) {
  return [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
}

function runOrFail(label, command, args, options = {}) {
  const result = runCommand(command, args, options);
  if (result.error) {
    if (result.error.code === 'ETIMEDOUT') {
      fail(`${label} timed out after ${Math.round((options.timeout ?? 30000) / 1000)}s`);
    }
    fail(`${label} could not run: ${result.error.message}`);
  }
  if (result.status !== 0) {
    fail(`${label} failed (exit ${result.status}):\n${clip(commandOutput(result))}`);
  }
  return result;
}

function resolveSpecPath(value) {
  if (path.isAbsolute(value)) return value;
  const fromCwd = path.resolve(process.cwd(), value);
  if (existsFile(fromCwd)) return fromCwd;
  const fromRepo = path.resolve(REPO_ROOT, value);
  if (existsFile(fromRepo)) return fromRepo;
  return fromCwd;
}

function resolveFromRepo(value) {
  return path.isAbsolute(value) ? value : path.resolve(REPO_ROOT, value);
}

function loadSpec(opts) {
  const specPath = resolveSpecPath(opts.spec);
  if (!existsFile(specPath)) fail(`spec file not found: ${opts.spec}`);
  let raw;
  try {
    raw = JSON.parse(readText(specPath, 'spec'));
  } catch (error) {
    if (error instanceof BenchError) throw error;
    fail(`spec ${specPath} is not valid JSON: ${error.message}`);
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail(`spec ${specPath} must be a JSON object`);
  const requiredString = (field) => {
    if (typeof raw[field] !== 'string' || !raw[field].trim()) {
      fail(`spec ${specPath}: "${field}" must be a non-empty string`);
    }
    return raw[field].trim();
  };
  const name = requiredString('name');
  const pack = requiredString('pack');
  const workflow = requiredString('workflow');
  const task = requiredString('task');
  const rawInputs = raw.inputs === undefined || raw.inputs === null ? {} : raw.inputs;
  if (typeof rawInputs !== 'object' || Array.isArray(rawInputs)) {
    fail(`spec ${specPath}: "inputs" must be an object`);
  }
  const inputs = {};
  for (const [key, value] of Object.entries(rawInputs)) {
    if (value === null || value === undefined) continue;
    if (typeof value === 'object') fail(`spec ${specPath}: input "${key}" must be a scalar`);
    inputs[key] = String(value);
  }
  const skills = raw.skills === undefined || raw.skills === null ? [] : raw.skills;
  if (!Array.isArray(skills) || skills.some((item) => typeof item !== 'string')) {
    fail(`spec ${specPath}: "skills" must be an array of strings`);
  }
  const instruction = raw.instruction === undefined ? null : raw.instruction;
  if (instruction !== null && typeof instruction !== 'string') {
    fail(`spec ${specPath}: "instruction" must be a string or null`);
  }
  const control = raw.control === undefined ? true : Boolean(raw.control);
  const model = typeof raw.model === 'string' && raw.model.trim() ? raw.model.trim() : null;
  return {
    specPath,
    name,
    pack,
    workflow,
    task,
    inputs,
    skills,
    instruction,
    control,
    model,
  };
}

function resolveRunDir(opts, specName) {
  if (opts.runDir) return path.resolve(process.cwd(), opts.runDir);
  const base = path.join(REPO_ROOT, 'harness/bench/workflows/runs', `${sanitizeName(specName)}-${timestamp()}`);
  let candidate = base;
  let suffix = 2;
  while (fs.existsSync(candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

function resolveWorkflowFile(packDir, packName, workflow, manifest) {
  const workflowsDir = path.join(packDir, 'workflows');
  const candidates = [];
  for (const entry of manifest.workflows) {
    const base = String(entry).replace(/\.ya?ml$/i, '');
    if (base === workflow) {
      candidates.push(path.join(workflowsDir, `${base}.yaml`));
      candidates.push(path.join(workflowsDir, `${base}.yml`));
      if (/\.ya?ml$/i.test(String(entry))) candidates.push(path.join(workflowsDir, String(entry)));
    }
  }
  candidates.push(path.join(workflowsDir, `${workflow}.yaml`));
  candidates.push(path.join(workflowsDir, `${workflow}.yml`));
  for (const candidate of candidates) {
    if (existsFile(candidate)) return candidate;
  }
  if (existsDir(workflowsDir)) {
    for (const file of walkFiles(workflowsDir)) {
      if (!/\.ya?ml$/i.test(file)) continue;
      const text = readText(file, 'workflow');
      const match = text.match(/^name\s*:\s*(.*)$/m);
      if (match && scalar(match[1]) === workflow) return file;
    }
  }
  fail(
    `workflow "${workflow}" is not in pack "${packName}": expected ${path.join(workflowsDir, `${workflow}.yaml`)}. Manifest lists: ${manifest.workflows.join(', ') || '(none)'}`,
  );
}

function resolvePromptPath(raw, packDir) {
  let value = raw
    .replace(/\{\{\s*\.awf\.prompts_dir\s*\}\}/g, path.join(packDir, 'prompts'))
    .replace(/\{\{\s*\.awf\.pack_dir\s*\}\}/g, packDir);
  if (value.includes('{{')) fail(`unresolved template in prompt_file: ${raw}`);
  const candidates = [];
  if (path.isAbsolute(value)) candidates.push(value);
  else {
    candidates.push(path.join(packDir, value));
    candidates.push(path.join(packDir, 'prompts', value));
  }
  for (const candidate of candidates) {
    if (existsFile(candidate)) return candidate;
  }
  return candidates[0];
}

function hashPack(packDir, extra) {
  const hash = crypto.createHash('sha256');
  hash.update(String(extra));
  hash.update('\0');
  for (const file of walkFiles(packDir)) {
    const relative = path.relative(packDir, file).split(path.sep).join('/');
    hash.update(relative);
    hash.update('\0');
    hash.update(fs.readFileSync(file));
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 12);
}

function dockerfileFor(packName, workflow) {
  return `FROM ${BASE_IMAGE}

# Candidate workflow pack layer built by harness/bench/workflows/bench.mjs.
COPY pack/ /opt/awf/workflow-packs/${packName}/

RUN set -eu; \\
    mkdir -p /root/.local/share/awf/workflow-packs /app/.awf/workflow-packs; \\
    cp -a /opt/awf/workflow-packs/${packName} /root/.local/share/awf/workflow-packs/${packName}; \\
    cp -a /opt/awf/workflow-packs/${packName} /app/.awf/workflow-packs/${packName}; \\
    awf workflow list --format json | jq -e 'any(.[]; .name == "${packName}" and (.workflows | index("${workflow}")) != null)' >/dev/null; \\
    if awf validate --pack "${packName}" >/dev/null 2>&1; then echo "pack validate: ok"; else awf validate --dir /opt/awf/workflow-packs/${packName}/workflows; fi; \\
    awf workflow info "${packName}" >/dev/null
`;
}

function buildImage({ packDir, packName, workflow, keep }) {
  const inspectBase = runCommand('docker', ['image', 'inspect', '--format', '{{.Id}}', BASE_IMAGE], { timeout: 30000 });
  if (inspectBase.error) fail(`docker is not available: ${inspectBase.error.message}`);
  if (inspectBase.status !== 0) {
    fail(`missing base image ${BASE_IMAGE}. Build it with ./harness/bench/harbor/build.sh`);
  }
  const baseId = inspectBase.stdout.trim();
  const hash = hashPack(packDir, `${baseId}:${packName}:${workflow}:${dockerfileFor(packName, workflow)}`);
  const image = `opencode-harness-wf:${hash}`;
  const inspectExisting = runCommand('docker', ['image', 'inspect', '--format', '{{.Id}}', image], { timeout: 30000 });
  if (inspectExisting.status === 0) {
    return { image, imageId: inspectExisting.stdout.trim(), reused: true, keptContext: null };
  }
  const contextDir = fs.mkdtempSync(path.join(os.tmpdir(), 'awf-wf-build-'));
  let built = false;
  try {
    fs.cpSync(packDir, path.join(contextDir, 'pack'), { recursive: true });
    fs.writeFileSync(path.join(contextDir, 'Dockerfile'), dockerfileFor(packName, workflow));
    const build = runCommand('docker', ['build', '--file', path.join(contextDir, 'Dockerfile'), '--tag', image, contextDir], {
      timeout: 600000,
    });
    if (build.error) {
      fail(`docker build failed to start: ${build.error.message}`);
    }
    if (build.status !== 0) {
      fail(`docker build failed for ${image} (exit ${build.status}):\n${clip(commandOutput(build))}\nBuild context: ${contextDir}`);
    }
    built = true;
  } finally {
    if (built && !keep) fs.rmSync(contextDir, { recursive: true, force: true });
  }
  const inspect = runOrFail('docker image inspect', 'docker', ['image', 'inspect', '--format', '{{.Id}}', image], { timeout: 30000 });
  return { image, imageId: inspect.stdout.trim(), reused: false, keptContext: keep ? contextDir : null };
}

function effectiveInstruction({ sourceDir, spec, workflow, warnings }) {
  if (!existsDir(sourceDir)) fail(`task directory not found: ${sourceDir}`);
  let text;
  if (spec.instruction !== null) {
    text = spec.instruction;
  } else {
    const instructionPath = path.join(sourceDir, 'instruction.md');
    if (!existsFile(instructionPath)) {
      fail(`task ${sourceDir} has no instruction.md and spec.instruction is null`);
    }
    text = fs.readFileSync(instructionPath, 'utf8');
  }
  if (!text.includes('awf_run')) {
    warnings.push(
      'task instruction does not mention awf_run. Workflow-invocation rate will be zero unless the agent is told to call awf_run.',
    );
  }
  if (!text.includes('awf_follow') && !/\bwait\b/.test(text)) {
    warnings.push(
      'task instruction does not mention wait: true or awf_follow. The parent session can end early and cancel the workflow unless awf_run blocks until the run ends or the parent loops awf_follow until completed or failed.',
    );
  }
  if (!text.includes(workflow)) {
    warnings.push(
      `task instruction does not mention the workflow name "${workflow}". The agent may not pick the candidate workflow.`,
    );
  }
  return text;
}

function prepareTask({ sourceDir, destDir, image, instructionText, override }) {
  if (!existsDir(sourceDir)) fail(`task directory not found: ${sourceDir}`);
  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(destDir), { recursive: true });
  fs.cpSync(sourceDir, destDir, { recursive: true });
  const tomlPath = path.join(destDir, 'task.toml');
  if (!existsFile(tomlPath)) fail(`task ${sourceDir} has no task.toml`);
  const toml = fs.readFileSync(tomlPath, 'utf8');
  if (!/^\s*docker_image\s*=\s*.*$/m.test(toml)) {
    fail(
      `task ${sourceDir} has no docker_image line in task.toml. The workflow bench requires a prebuilt-image task and will not build its Dockerfile.`,
    );
  }
  const updated = toml.replace(/^(\s*)docker_image\s*=\s*.*$/m, `$1docker_image = "${image}"`);
  fs.writeFileSync(tomlPath, updated);
  if (override) fs.writeFileSync(path.join(destDir, 'instruction.md'), instructionText);
  return destDir;
}

function jobYaml({ jobName, runs, model, runDir, taskPath, skills, disabled }) {
  const skillsBlock = skills.length
    ? `\n    skills:\n${skills.map((skill) => `      - ${JSON.stringify(skill)}`).join('\n')}`
    : '';
  return `schema_version: 2
job_name: ${jobName}
jobs_dir: ${JSON.stringify(path.join(runDir, 'jobs'))}
n_samples: ${runs}
n_concurrent_trials: 1
agents:
  - name: opencode-v2
    model_name: ${JSON.stringify(model)}${skillsBlock}
    kwargs:
      skip_install: true
      opencode_config:
        permissions:
          - { action: read, resource: "*", effect: allow }
          - { action: glob, resource: "*", effect: allow }
          - { action: grep, resource: "*", effect: allow }
          - { action: list, resource: "*", effect: allow }
          - { action: edit, resource: "*", effect: allow }
          - { action: write, resource: "*", effect: allow }
          - { action: shell, resource: "*", effect: allow }
          - { action: mcp.use, resource: "*", effect: allow }
        policies:
          - { action: mcp.use, resource: "*", effect: allow }
        plugins:
          - package: /opt/opencode-harness
            options:
              log: /logs/agent/harness-metrics.jsonl
              disabled: ${JSON.stringify(disabled)}
              plugins:
                awf:
                  packsDir: /opt/awf/workflow-packs
                  dotsHome: /opt/opencode-dots
                  workflowsDir: /opt/opencode-dots/workflows
                  stateDir: /logs/agent/awf-state
    env:
      OPENCODE_API_KEY: "\${OPENCODE_API_KEY}"
tasks:
  - path: ${JSON.stringify(taskPath)}
`;
}

function validateJob({ jobPath, expectedJobName, runs, model, taskPath, harborEnv, secret, label }) {
  const printConfig = runCommand('bash', [RUN_HARBOR, 'run', '--print-config', '-c', jobPath], {
    cwd: REPO_ROOT,
    env: harborEnv,
    timeout: 120000,
  });
  if (printConfig.error) fail(`${label} --print-config could not run: ${printConfig.error.message}`);
  if (printConfig.status !== 0) {
    fail(
      `${label} --print-config failed (exit ${printConfig.status}):\n${clip(redact(commandOutput(printConfig), secret))}`,
    );
  }
  let config;
  try {
    config = JSON.parse(printConfig.stdout);
  } catch (error) {
    fail(`${label} --print-config did not return JSON: ${error.message}\n${clip(redact(printConfig.stdout, secret))}`);
  }
  if (config.job_name !== expectedJobName) {
    fail(`${label} --print-config job_name is ${config.job_name}, expected ${expectedJobName}`);
  }
  if (Number(config.n_samples) !== runs) {
    fail(`${label} --print-config n_samples is ${config.n_samples}, expected ${runs}`);
  }
  const tasks = Array.isArray(config.tasks) ? config.tasks : [];
  if (tasks.length !== 1) {
    fail(`${label} --print-config resolves ${tasks.length} tasks, expected 1`);
  }
  const resolvedTask = path.resolve(REPO_ROOT, String(tasks[0]?.path ?? ''));
  if (resolvedTask !== path.resolve(taskPath)) {
    fail(`${label} --print-config task path is ${tasks[0]?.path}, expected ${taskPath}`);
  }
  const agent = Array.isArray(config.agents) ? config.agents[0] : null;
  if (!agent || agent.name !== 'opencode-v2') fail(`${label} --print-config agent is not opencode-v2`);
  if (agent.model_name !== model) fail(`${label} --print-config model is ${agent.model_name}, expected ${model}`);

  const dryRun = runCommand('bash', [RUN_HARBOR, 'run', '--dry-run', '-c', jobPath], {
    cwd: REPO_ROOT,
    env: harborEnv,
    timeout: 120000,
  });
  if (dryRun.error) fail(`${label} --dry-run could not run: ${dryRun.error.message}`);
  if (dryRun.status !== 0) {
    fail(`${label} --dry-run failed (exit ${dryRun.status}):\n${clip(redact(commandOutput(dryRun), secret))}`);
  }
  const dryOutput = commandOutput(dryRun);
  if (!/Dry run OK/i.test(dryOutput)) {
    fail(`${label} --dry-run did not report success:\n${clip(redact(dryOutput, secret))}`);
  }
  const countMatch = dryOutput.match(/Dry run OK\s*[^0-9\n]*(\d+)\s+trial/i);
  const expectedTrials = runs;
  if (countMatch && Number(countMatch[1]) !== expectedTrials) {
    fail(`${label} --dry-run reports ${countMatch[1]} trials, expected ${expectedTrials}`);
  }
  const trialDetail = countMatch ? `${countMatch[1]} trial(s)` : 'trial count not reported';
  return `--print-config ok, --dry-run OK (${trialDetail})`;
}

function buildJobArms({ spec, opts, runDir, model, image, taskDir, taskName, warnings }) {
  const controlEnabled = spec.control && !opts.noControl;
  const armNames = controlEnabled ? ['workflow', 'control'] : ['workflow'];
  const taskPathBase = path.join(runDir, 'tasks', taskName);
  const skills = spec.skills.map((skill) => resolveFromRepo(skill));
  for (const skill of skills) {
    if (!fs.existsSync(skill)) fail(`skill path not found: ${skill}`);
  }
  const instructionText = effectiveInstruction({ sourceDir: taskDir, spec, workflow: spec.workflow, warnings });
  const override = spec.instruction !== null;
  const runTag = `${sanitizeName(path.basename(runDir))}-${crypto.randomBytes(2).toString('hex')}`;
  const arms = [];
  for (const arm of armNames) {
    const armImage = arm === 'workflow' ? image : BASE_IMAGE;
    const destDir = path.join(taskPathBase, arm);
    prepareTask({ sourceDir: taskDir, destDir, image: armImage, instructionText, override });
    const jobName = `${sanitizeName(spec.name)}-${arm}-${runTag}`;
    const jobPath = path.join(runDir, `job-${arm}.yaml`);
    const disabled = arm === 'workflow' ? [] : ['awf'];
    const yaml = jobYaml({
      jobName,
      runs: opts.runs ?? 1,
      model,
      runDir,
      taskPath: destDir,
      skills,
      disabled,
    });
    fs.writeFileSync(jobPath, yaml);
    arms.push({ arm, jobName, jobPath, taskPath: destDir, jobDir: path.join(runDir, 'jobs', jobName), image: armImage });
  }
  return { arms, controlEnabled, instructionText };
}

function printPreflight(rows, warnings, extraLines = []) {
  console.log('Preflight');
  const width = Math.max(...rows.map((row) => row.label.length), 0);
  for (const row of rows) {
    console.log(`  ${row.status.padEnd(4)}  ${row.label.padEnd(width)}  ${row.detail}`);
  }
  if (warnings.length) {
    console.log('Warnings');
    for (const warning of warnings) console.log(`  - ${warning}`);
  }
  for (const line of extraLines) console.log(line);
}

function readJsonl(file) {
  if (!existsFile(file)) return [];
  const events = [];
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      // skip a torn or malformed line
    }
  }
  return events;
}

function readJsonFile(file) {
  if (!existsFile(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function mergeCounts(target, source) {
  for (const [key, value] of Object.entries(source)) {
    target[key] = (target[key] || 0) + value;
  }
  return target;
}

function stats(values) {
  const nums = values.filter((value) => typeof value === 'number' && Number.isFinite(value));
  if (nums.length === 0) {
    return { n: 0, mean: null, min: null, max: null, stdDev: null, spread: null };
  }
  const sum = nums.reduce((total, value) => total + value, 0);
  const mean = sum / nums.length;
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const variance = nums.reduce((total, value) => total + (value - mean) ** 2, 0) / nums.length;
  return {
    n: nums.length,
    mean: round(mean),
    min: round(min),
    max: round(max),
    stdDev: round(Math.sqrt(variance)),
    spread: round(max - min),
  };
}

function round(value, digits = 2) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function readReward(trialDir, result) {
  const fromResult = result?.verifier_result?.rewards?.reward;
  if (fromResult !== undefined && fromResult !== null) return fromResult;
  const rewardPath = path.join(trialDir, 'verifier', 'reward.txt');
  if (!existsFile(rewardPath)) return null;
  const text = fs.readFileSync(rewardPath, 'utf8').trim();
  const number = Number(text);
  return Number.isFinite(number) ? number : text;
}

function readTrialReviews(trialDir) {
  const entries = [];
  const roots = [path.join(trialDir, 'agent', 'awf-state'), path.join(trialDir, 'logs', 'agent', 'awf-state')];
  const seen = new Set();
  for (const root of roots) {
    if (!existsDir(root)) continue;
    for (const name of fs.readdirSync(root).sort()) {
      const dir = path.join(root, name);
      if (!existsDir(dir)) continue;
      const verdictPath = path.join(dir, 'review.verdict');
      const roundPath = path.join(dir, 'round');
      if (!existsFile(verdictPath) && !existsFile(roundPath)) continue;
      const key = `${name}:${dir}`;
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({
        workflow: name,
        verdict: existsFile(verdictPath) ? fs.readFileSync(verdictPath, 'utf8').trim() : null,
        round: existsFile(roundPath) ? fs.readFileSync(roundPath, 'utf8').trim() : null,
      });
    }
  }
  return entries;
}

function readTrialStates(trialDir) {
  const statesDir = path.join(trialDir, 'agent', 'opencode-v2', 'xdg-data', 'awf', 'states');
  if (!existsDir(statesDir)) return [];
  const entries = [];
  for (const file of walkFiles(statesDir)) {
    if (!file.endsWith('.json')) continue;
    const state = readJsonFile(file);
    if (!state || typeof state !== 'object') continue;
    entries.push({
      file: path.basename(file),
      workflow: state.WorkflowName ?? null,
      status: state.Status ?? 'unknown',
      exitCode: state.ExitCode ?? null,
      currentStep: state.CurrentStep ?? null,
    });
  }
  return entries;
}

function readParentSessionId(trialDir, awfEvents) {
  const trajectory = readJsonFile(path.join(trialDir, 'agent', 'trajectory.json'));
  if (trajectory && typeof trajectory.session_id === 'string' && trajectory.session_id) {
    return trajectory.session_id;
  }
  for (const event of awfEvents) {
    if (event.event === 'run' && event.status === 'started' && typeof event.sessionID === 'string' && event.sessionID) {
      return event.sessionID;
    }
  }
  return null;
}

function harborTokenView(reportedTokens) {
  return {
    tokenSource: 'harbor',
    allTokens: {
      input: reportedTokens.input,
      output: reportedTokens.output,
      cacheRead: reportedTokens.cache,
      cacheWrite: 0,
    },
    mainInputTokens: reportedTokens.input,
    workerInputTokens: 0,
    sessions: 1,
    workerSessions: 0,
    mainSessionId: null,
    mainSessionSelection: 'harbor_fallback',
    sessionTitles: [],
    sessionsDetail: [],
  };
}

function readSessionTokens(trialDir, awfEvents) {
  const sourceDb = path.join(trialDir, 'agent', 'opencode-v2', 'xdg-data', 'opencode', 'opencode.db');
  if (!existsFile(sourceDb)) return null;
  let rows;
  let tempDir = null;
  try {
    // A read-only open of a WAL database still touches the -shm file. Copy the
    // database and sidecars to a temporary directory so saved trial files stay
    // untouched.
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'awf-opencode-db-'));
    const dbPath = path.join(tempDir, 'opencode.db');
    fs.copyFileSync(sourceDb, dbPath);
    for (const suffix of ['-wal', '-shm']) {
      if (existsFile(`${sourceDb}${suffix}`)) fs.copyFileSync(`${sourceDb}${suffix}`, `${dbPath}${suffix}`);
    }
    let db;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
    } catch {
      db = new DatabaseSync(dbPath);
    }
    try {
      rows = db
        .prepare('select id, title, tokens_input, tokens_output, tokens_cache_read, tokens_cache_write from session_v2')
        .all();
    } finally {
      db.close();
    }
  } catch {
    return null;
  } finally {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  }
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const sessions = rows.map((row) => {
    const inputOnly = Number(row.tokens_input ?? 0) || 0;
    const cacheRead = Number(row.tokens_cache_read ?? 0) || 0;
    return {
      id: String(row.id ?? ''),
      title: row.title === null || row.title === undefined ? '' : String(row.title),
      inputOnly,
      cacheRead,
      inputTokens: inputOnly + cacheRead,
      outputTokens: Number(row.tokens_output ?? 0) || 0,
      cacheWrite: Number(row.tokens_cache_write ?? 0) || 0,
    };
  });
  const parentId = readParentSessionId(trialDir, awfEvents);
  let mainIndex = parentId ? sessions.findIndex((session) => session.id === parentId) : -1;
  let mainSelection = 'parent_session_id';
  if (mainIndex < 0) {
    mainIndex = 0;
    for (let i = 1; i < sessions.length; i += 1) {
      const current = sessions[i];
      const best = sessions[mainIndex];
      if (
        current.inputTokens > best.inputTokens ||
        (current.inputTokens === best.inputTokens && current.outputTokens > best.outputTokens)
      ) {
        mainIndex = i;
      }
    }
    mainSelection = 'largest_session';
  }
  const main = sessions[mainIndex];
  const workers = sessions.filter((_, index) => index !== mainIndex);
  return {
    tokenSource: 'opencode_db',
    allTokens: {
      input: sessions.reduce((total, session) => total + session.inputTokens, 0),
      output: sessions.reduce((total, session) => total + session.outputTokens, 0),
      cacheRead: sessions.reduce((total, session) => total + session.cacheRead, 0),
      cacheWrite: sessions.reduce((total, session) => total + session.cacheWrite, 0),
    },
    mainInputTokens: main.inputTokens,
    workerInputTokens: workers.reduce((total, session) => total + session.inputTokens, 0),
    sessions: sessions.length,
    workerSessions: Math.max(0, sessions.length - 1),
    mainSessionId: main.id || null,
    mainSessionSelection: mainSelection,
    sessionTitles: sessions.map((session) => session.title || session.id),
    sessionsDetail: sessions.map((session, index) => ({
      id: session.id,
      title: session.title,
      role: index === mainIndex ? 'main' : 'worker',
      inputTokensIncludingCache: session.inputTokens,
      outputTokens: session.outputTokens,
      cacheReadTokens: session.cacheRead,
      cacheWriteTokens: session.cacheWrite,
    })),
  };
}

function parseTrial(trialDir, workflow) {
  const resultPath = path.join(trialDir, 'result.json');
  const result = readJsonFile(resultPath);
  const fallbackName = path.basename(trialDir);
  const trialName = result?.trial_name || fallbackName;
  const taskName = result?.task_name || fallbackName.split('__')[0];
  const reward = readReward(trialDir, result);
  const rewardNumber = typeof reward === 'number' ? reward : Number(reward);
  const pass = Number.isFinite(rewardNumber) ? rewardNumber >= 1 : false;
  const exception = result?.exception_info ?? null;
  const agentResult = result?.agent_result ?? null;
  const reportedTokens = {
    input: Number(agentResult?.n_input_tokens ?? 0) || 0,
    output: Number(agentResult?.n_output_tokens ?? 0) || 0,
    cache: Number(agentResult?.n_cache_tokens ?? 0) || 0,
  };
  const startedAt = result?.started_at ? Date.parse(result.started_at) : NaN;
  const finishedAt = result?.finished_at ? Date.parse(result.finished_at) : NaN;
  const wallSec = Number.isFinite(startedAt) && Number.isFinite(finishedAt) ? round((finishedAt - startedAt) / 1000) : null;

  const events = readJsonl(path.join(trialDir, 'agent', 'harness-metrics.jsonl'));
  const awfEvents = events.filter((event) => event && event.plugin === 'opencode-awf');
  const runEvents = awfEvents.filter((event) => event.event === 'run');
  const startedRuns = runEvents.filter((event) => event.status === 'started').length;
  const completedExit0Runs = runEvents.filter(
    (event) => event.status === 'completed' && (event.exitCode === 0 || event.exitCode === undefined || event.exitCode === null),
  ).length;
  const failedRuns = runEvents.filter(
    (event) =>
      event.status === 'failed' ||
      (event.status === 'completed' && typeof event.exitCode === 'number' && event.exitCode !== 0),
  ).length;
  const exitCodes = {};
  const runStatuses = {};
  for (const event of runEvents) {
    const statusKey = String(event.status ?? 'unknown');
    runStatuses[statusKey] = (runStatuses[statusKey] || 0) + 1;
    if (event.status === 'started') continue;
    const codeKey = event.exitCode === undefined || event.exitCode === null ? 'null' : String(event.exitCode);
    exitCodes[codeKey] = (exitCodes[codeKey] || 0) + 1;
  }
  const stepEvents = awfEvents.filter((event) => event.event === 'step').length;
  const workflowInvoked = runEvents.length > 0;
  const tokenView = readSessionTokens(trialDir, awfEvents) ?? harborTokenView(reportedTokens);
  const states = readTrialStates(trialDir);
  const reviews = readTrialReviews(trialDir);

  const failure = !pass || exception
    ? {
        trial: trialName,
        task: taskName,
        reward: reward === null ? null : reward,
        reason: exception
          ? typeof exception === 'string'
            ? exception
            : [exception.exception_type, exception.exception_message].filter(Boolean).join(': ') ||
              JSON.stringify(exception)
          : `reward ${reward === null ? 'missing' : reward}`,
      }
    : null;

  return {
    trial: trialName,
    task: taskName,
    resultFound: Boolean(result),
    reward,
    rewardKey: reward === null ? 'missing' : String(reward),
    pass,
    exception,
    failure,
    tokens: reportedTokens,
    reportedTokens,
    tokenSource: tokenView.tokenSource,
    allTokens: tokenView.allTokens,
    mainInputTokens: tokenView.mainInputTokens,
    workerInputTokens: tokenView.workerInputTokens,
    sessions: tokenView.sessions,
    workerSessions: tokenView.workerSessions,
    mainSessionId: tokenView.mainSessionId,
    mainSessionSelection: tokenView.mainSessionSelection,
    sessionTitles: tokenView.sessionTitles,
    sessionsDetail: tokenView.sessionsDetail,
    wallSec,
    workflowInvoked,
    metrics: {
      awfEvents: awfEvents.length,
      runEvents: runEvents.length,
      startedRuns,
      completedExit0Runs,
      failedRuns,
      exitCodes,
      runStatuses,
      stepEvents,
    },
    states,
    reviews,
  };
}

function collectArm({ arm, jobName, jobDir, workflow }) {
  const jobResultPath = path.join(jobDir, 'result.json');
  const jobResult = readJsonFile(jobResultPath);
  let trialDirs = [];
  if (existsDir(jobDir)) {
    trialDirs = fs
      .readdirSync(jobDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsFile(path.join(jobDir, entry.name, 'result.json')))
      .map((entry) => path.join(jobDir, entry.name))
      .sort();
  }
  const trials = trialDirs.map((dir) => parseTrial(dir, workflow));
  const passCount = trials.filter((trial) => trial.pass).length;
  const runs = trials.length;
  const rewardCounts = {};
  const workflowOutcomeDistribution = {};
  const exitCodes = {};
  const stepEvents = { total: 0, mean: null };
  const stateStatuses = {};
  const reviewVerdicts = {};
  const reviewRounds = {};
  for (const trial of trials) {
    rewardCounts[trial.rewardKey] = (rewardCounts[trial.rewardKey] || 0) + 1;
    mergeCounts(exitCodes, trial.metrics.exitCodes);
    stepEvents.total += trial.metrics.stepEvents;
    for (const state of trial.states) {
      stateStatuses[state.status] = (stateStatuses[state.status] || 0) + 1;
    }
    if (trial.states.length > 0) {
      for (const state of trial.states) {
        workflowOutcomeDistribution[state.status] = (workflowOutcomeDistribution[state.status] || 0) + 1;
      }
    } else {
      for (const [status, count] of Object.entries(trial.metrics.runStatuses)) {
        workflowOutcomeDistribution[status] = (workflowOutcomeDistribution[status] || 0) + count;
      }
      if (trial.metrics.runEvents === 0) {
        workflowOutcomeDistribution.none = (workflowOutcomeDistribution.none || 0) + 1;
      }
    }
    for (const review of trial.reviews) {
      if (review.verdict !== null && review.verdict !== undefined && review.verdict !== '') {
        const key = String(review.verdict);
        reviewVerdicts[key] = (reviewVerdicts[key] || 0) + 1;
      }
      if (review.round !== null && review.round !== undefined && review.round !== '') {
        const key = String(review.round);
        reviewRounds[key] = (reviewRounds[key] || 0) + 1;
      }
    }
  }
  stepEvents.mean = runs > 0 ? round(stepEvents.total / runs) : null;

  const failures = trials.map((trial) => trial.failure).filter(Boolean);
  const startedRuns = trials.reduce((total, trial) => total + trial.metrics.startedRuns, 0);
  const completedExit0Runs = trials.reduce((total, trial) => total + trial.metrics.completedExit0Runs, 0);
  const failedRuns = trials.reduce((total, trial) => total + trial.metrics.failedRuns, 0);
  const invokedTrials = trials.filter((trial) => trial.workflowInvoked).length;
  const notInvoked = trials.filter((trial) => !trial.workflowInvoked).map((trial) => trial.trial);
  const tokenSources = {};
  for (const trial of trials) {
    tokenSources[trial.tokenSource] = (tokenSources[trial.tokenSource] || 0) + 1;
  }
  const totalSessions = trials.reduce((total, trial) => total + (trial.sessions || 0), 0);
  const totalWorkerSessions = trials.reduce((total, trial) => total + (trial.workerSessions || 0), 0);

  return {
    arm,
    jobName,
    jobDir,
    runs,
    passCount,
    passRate: runs > 0 ? round(passCount / runs) : null,
    rewardCounts,
    failures,
    exceptions: trials.filter((trial) => trial.exception).length,
    sessions: totalSessions,
    workerSessions: totalWorkerSessions,
    sessionsPerRun: runs > 0 ? round(totalSessions / runs) : null,
    workerSessionsPerRun: runs > 0 ? round(totalWorkerSessions / runs) : null,
    tokenSources,
    tokens: {
      label: 'all sessions, input includes cache read',
      input: stats(trials.map((trial) => trial.allTokens.input)),
      output: stats(trials.map((trial) => trial.allTokens.output)),
      cache: stats(trials.map((trial) => trial.allTokens.cacheRead)),
      cacheRead: stats(trials.map((trial) => trial.allTokens.cacheRead)),
      cacheWrite: stats(trials.map((trial) => trial.allTokens.cacheWrite)),
    },
    mainInputTokens: stats(trials.map((trial) => trial.mainInputTokens)),
    workerInputTokens: stats(trials.map((trial) => trial.workerInputTokens)),
    reportedTokens: {
      label: 'Harbor agent_result main session only',
      input: stats(trials.map((trial) => trial.reportedTokens.input)),
      output: stats(trials.map((trial) => trial.reportedTokens.output)),
      cache: stats(trials.map((trial) => trial.reportedTokens.cache)),
    },
    wallSec: stats(trials.map((trial) => trial.wallSec)),
    workflowOutcomeDistribution,
    workflowInvokedRuns: invokedTrials,
    workflowNotInvokedRuns: notInvoked,
    workflowMetrics: {
      startedRuns,
      completedExit0Runs,
      failedRuns,
      exitCodes,
      stepEvents,
      stateStatuses,
      reviewVerdicts,
      reviewRounds,
    },
    jobSummary: jobResult
      ? {
          n_total_trials: jobResult.n_total_trials ?? null,
          stats: jobResult.stats
            ? {
                n_completed_trials: jobResult.stats.n_completed_trials ?? null,
                n_errored_trials: jobResult.stats.n_errored_trials ?? null,
                n_input_tokens: jobResult.stats.n_input_tokens ?? null,
                n_output_tokens: jobResult.stats.n_output_tokens ?? null,
                n_cache_tokens: jobResult.stats.n_cache_tokens ?? null,
              }
            : null,
        }
      : null,
    trials: trials.map((trial) => ({
      trial: trial.trial,
      task: trial.task,
      reward: trial.reward,
      pass: trial.pass,
      exception: trial.exception,
      sessions: trial.sessions,
      workerSessions: trial.workerSessions,
      tokenSource: trial.tokenSource,
      allTokens: trial.allTokens,
      mainInputTokens: trial.mainInputTokens,
      workerInputTokens: trial.workerInputTokens,
      reportedTokens: trial.reportedTokens,
      tokens: trial.tokens,
      mainSessionId: trial.mainSessionId,
      mainSessionSelection: trial.mainSessionSelection,
      sessionTitles: trial.sessionTitles,
      sessionsDetail: trial.sessionsDetail,
      wallSec: trial.wallSec,
      workflowInvoked: trial.workflowInvoked,
      metrics: trial.metrics,
      states: trial.states,
      reviews: trial.reviews,
    })),
  };
}

function percentChange(workflowValue, controlValue) {
  if (typeof workflowValue !== 'number' || typeof controlValue !== 'number') return null;
  if (!Number.isFinite(workflowValue) || !Number.isFinite(controlValue) || controlValue === 0) return null;
  return round(((workflowValue - controlValue) / controlValue) * 100);
}

function buildReport({ spec, opts, packDir, packName, workflow, image, imageId, runDir, model, runs, armConfigs, execution, warnings }) {
  const workflowConfig = armConfigs.find((item) => item.arm === 'workflow');
  const controlConfig = armConfigs.find((item) => item.arm === 'control');
  const workflowArm = collectArm({
    arm: 'workflow',
    jobName: workflowConfig.jobName,
    jobDir: workflowConfig.jobDir,
    workflow,
  });
  const controlArm = controlConfig
    ? collectArm({
        arm: 'control',
        jobName: controlConfig.jobName,
        jobDir: controlConfig.jobDir,
        workflow,
      })
    : null;

  const workflowSpecific = {
    trials: workflowArm.runs,
    startedRuns: workflowArm.workflowMetrics.startedRuns,
    completedExit0Runs: workflowArm.workflowMetrics.completedExit0Runs,
    failedRuns: workflowArm.workflowMetrics.failedRuns,
    exitCodes: workflowArm.workflowMetrics.exitCodes,
    stepEvents: workflowArm.workflowMetrics.stepEvents.total,
    stepEventsMean: workflowArm.workflowMetrics.stepEvents.mean,
    stateStatuses: workflowArm.workflowMetrics.stateStatuses,
    reviewVerdicts: workflowArm.workflowMetrics.reviewVerdicts,
    reviewRounds: workflowArm.workflowMetrics.reviewRounds,
    workflowInvokedRuns: workflowArm.workflowInvokedRuns,
    workflowNotInvokedRuns: workflowArm.workflowNotInvokedRuns,
  };

  const armConsistency = (arm) => ({
    passOutcomeDistribution: arm.rewardCounts,
    workflowOutcomeDistribution: arm.workflowOutcomeDistribution,
    tokenSpread: {
      input: {
        label: 'all sessions, includes cache read',
        stdDev: arm.tokens.input.stdDev,
        spread: arm.tokens.input.spread,
      },
      output: { stdDev: arm.tokens.output.stdDev, spread: arm.tokens.output.spread },
      cacheRead: { stdDev: arm.tokens.cacheRead.stdDev, spread: arm.tokens.cacheRead.spread },
    },
    wallSpread: { stdDev: arm.wallSec.stdDev, spread: arm.wallSec.spread },
    workflowNotInvokedRuns: arm.arm === 'workflow' ? arm.workflowNotInvokedRuns : [],
  });

  const consistency = {
    arms: {
      workflow: armConsistency(workflowArm),
      control: controlArm ? armConsistency(controlArm) : null,
    },
    workflowNotInvokedRuns: workflowArm.workflowNotInvokedRuns,
  };

  const totalOf = (stat) => (stat && stat.mean !== null ? round(stat.mean * stat.n) : null);
  const consumptionArm = (arm) =>
    arm
      ? {
          runs: arm.runs,
          sessions: arm.sessions,
          workerSessions: arm.workerSessions,
          tokenSource: arm.tokenSources,
          inputTokens: {
            label: 'all sessions, includes cache read',
            total: totalOf(arm.tokens.input),
            ...arm.tokens.input,
          },
          mainInputTokens: { total: totalOf(arm.mainInputTokens), ...arm.mainInputTokens },
          workerInputTokens: { total: totalOf(arm.workerInputTokens), ...arm.workerInputTokens },
          outputTokens: { total: totalOf(arm.tokens.output), ...arm.tokens.output },
          cacheReadTokens: { total: totalOf(arm.tokens.cacheRead), ...arm.tokens.cacheRead },
          cacheWriteTokens: { total: totalOf(arm.tokens.cacheWrite), ...arm.tokens.cacheWrite },
          reportedInputTokens: {
            label: 'Harbor agent_result main session only',
            total: totalOf(arm.reportedTokens.input),
            ...arm.reportedTokens.input,
          },
          wallSec: { total: totalOf(arm.wallSec), ...arm.wallSec },
        }
      : null;
  const consumption = {
    workflow: consumptionArm(workflowArm),
    control: consumptionArm(controlArm),
    workflowConcurrency: 'not measured',
  };

  const controlPresent = Boolean(controlArm && controlArm.runs > 0);
  const passRateDelta =
    controlPresent && workflowArm.passRate !== null && controlArm.passRate !== null
      ? round(workflowArm.passRate - controlArm.passRate)
      : null;
  const usefulness = {
    controlPresent,
    nPerArm: { workflow: workflowArm.runs, control: controlArm ? controlArm.runs : 0 },
    passRateDelta,
    inputTokenPercentChange: controlPresent
      ? percentChange(workflowArm.tokens.input.mean, controlArm.tokens.input.mean)
      : null,
    inputTokenPercentChangeBasis: 'all-session input tokens including cache read from trial opencode.db',
    wallPercentChange: controlPresent ? percentChange(workflowArm.wallSec.mean, controlArm.wallSec.mean) : null,
    workflowInvokedRuns: workflowArm.workflowInvokedRuns,
    workflowRuns: workflowArm.runs,
    proven: false,
    caveat:
      'N is small. Usefulness is not proven unless the workflow was invoked and the deltas exceed noise.',
  };

  const hints = [];
  if (workflowArm.runs === 0) {
    hints.push(
      'Why not useful yet: no workflow trials were collected. Check the job exit code and Harbor logs before comparing arms.',
    );
  }
  if (workflowArm.workflowMetrics.startedRuns === 0) {
    hints.push(
      'Why not useful yet: the workflow was never invoked (0 opencode-awf/run started events). Make the task instruction call awf_run (with wait: true or an awf_follow loop), then rerun.',
    );
  }
  if (
    workflowArm.runs > 0 &&
    controlPresent &&
    workflowArm.passCount === workflowArm.runs &&
    controlArm.passCount === controlArm.runs
  ) {
    hints.push(
      'Why not useful yet: every run passes in both arms. Use a harder task, a weaker model, or more samples so a pass-rate delta can appear.',
    );
  }
  if (workflowArm.workflowMetrics.failedRuns > 0) {
    hints.push(
      `Why not useful yet: ${workflowArm.workflowMetrics.failedRuns} workflow run event(s) failed. Read the AWF state and job logs before judging usefulness.`,
    );
  }
  if (!controlPresent) {
    hints.push('No control results were collected. Usefulness deltas need both arms.');
  }

  return {
    schema_version: 1,
    generated_at: new Date().toISOString(),
    tokenCounting: {
      primary: 'all sessions from trial opencode.db session_v2, input includes cache read',
      fallback: 'Harbor agent_result main session only when opencode.db is missing or unreadable',
      reportedTokens: 'Harbor agent_result values kept as reportedTokens for compatibility',
    },
    spec: {
      name: spec.name,
      path: rel(spec.specPath),
      pack: rel(packDir),
      packName,
      workflow,
      task: rel(resolveFromRepo(spec.task)),
      model,
      runs,
      skills: spec.skills,
      instructionOverridden: spec.instruction !== null,
      control: spec.control,
      controlEnabled: Boolean(controlArm),
    },
    image: { name: image, id: imageId, base: BASE_IMAGE },
    runDir,
    execution,
    warnings,
    arms: { workflow: workflowArm, control: controlArm },
    workflowSpecific,
    consistency,
    consumption,
    usefulness,
    hints,
  };
}

function distributionText(distribution) {
  const entries = Object.entries(distribution || {});
  if (entries.length === 0) return 'none';
  return entries.map(([key, value]) => `${key}=${value}`).join(', ');
}

function fmtNumber(value, digits = 2) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'n/a';
  return value.toFixed(digits);
}

function fmtPercent(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'n/a';
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(1)}%`;
}

function markdownReport(report) {
  const lines = [];
  lines.push(`# Workflow bench report: ${report.spec.name}`);
  lines.push('');
  lines.push(`- Workflow: \`${report.spec.workflow}\` from pack \`${report.spec.packName}\` (${report.spec.pack})`);
  lines.push(`- Task: \`${report.spec.task}\``);
  lines.push(`- Model: \`${report.spec.model}\``);
  lines.push(`- Runs per arm: ${report.spec.runs}`);
  lines.push(`- Image: \`${report.image.name}\``);
  lines.push(`- Run directory: \`${report.runDir}\``);
  lines.push(`- Spec: \`${report.spec.path}\``);
  lines.push(`- Control enabled: ${report.spec.controlEnabled ? 'yes' : 'no'}`);
  lines.push('- Token counting: all sessions from the trial `opencode.db` (input includes cache read). Harbor `agent_result` values are kept as `reportedTokens` in `report.json` only.');
  lines.push('');
  lines.push('## Execution');
  lines.push('');
  for (const arm of ['workflow', 'control']) {
    const entry = report.execution?.[arm];
    if (!entry) continue;
    lines.push(`- ${arm}: exit ${entry.exitCode === null || entry.exitCode === undefined ? 'n/a' : entry.exitCode}, log \`${entry.log ?? ''}\``);
  }
  lines.push('');
  lines.push('## Arms');
  lines.push('');
  lines.push(
    '| Arm | Runs | Sessions (total) | Worker sessions (total) | Pass | Pass rate | Rewards | Failures | Exceptions | All-session input mean (min/max, includes cache) | Main input mean | Worker input mean | Output tokens mean (min/max) | Cache read mean (min/max) | Wall mean/std (s) |',
  );
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: | --- | ---: | ---: | --- | --- | --- |');
  for (const arm of ['workflow', 'control']) {
    const data = report.arms[arm];
    if (!data) continue;
    lines.push(
      `| ${arm} | ${data.runs} | ${data.sessions} | ${data.workerSessions} | ${data.passCount} | ${data.passRate === null ? 'n/a' : `${(data.passRate * 100).toFixed(1)}%`} | ${distributionText(data.rewardCounts)} | ${data.failures.length} | ${data.exceptions} | ${fmtNumber(data.tokens.input.mean)} (${fmtNumber(data.tokens.input.min)}/${fmtNumber(data.tokens.input.max)}) | ${fmtNumber(data.mainInputTokens.mean)} | ${fmtNumber(data.workerInputTokens.mean)} | ${fmtNumber(data.tokens.output.mean)} (${fmtNumber(data.tokens.output.min)}/${fmtNumber(data.tokens.output.max)}) | ${fmtNumber(data.tokens.cacheRead.mean)} (${fmtNumber(data.tokens.cacheRead.min)}/${fmtNumber(data.tokens.cacheRead.max)}) | ${fmtNumber(data.wallSec.mean)} / ${fmtNumber(data.wallSec.stdDev)} |`,
    );
  }
  lines.push('');
  lines.push('All-session input tokens are summed from the trial `opencode.db` across parent and worker sessions and include cache reads. Harbor `agent_result` tokens count only the main session and stay in `report.json` as `reportedTokens`.');
  lines.push('');
  lines.push('## Workflow specific (workflow arm)');
  lines.push('');
  const specific = report.workflowSpecific;
  lines.push(`- Trials: ${specific.trials}`);
  lines.push(`- Sessions in workflow trials: ${report.arms.workflow.sessions} (worker sessions: ${report.arms.workflow.workerSessions})`);
  lines.push(`- opencode-awf/run started events: ${specific.startedRuns}`);
  lines.push(`- Workflow completed with exit 0 events: ${specific.completedExit0Runs}`);
  lines.push(`- Workflow failed events: ${specific.failedRuns}`);
  lines.push(`- Exit codes: ${distributionText(specific.exitCodes)}`);
  lines.push(`- Step events: ${specific.stepEvents} (mean ${fmtNumber(specific.stepEventsMean)})`);
  lines.push(`- State statuses: ${distributionText(specific.stateStatuses)}`);
  lines.push(`- Review verdicts: ${distributionText(specific.reviewVerdicts)}`);
  lines.push(`- Review rounds: ${distributionText(specific.reviewRounds)}`);
  lines.push(
    `- Trials with workflow invoked: ${specific.workflowInvokedRuns}. Not invoked: ${
      specific.workflowNotInvokedRuns.length ? specific.workflowNotInvokedRuns.join(', ') : 'none'
    }`,
  );
  lines.push('');
  lines.push('## Consistency');
  lines.push('');
  for (const arm of ['workflow', 'control']) {
    const data = report.arms[arm];
    if (!data) continue;
    const consistency = report.consistency.arms[arm];
    lines.push(`- ${arm} pass outcome distribution: ${distributionText(consistency.passOutcomeDistribution)}`);
    lines.push(`- ${arm} workflow outcome distribution: ${distributionText(consistency.workflowOutcomeDistribution)}`);
    lines.push(
      `- ${arm} token stdDev/spread: all-session input including cache ${fmtNumber(data.tokens.input.stdDev)}/${fmtNumber(data.tokens.input.spread)}, output ${fmtNumber(data.tokens.output.stdDev)}/${fmtNumber(data.tokens.output.spread)}, cache read ${fmtNumber(data.tokens.cacheRead.stdDev)}/${fmtNumber(data.tokens.cacheRead.spread)}`,
    );
    lines.push(`- ${arm} wall stdDev/spread (s): ${fmtNumber(data.wallSec.stdDev)}/${fmtNumber(data.wallSec.spread)}`);
    if (arm === 'workflow') {
      lines.push(
        `- Runs with workflowInvoked === false: ${
          consistency.workflowNotInvokedRuns.length ? consistency.workflowNotInvokedRuns.join(', ') : 'none'
        }`,
      );
    }
  }
  lines.push('');
  lines.push('## Consumption');
  lines.push('');
  lines.push('| Arm | Runs | Sessions | Worker sessions | All-session input total (includes cache) | Main input total | Worker input total | Output total | Cache read total | Wall total (s) | All-session input mean | Wall mean (s) |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const arm of ['workflow', 'control']) {
    const data = report.consumption[arm];
    if (!data) continue;
    lines.push(
      `| ${arm} | ${data.runs} | ${data.sessions} | ${data.workerSessions} | ${fmtNumber(data.inputTokens.total, 0)} | ${fmtNumber(data.mainInputTokens.total, 0)} | ${fmtNumber(data.workerInputTokens.total, 0)} | ${fmtNumber(data.outputTokens.total, 0)} | ${fmtNumber(data.cacheReadTokens.total, 0)} | ${fmtNumber(data.wallSec.total)} | ${fmtNumber(data.inputTokens.mean)} | ${fmtNumber(data.wallSec.mean)} |`,
    );
  }
  lines.push('');
  lines.push('- All-session input tokens come from the trial `opencode.db` and include parent plus AWF worker sessions and cache reads.');
  lines.push('- Harbor `agent_result` tokens count only the main session. They are stored as `reportedTokens` in `report.json` and are not used for usefulness comparisons.');
  lines.push('- Workflow concurrency: not measured.');
  lines.push('');
  lines.push('## Usefulness');
  lines.push('');
  const useful = report.usefulness;
  lines.push(`- Control present: ${useful.controlPresent ? 'yes' : 'no'}`);
  lines.push(`- Runs per arm: workflow=${useful.nPerArm.workflow}, control=${useful.nPerArm.control}`);
  lines.push(`- Pass-rate delta (workflow minus control): ${useful.passRateDelta === null ? 'n/a' : useful.passRateDelta.toFixed(2)}`);
  lines.push(`- All-session input token percent change (includes cache): ${fmtPercent(useful.inputTokenPercentChange)}`);
  lines.push(`- Input token comparison basis: ${useful.inputTokenPercentChangeBasis}`);
  lines.push(`- Wall percent change: ${fmtPercent(useful.wallPercentChange)}`);
  lines.push(`- Workflow invoked runs: ${useful.workflowInvokedRuns}/${useful.workflowRuns}`);
  lines.push(`- Proven: no. ${useful.caveat}`);
  lines.push('');
  if (report.hints.length) {
    lines.push('## Why not useful yet');
    lines.push('');
    for (const hint of report.hints) lines.push(`- ${hint}`);
    lines.push('');
  }
  if (report.warnings.length) {
    lines.push('## Warnings');
    lines.push('');
    for (const warning of report.warnings) lines.push(`- ${warning}`);
    lines.push('');
  }
  const failed = [];
  for (const arm of ['workflow', 'control']) {
    const data = report.arms[arm];
    if (!data) continue;
    for (const failure of data.failures) failed.push({ arm, ...failure });
  }
  if (failed.length) {
    lines.push('## Failures');
    lines.push('');
    for (const failure of failed) {
      lines.push(`- ${failure.arm} ${failure.trial} (${failure.task}): ${failure.reason}`);
    }
    lines.push('');
  }
  lines.push('## Trials');
  lines.push('');
  lines.push('| Arm | Trial | Task | Sessions | Worker sessions | Token source | All-session input (incl cache) | Main input | Worker input | Output tokens | Reward | Pass | Exception | Wall (s) | Invoked | State statuses | Verdict | Round |');
  lines.push('| --- | --- | --- | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | --- | --- | ---: | --- | --- | --- | --- |');
  for (const arm of ['workflow', 'control']) {
    const data = report.arms[arm];
    if (!data) continue;
    for (const trial of data.trials) {
      const stateStatuses = trial.states.map((state) => state.status).join(',') || 'none';
      const verdict = trial.reviews.map((review) => review.verdict ?? 'n/a').join(',') || 'none';
      const round = trial.reviews.map((review) => review.round ?? 'n/a').join(',') || 'none';
      lines.push(
        `| ${arm} | ${trial.trial} | ${trial.task} | ${trial.sessions} | ${trial.workerSessions} | ${trial.tokenSource} | ${trial.allTokens.input} | ${trial.mainInputTokens} | ${trial.workerInputTokens} | ${trial.allTokens.output} | ${trial.reward === null ? 'n/a' : trial.reward} | ${trial.pass ? 'yes' : 'no'} | ${trial.exception ? 'yes' : 'no'} | ${fmtNumber(trial.wallSec)} | ${trial.workflowInvoked ? 'yes' : 'no'} | ${stateStatuses} | ${verdict} | ${round} |`,
      );
    }
  }
  lines.push('');
  return `${lines.join('\n')}`;
}

function readJobFileMeta(jobPath) {
  if (!existsFile(jobPath)) return null;
  const text = fs.readFileSync(jobPath, 'utf8');
  const jobName = text.match(/^job_name:\s*(.*)$/m);
  const jobsDir = text.match(/^jobs_dir:\s*(.*)$/m);
  const model = text.match(/^\s+model_name:\s*(.*)$/m);
  const nSamples = text.match(/^n_samples:\s*(\d+)\s*$/m);
  const taskPath = text.match(/^\s*-\s+path:\s*(.*)$/m);
  return {
    jobName: jobName ? scalar(jobName[1]) : null,
    jobsDir: jobsDir ? scalar(jobsDir[1]) : null,
    model: model ? scalar(model[1]) : null,
    runs: nSamples ? Number(nSamples[1]) : null,
    taskPath: taskPath ? scalar(taskPath[1]) : null,
  };
}

function resolveJobDir(runDir, previousDir, meta, arm) {
  const candidates = [];
  const localJobsRoot = path.join(runDir, 'jobs');
  if (meta?.jobName) candidates.push(path.join(localJobsRoot, meta.jobName));
  if (existsDir(localJobsRoot)) {
    const entries = fs
      .readdirSync(localJobsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    for (const name of entries) {
      if (name.includes(`-${arm}-`) || name.endsWith(`-${arm}`)) candidates.push(path.join(localJobsRoot, name));
    }
  }
  if (previousDir) candidates.push(previousDir);
  if (meta?.jobName && meta.jobsDir) {
    const jobsDir = path.isAbsolute(meta.jobsDir) ? meta.jobsDir : path.resolve(REPO_ROOT, meta.jobsDir);
    candidates.push(path.join(jobsDir, meta.jobName));
  }
  return candidates.find((candidate) => existsDir(candidate)) ?? candidates[0] ?? null;
}

function buildReportOnly(runDir) {
  if (!existsDir(runDir)) fail(`run directory not found: ${runDir}`);
  const previous = readJsonFile(path.join(runDir, 'report.json'));
  const workflowMeta = readJobFileMeta(path.join(runDir, 'job-workflow.yaml'));
  const controlMeta = readJobFileMeta(path.join(runDir, 'job-control.yaml'));
  const previousSpec = previous?.spec ?? {};
  const previousWorkflowArm = previous?.arms?.workflow ?? null;
  const previousControlArm = previous?.arms?.control ?? null;
  const workflowJobDir = resolveJobDir(runDir, previousWorkflowArm?.jobDir, workflowMeta, 'workflow');
  if (!workflowJobDir) fail(`no workflow job directory found under ${runDir}`);
  const controlJobDir = resolveJobDir(runDir, previousControlArm?.jobDir, controlMeta, 'control');
  const workflowJobName = previousWorkflowArm?.jobName ?? workflowMeta?.jobName ?? path.basename(workflowJobDir);
  const controlJobName = controlJobDir
    ? previousControlArm?.jobName ?? controlMeta?.jobName ?? path.basename(controlJobDir)
    : null;
  const armConfigs = [{ arm: 'workflow', jobName: workflowJobName, jobDir: workflowJobDir }];
  if (controlJobDir) {
    armConfigs.push({ arm: 'control', jobName: controlJobName, jobDir: controlJobDir });
  }
  const previousSpecPath = previousSpec.path
    ? path.isAbsolute(previousSpec.path)
      ? previousSpec.path
      : path.resolve(REPO_ROOT, previousSpec.path)
    : '';
  const spec = {
    specPath: previousSpecPath,
    name: previousSpec.name ?? sanitizeName(path.basename(runDir)),
    pack: previousSpec.pack ?? '',
    workflow: previousSpec.workflow ?? 'unknown',
    task: previousSpec.task ?? workflowMeta?.taskPath ?? '',
    inputs: {},
    skills: previousSpec.skills ?? [],
    instruction: previousSpec.instructionOverridden ? '' : null,
    control: previousSpec.control ?? Boolean(controlJobDir),
    model: previousSpec.model ?? null,
  };
  const packDir = spec.pack ? resolveFromRepo(spec.pack) : '';
  const packName = previousSpec.packName ?? 'unknown';
  const model = previousSpec.model ?? workflowMeta?.model ?? DEFAULT_MODEL;
  const runs = previousSpec.runs ?? workflowMeta?.runs ?? 1;
  return buildReport({
    spec,
    opts: { prepareOnly: false },
    packDir,
    packName,
    workflow: spec.workflow,
    image: previous?.image?.name ?? 'unknown',
    imageId: previous?.image?.id ?? null,
    runDir,
    model,
    runs,
    armConfigs,
    execution: previous?.execution ?? {},
    warnings: previous?.warnings ?? [],
  });
}

function writeReport(runDir, report) {
  const reportPath = path.join(runDir, 'report.json');
  const markdownPath = path.join(runDir, 'report.md');
  fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  fs.writeFileSync(markdownPath, markdownReport(report));

  const workflowArm = report.arms.workflow;
  const controlArm = report.arms.control;
  console.log('');
  console.log(`report: ${rel(reportPath)}, ${rel(markdownPath)}`);
  console.log(
    `workflow: runs=${workflowArm.runs} pass=${workflowArm.passCount}/${workflowArm.runs} sessions=${workflowArm.sessions} workerSessions=${workflowArm.workerSessions} invoked=${workflowArm.workflowInvokedRuns} allSessionsInputMean(inclCache)=${fmtNumber(workflowArm.tokens.input.mean)} mainInputMean=${fmtNumber(workflowArm.mainInputTokens.mean)} workerInputMean=${fmtNumber(workflowArm.workerInputTokens.mean)} outputMean=${fmtNumber(workflowArm.tokens.output.mean)} wallMeanSec=${fmtNumber(workflowArm.wallSec.mean)}`,
  );
  if (controlArm) {
    console.log(
      `control: runs=${controlArm.runs} pass=${controlArm.passCount}/${controlArm.runs} sessions=${controlArm.sessions} workerSessions=${controlArm.workerSessions} allSessionsInputMean(inclCache)=${fmtNumber(controlArm.tokens.input.mean)} mainInputMean=${fmtNumber(controlArm.mainInputTokens.mean)} workerInputMean=${fmtNumber(controlArm.workerInputTokens.mean)} outputMean=${fmtNumber(controlArm.tokens.output.mean)} wallMeanSec=${fmtNumber(controlArm.wallSec.mean)}`,
    );
  }
  if (report.hints.length) {
    for (const hint of report.hints) console.log(hint);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(USAGE);
    return;
  }
  if (opts.reportOnly) {
    const reportRunDir = path.resolve(process.cwd(), opts.reportOnly);
    const report = buildReportOnly(reportRunDir);
    writeReport(reportRunDir, report);
    return;
  }

  const spec = loadSpec(opts);
  if (!opts.prepareOnly && !process.env.OPENCODE_API_KEY) {
    fail('OPENCODE_API_KEY is required for a real run. Use --prepare-only to validate without a model call.');
  }

  const packDir = resolveFromRepo(spec.pack);
  const taskDir = resolveFromRepo(spec.task);
  if (!existsDir(packDir)) fail(`pack directory not found: ${spec.pack} (${packDir})`);
  if (!existsDir(taskDir)) fail(`task directory not found: ${spec.task} (${taskDir})`);

  const runDir = resolveRunDir(opts, spec.name);
  fs.mkdirSync(runDir, { recursive: true });
  const rows = [];
  const warnings = [];

  // 1. Manifest and workflow file.
  const manifestPath = path.join(packDir, 'manifest.yaml');
  if (!existsFile(manifestPath)) fail(`missing pack manifest: ${manifestPath}`);
  const manifest = parseManifest(readText(manifestPath, 'manifest'));
  if (!manifest.name) fail(`manifest ${manifestPath} has no name field`);
  if (!SAFE_NAME.test(manifest.name)) {
    fail(`manifest pack name "${manifest.name}" must match ${SAFE_NAME}`);
  }
  const packName = manifest.name;
  if (!SAFE_NAME.test(spec.workflow)) {
    fail(`workflow name "${spec.workflow}" must match ${SAFE_NAME}`);
  }
  const manifestWorkflowNames = manifest.workflows.map((entry) => String(entry).replace(/\.ya?ml$/i, ''));
  if (!manifestWorkflowNames.includes(spec.workflow)) {
    fail(
      `pack "${packName}" manifest does not list workflow "${spec.workflow}". Listed: ${manifest.workflows.join(', ') || '(none)'}`,
    );
  }
  const workflowPath = resolveWorkflowFile(packDir, packName, spec.workflow, manifest);
  const workflowText = readText(workflowPath, 'workflow');
  rows.push(ok('manifest', `pack "${packName}", workflow "${spec.workflow}"`));
  rows.push(ok('workflow file', rel(workflowPath)));

  // 2. Host awf validate.
  const workflowsDir = path.join(packDir, 'workflows');
  const validateDir = runOrFail('awf validate --dir', 'awf', ['validate', '--no-color', '--dir', workflowsDir], {
    cwd: REPO_ROOT,
    timeout: 30000,
  });
  rows.push(ok('awf validate --dir', clip(commandOutput(validateDir), 120) || 'ok'));

  const directValidate = runCommand('awf', ['validate', '--no-color', workflowPath], { cwd: REPO_ROOT, timeout: 30000 });
  if (directValidate.status === 0) {
    rows.push(ok('awf validate workflow', `ok (${rel(workflowPath)})`));
  } else {
    // awf 0.13.1 reads the positional argument as a workflow name, so a file
    // path is rejected before the YAML is read. Validate a single-file dir.
    const validateTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'awf-validate-'));
    try {
      fs.copyFileSync(workflowPath, path.join(validateTmp, path.basename(workflowPath)));
      runOrFail('awf validate workflow file', 'awf', ['validate', '--no-color', '--dir', validateTmp], {
        cwd: REPO_ROOT,
        timeout: 30000,
      });
    } finally {
      fs.rmSync(validateTmp, { recursive: true, force: true });
    }
    rows.push(ok('awf validate workflow', `ok via --dir single-file context (awf 0.13.1 rejects a file path as a name)`));
  }

  // 3. Workflow inputs and dry run.
  const workflowInputs = parseWorkflowInputs(workflowText);
  const declaredInputs = new Set(workflowInputs.map((item) => item.name));
  const inputs = { ...spec.inputs };
  if (opts.model && (Object.prototype.hasOwnProperty.call(inputs, 'model') || declaredInputs.has('model'))) {
    inputs.model = opts.model;
  }
  for (const key of Object.keys(inputs)) {
    if (!declaredInputs.has(key)) {
      warnings.push(`spec.inputs sets "${key}" but workflow "${spec.workflow}" does not declare that input.`);
    }
  }
  const missingRequired = workflowInputs
    .filter((item) => item.required)
    .map((item) => item.name)
    .filter((name) => !Object.prototype.hasOwnProperty.call(inputs, name) || inputs[name] === '');
  if (missingRequired.length) {
    fail(
      `spec.inputs is missing required workflow input(s): ${missingRequired.join(', ')}. Add them to the spec inputs object.`,
    );
  }
  rows.push(
    ok(
      'inputs',
      `required: ${workflowInputs.filter((item) => item.required).map((item) => item.name).join(', ') || '(none)'}; supplied: ${
        Object.keys(inputs).join(', ') || '(none)'
      }`,
    ),
  );
  const dryArgs = ['run', workflowPath, '--dry-run'];
  for (const [key, value] of Object.entries(inputs)) {
    dryArgs.push('--input', `${key}=${value}`);
  }
  const dryRun = runCommand('awf', dryArgs, { cwd: REPO_ROOT, timeout: 30000 });
  if (dryRun.error) {
    if (dryRun.error.code === 'ETIMEDOUT') fail('awf run --dry-run timed out after 30s');
    fail(`awf run --dry-run could not run: ${dryRun.error.message}`);
  }
  if (dryRun.status !== 0) {
    fail(`awf run --dry-run failed (exit ${dryRun.status}):\n${clip(commandOutput(dryRun))}`);
  }
  if (!/Dry Run:/i.test(`${dryRun.stdout}\n${dryRun.stderr}`) && !/Dry Run OK/i.test(`${dryRun.stdout}\n${dryRun.stderr}`)) {
    fail(`awf run --dry-run did not print a dry-run plan:\n${clip(commandOutput(dryRun))}`);
  }
  rows.push(ok('awf run --dry-run', `ok (${Object.keys(inputs).length} input(s))`));

  // 4. Prompt and input reference coherence.
  const promptRefs = collectPromptRefs(workflowText);
  const promptFiles = [];
  for (const rawRef of promptRefs) {
    const resolved = resolvePromptPath(rawRef, packDir);
    if (!existsFile(resolved)) {
      fail(`prompt_file not found: ${rawRef} (resolved ${resolved})`);
    }
    promptFiles.push(resolved);
  }
  if (promptFiles.length === 0) warnings.push('workflow has no prompt_file lines; prompt coherence only checked the workflow YAML.');
  const referencedInputs = new Set([...scanInputRefs(workflowText)]);
  for (const file of promptFiles) {
    for (const ref of scanInputRefs(readText(file, 'prompt'))) referencedInputs.add(ref);
  }
  for (const ref of [...referencedInputs].sort()) {
    if (!declaredInputs.has(ref) && !Object.prototype.hasOwnProperty.call(inputs, ref)) {
      warnings.push(
        `workflow or prompts reference {{.inputs.${ref}}} but the workflow does not declare it and spec.inputs does not set it (may be a hidden sub-workflow caller input).`,
      );
    }
  }
  rows.push(
    ok(
      'prompts',
      promptFiles.length
        ? `${promptFiles.map((file) => rel(file)).join(', ')}; input refs: ${[...referencedInputs].sort().join(', ') || '(none)'}`
        : 'no prompt_file lines',
    ),
  );

  // 6. Derived image.
  const imageInfo = buildImage({ packDir, packName, workflow: spec.workflow, keep: opts.keep });
  const image = imageInfo.image;
  rows.push(
    ok(
      'image',
      `${image}${imageInfo.reused ? ' (reused)' : ' (built)'}${imageInfo.keptContext ? `; build context ${imageInfo.keptContext}` : ''}`,
    ),
  );

  // Task copies and jobs.
  const taskName = path.basename(path.resolve(taskDir));
  const model = opts.model || spec.model || DEFAULT_MODEL;
  const runs = opts.runs ?? 1;
  const { arms: armConfigs, controlEnabled } = buildJobArms({
    spec,
    opts: { ...opts, runs },
    runDir,
    model,
    image,
    taskDir,
    taskName,
    warnings,
  });
  for (const arm of armConfigs) {
    rows.push(
      ok(
        `task ${arm.arm}`,
        `${rel(arm.taskPath)} on ${arm.image}${arm.arm === 'workflow' && spec.instruction !== null ? ' (instruction overridden)' : ''}`,
      ),
    );
  }

  const harborEnv = { ...process.env };
  if (opts.prepareOnly && !harborEnv.OPENCODE_API_KEY) harborEnv.OPENCODE_API_KEY = 'placeholder';
  const secret = harborEnv.OPENCODE_API_KEY;
  for (const arm of armConfigs) {
    const detail = validateJob({
      jobPath: arm.jobPath,
      expectedJobName: arm.jobName,
      runs,
      model,
      taskPath: arm.taskPath,
      harborEnv,
      secret,
      label: `harbor ${arm.arm}`,
    });
    arm.validation = detail;
    rows.push(ok(`job ${arm.arm}`, `${rel(arm.jobPath)}: ${detail}`));
  }
  if (!controlEnabled) warnings.push('control arm disabled by spec or --no-control; usefulness deltas will be absent.');

  if (opts.prepareOnly) {
    fs.writeFileSync(
      path.join(runDir, 'preflight.json'),
      `${JSON.stringify(
        {
          schema_version: 1,
          generated_at: new Date().toISOString(),
          spec: { ...spec, path: rel(spec.specPath) },
          packName,
          workflow: spec.workflow,
          model,
          runs,
          image: imageInfo,
          runDir,
          controlEnabled,
          arms: armConfigs.map((arm) => ({
            arm: arm.arm,
            jobName: arm.jobName,
            jobPath: rel(arm.jobPath),
            taskPath: rel(arm.taskPath),
            image: arm.image,
            validation: arm.validation,
          })),
          preflight: rows,
          warnings,
        },
        null,
        2,
      )}\n`,
    );
    printPreflight(rows, warnings, [
      '',
      `prepare-only: preflight passed, no model call, no Harbor job created`,
      `run dir: ${runDir}`,
    ]);
    return;
  }

  printPreflight(rows, warnings);

  // Real run: Harbor calls the model. Sequential, one arm at a time.
  const execution = {};
  for (const arm of armConfigs) {
    const logPath = path.join(runDir, 'logs', `${arm.arm}.log`);
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    console.log(`running ${arm.arm} arm: ${arm.jobName}`);
    const result = spawnSync('bash', [RUN_HARBOR, 'run', '-c', arm.jobPath], {
      cwd: REPO_ROOT,
      env: process.env,
      encoding: 'utf8',
      maxBuffer: 200 * 1024 * 1024,
    });
    const output = redact(commandOutput(result), process.env.OPENCODE_API_KEY);
    fs.writeFileSync(logPath, `${output}\n`);
    const entry = {
      jobName: arm.jobName,
      jobPath: rel(arm.jobPath),
      exitCode: result.status,
      error: result.error ? result.error.message : null,
      log: rel(logPath),
    };
    execution[arm.arm] = entry;
    if (result.error) {
      console.error(`harbor ${arm.arm} could not run: ${result.error.message}`);
    } else if (result.status !== 0) {
      console.error(`harbor ${arm.arm} exited ${result.status}; collecting existing results`);
    }
  }

  const report = buildReport({
    spec,
    opts,
    packDir,
    packName,
    workflow: spec.workflow,
    image,
    imageId: imageInfo.imageId,
    runDir,
    model,
    runs,
    armConfigs,
    execution,
    warnings,
  });
  writeReport(runDir, report);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  try {
    await main();
  } catch (error) {
    if (error instanceof BenchError) {
      console.error(`bench: ${error.message}`);
    } else {
      console.error(error instanceof Error ? error.stack ?? error.message : error);
    }
    process.exitCode = 1;
  }
}

export { buildReport, buildReportOnly, markdownReport, collectArm };
