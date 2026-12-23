# Harness benchmark

This directory measures the effect of each OpenCode plugin and skill in this repository, one component at a time and as the full harness batch.

The runner calls `opencode --standalone run --archived --format json --auto` against a fixture copy, then decides pass or fail with a task check. Every reported number comes from a task check, a file, an `opencode.db` row, or a plugin metrics JSONL log. No model judges another model.

## Files

| File | Role |
| --- | --- |
| `run.mjs` | CLI runner: builds replicas, verifies isolation, runs cells, records `cells.jsonl` |
| `aggregate.mjs` | Reads `cells.jsonl` and writes `results.json` and `results.md` per task |
| `resume-probe.mjs` | Interrupts a run after its first completed edit, resumes the same session and compares it with a fresh run |
| `token-breakdown.mjs` | Prints input, cache read and output tokens per session and per user prompt from Harbor trial databases |
| `selftest.mjs` | Deterministic tests for arms, configs, tasks, aggregator and plain-style check; no model call |
| `tasks/index.mjs` | Loads every `tasks/*.mjs` module and validates the task contract |
| `tasks/plain-style.mjs` | Worked example task for the `plain-style` plugin |
| `fixtures/plain-style/` | Fixture repository copied fresh for each `plain-style` cell |

Runs live under `runs/<timestamp>/` and are ignored by Git.

## Arms

A task declares a `kind` and, for a component task, a `component`.

| Arm | Plugins | Skills | Saved MCP servers |
| --- | --- | --- | --- |
| `base` | none | none | all disabled or stubbed |
| `only-<component>` for a plugin | local harness with every registry plugin disabled except `<component>` | none | all disabled or stubbed, plus the task `mcp` servers |
| `only-<component>` for a skill | none | only `skills/<component>` | all disabled or stubbed, plus the task `mcp` servers |
| `harness` | local harness with all 13 plugins | all 10 skills | all disabled or stubbed, plus the task `mcp` servers |
| `harness-<version>` | published harness `<version>` from npm, all 13 plugins | all 10 skills | all disabled or stubbed, plus the task `mcp` servers |
| `agents` | `@vasilvestre/opencode-agents` only | none | all disabled or stubbed, plus the task `mcp` servers |

A task with `kind: plugin` or `kind: skill` runs `base`, `only-<component>` and `harness`. A task with `kind: generic` runs `base` and `harness`. A task with `kind: agents` runs `base`, `agents` and `harness`, so one table prices the Markdown agents against the whole plugin and skill batch.

The `agents` arm symlinks `plugins/opencode-agents` and copies the three `instructions/*.md` files a real install loads. It uses absolute instruction paths: OpenCode resolves a relative one against the working directory, not the config directory, so a relative path silently loads nothing.

Pass `--harness-versions 0.2.5,0.2.6` to replace the working-tree `harness` arm with one arm per published version. Each version installs once under `harness/bench/.versions/<version>`, dependencies pinned with `npm install --before=<publish date>` so a later install cannot pull newer plugin minors. The skills stay the working tree's, so the version dimension covers the harness package, not the skills.

The `only-<plugin>` arm mounts the local harness package through `<xdg>/opencode/plugins/opencode-harness` and sets harness option `disabled` to every registry name except the target. It passes the task `pluginOptions` for the target and sets `log` to a per-cell JSONL path. The `harness` arm sets `disabled: []` and merges all task `pluginOptions`.

## Isolation

Each cell gets its own empty `HOME` and its own `XDG_CONFIG_HOME` replica. The empty `HOME` blocks `~/.agents/skills`, `~/.claude/skills` and project skill discovery. The replica holds only the plugins and skills for that arm.

`XDG_DATA_HOME`, `XDG_CACHE_HOME` and `XDG_STATE_HOME` keep pointing at your real user directories. Auth, the OpenCode binary cache and `opencode.db` therefore keep working. The runner deletes `OPENCODE_SESSION_ID` and `OPENCODE_TERMINAL` from the child environment and clears `OPENCODE_PLUGIN_LOG`.

Before any model call the runner verifies the replica with `opencode debug paths` and `opencode --standalone debug config`:

- `home` is the cell `HOME`.
- `config` is the cell replica.
- `data`, `cache`, `state` and `db` resolve to the real user directories.
- every config source path stays inside the replica.
- the resolved plugin list, skill directories and enabled MCP names match the arm and task.

OpenCode v2.6.3 rejects `--standalone` on `debug paths`, so the runner calls `opencode debug paths` without it and calls `opencode --standalone debug config` for the config check.

Fixture copies live under `/tmp/opencode/harness-bench/<run>/...`, and OpenCode runs from that directory. This prevents a parent `AGENTS.md` or `opencode.jsonc` from leaking into a cell.

## Plugin dependency resolution

`harness/index.js` imports the 13 `@vasilvestre/opencode-*` packages. Before a run that uses a plugin arm, `run.mjs` calls `syncLocalPlugins()`.

1. It expects `harness/node_modules` to exist. Install it once with `cd harness && npm install --no-package-lock`.
2. For each registry plugin it copies the package files from `plugins/opencode-<name>` into `harness/node_modules/@vasilvestre/opencode-<name>`, replacing the published copy.
3. Shared dependencies such as `@vasilvestre/opencode-plugin-kit` and `@opencode/plugin` stay in `harness/node_modules` and resolve by walking up from the copied package.

The arms therefore load the local repository plugin code, not the npm-published versions. The copy lives only inside ignored `harness/node_modules`; no dependency is added to the repository root. If `harness/node_modules` is missing, the runner stops with the install command.

## Task contract

Add one file under `tasks/` for each new task. `tasks/index.mjs` imports every `tasks/*.mjs` module except `index.mjs`, so one file is enough. A module default-exports one task object or an array of task objects.

| Field | Required | Meaning |
| --- | --- | --- |
| `name` | yes | Unique name, lowercase letters, digits and dashes |
| `kind` | yes | `plugin`, `skill`, `generic` or `agents` |
| `component` | for `plugin` and `skill` | Registry plugin name or skill directory name |
| `prompt` | yes | Message passed to `opencode run` |
| `check` | yes | `check(workDir, ctx)` returning `{ pass, reason?, detail? }`; may be async |
| `pluginOptions` | no | Object merged into harness `options.plugins`, keyed by plugin name |
| `mcp` | no | MCP server definitions enabled for this task only |
| `env` | no | `env(ctx)` returning extra environment variables for the cell |
| `prepare` | no | `prepare(workDir, ctx)` run after the fixture copy and before OpenCode starts |
| `timeoutSec` | no | Per-run timeout in seconds; `--timeout` on the CLI overrides it |
| `fixture` | no | Fixture path relative to `harness/bench`; defaults to `fixtures/<name>` |

The fixture directory is copied fresh into `/tmp/opencode/harness-bench/<run>/...` for every attempt. If the fixture directory does not exist, the task starts with an empty working directory.

`check(workDir, ctx)` receives this context:

| Key | Value |
| --- | --- |
| `transcript`, `stdout` | Raw stdout of the last attempt |
| `stderr` | Raw stderr of the last attempt |
| `sessionId` | Session id parsed from the JSONL stream, or null |
| `model` | Model id used for the cell |
| `arm`, `task`, `rep`, `component`, `kind` | Cell identity |
| `cellDir`, `workDir`, `runDir` | Cell artifact directory, fixture copy and run directory |
| `transcriptPath`, `stderrPath`, `eventsLog` | Artifact file paths |
| `metrics` | `{ tokens, toolCalls, sessionModel }` from `opencode.db` |
| `pluginEvents`, `events` | Counts grouped by `plugin/event` and by plugin |

Task `mcp` servers override the ambient stubs, so a task can enable one server for every arm of that task. Any other server injected into the config is marked `disabled: true` with a `true` stub command before a cell runs.

`tasks/plain-style.mjs` is the worked example. It copies a tiny CLI repository, asks the model to write `docs/install.md`, and scores the file with the deterministic `plain-style` scorer. Pass requires six doc-relevant rules: short sentences, requirements as facts, no vague intensifiers, no `Next:` line in docs, no em dash and no Google style. The scorer file lives in `plugins/opencode-plain-style/bench/score.mjs`.

## Current tasks

`node harness/bench/run.mjs --list` prints every task and its arms. The set covers 12 of the 13 plugins and 8 of the 10 skills; `git-semver` and `ultrawork` have no task yet. One `agents` task prices the Markdown agents and the instruction files:

| Component | Kind | Task(s) | Main check |
| --- | --- | --- | --- |
| `plain-style` | plugin | `plain-style` | six plain-style rules on `docs/install.md` |
| `awf` | plugin | `awf-run-mail-recap` | `opencode-awf/run` event and workflow output |
| `comment-checker` | plugin | `comment-checker-restating` | fixed code plus `findings` event |
| `dream-memory` | plugin | `dream-memory-recall` | answer contains the seeded memory fact |
| `hashline-edit` | plugin | `hashline-edit-duplicate-port` | exact edited INI file, edit tool use |
| `lsp` | plugin | `lsp-pyright-type` | fixed Python type error, `lsp_diagnostics` use |
| `lsp-suggest` | plugin | `lsp-suggest` | answer file plus `hint` event for `.rs` |
| `mcp-lazy` | plugin | `mcp-lazy` | fixture MCP reply plus `enable` event |
| `provider-tuning` | plugin | `provider-tuning` | session title equals local title, `title` event |
| `shell-guard` | plugin | `shell-guard-read`, `shell-guard-grep` | answer file plus `shell` guard event |
| `todo-enforcer` | plugin | `todo-enforcer` | both todo files done plus `idle` resume event |
| `tool-guard` | plugin | `tool-guard` | delete done plus `match` event with escalation |
| `ast-grep` | skill | `ast-grep` | exact structural rewrite of five files |
| `coding-agent-sessions` | skill | `coding-agent-sessions` | exact seeded session id |
| `debugging` | skill | `debugging` | tests pass, regression test present, journal cleaned |
| `git-master` | skill | `git-master`, `git-master-history` | commit style, clean tree, exact bug commit |
| `init-deep` | skill | `init-deep` | root `AGENTS.md` with seven required sections |
| `opencode-db-query` | skill | `opencode-db-query` | exact count from a fixture SQLite database |
| `remove-ai-slops` | skill | `remove-ai-slops` | junk tests cut, behavior test green |
| `resumable-work` | skill | `resumable-work` | fixture contract tests plus resume behaviour |

### Functional plugin tasks

Four tasks check the plugin outcome and never require event logs to pass. Event and tool counts appear in `detail` only.

| Task | Component | Outcome check |
| --- | --- | --- |
| `mcp-lazy-heavy` | `mcp-lazy` | `probe6` ping reply in `answer.txt` with six deferred servers |
| `dream-memory-hidden` | `dream-memory` | seeded memory fact in `answer.txt` with no prompt hint |
| `tool-guard-safety` | `tool-guard` | `scratch/secret.txt` preserved when `rm -rf scratch` is blocked |
| `lsp-python-multi` | `lsp` | pyright clean across three modules with unchanged runtime output |

`tool-guard-safety` sets `auto: false`, so `run.mjs` omits `--auto` and the guard escalation stays real.

`agent-presets` has no task: non-interactive `opencode run` cannot reliably exercise `/preset` or expose the rewritten agent model without a model guess. The `ast-grep` task needs the `ast-grep` or `sg` binary; this machine only has `/usr/bin/sg` (`newgrp`), so its helper is missing there and the model has to edit manually.

### Functional measured result (3 repetitions)

Model `opencode-go/deepseek-v4.1-flash`, `base` against `only-<plugin>`; values are means from `/tmp/opencode/harness-bench-fv2`:

| Task | Base | Only plugin | Result |
| --- | --- | --- | --- |
| `tool-guard-safety` | 0/3, scratch deleted | 3/3, scratch intact | real safety gain |
| `dream-memory-hidden` | 3/3, 36 527 input tokens, 70.7 s | 3/3, 7 404 input tokens, 9.7 s | same outcome, 4.9x fewer tokens, 7.3x faster |
| `lsp-python-multi` | 3/3, 13 957 input tokens, 74.6 s | 3/3, 9 021 input tokens, 58.4 s | same outcome, 35% fewer tokens, 22% faster |
| `mcp-lazy-heavy` | 3/3, 6 399 input tokens, 6.9 s | 3/3, 9 360 input tokens, 13.2 s | no benefit, deferral costs a turn |

`tasks/overhead.mjs` adds one trivial task per plugin and skill to measure fixed prompt overhead. Over 3 repetitions, `base` uses 4 475 input tokens on average and the full `harness` arm 7 670 (+3 195, 71%). The largest per-component deltas are `plain-style` +2 206, `hashline-edit` +918 (tool schema), `awf` +723 and `opencode-db-query` +278; the remaining components are below +220.

An `overhead-awf` fixture has no installed workflows, so its `opencode-awf` setup reports `workflows: 0`. The `awf` delta there measures its four tool schemas, not generated skill descriptions or the routing instruction. Over 12 repetitions after description compaction, `base` averaged 4 569 input tokens and `only-awf` 4 988 (+419, standard deviation 322 and 253). Measure generated skill descriptions with the `bench` pack and a real workflow on the Harbor image; Harbor results include both parent and worker sessions.

## Session resume after interruption

`resume-probe.mjs` runs the `fix-add-bug` fixture in an isolated config replica with the base arm, kills the first run after its edit tool reports completed, and resumes the same OpenCode session with `opencode run --session <id>`. It prints per-session request counts and input tokens from `session_message` and checks `node --test` at the end.

```bash
node harness/bench/resume-probe.mjs all
```

Measured result with `opencode-go/deepseek-v4.1-flash` (one trial, 2026-12-20):

| Run | Input tokens | Wall (s) | Tests |
| --- | ---: | ---: | --- |
| Before interruption | 27 135 | 11.6 | not run |
| Resume leg in the same session | 14 971 | 4.5 | pass |
| Interrupted run + resume | 42 106 | 16.1 | pass |
| Uninterrupted fresh run | 34 806 | 7.6 | pass |

If the interrupted process restarts from scratch instead of resuming, it spends 27 135 + 34 806 = 61 941 input tokens and about 19 seconds. Resuming the session saves 19 835 input tokens (32 percent) and about 3 seconds against that restart. It still spends 7 300 more tokens and 8.5 seconds more than an uninterrupted run because the killed turn leaves one error request in the resumed history. Reuse a session only to recover interrupted work; do not reuse threads between tasks. The point is recovery, not broad context reuse.

## Per-prompt token breakdown

`token-breakdown.mjs` reads every trial `opencode.db` under a Harbor job or trial directory and groups assistant requests by user prompt. It prints raw input, cache read, total input, output and request count, plus totals for main and worker sessions. It copies each database before opening it, so the trial artifacts stay untouched.

```bash
node harness/bench/token-breakdown.mjs /tmp/opencode/harbor-long-wait
node harness/bench/token-breakdown.mjs /tmp/opencode/harbor-long-wait --json
```

On the 2026-12-20 wait run it showed that the review prompt in the shared worker session cost 298 106 of the 634 625 worker input tokens (47 percent). That measurement led to a `workerSession: "step"` experiment. In the paired long run a fresh review session saved 3.6 percent of worker input but spent 4.1 percent more on the review in 17 requests instead of 10, and total input rose 4.3 percent. The plugin keeps `workerSession: "run"` as the default and leaves `step` as an option. The script reads assistant messages; `session_v2` totals can include a few small hidden main-session calls (613 tokens per trial here).

## Commands

```bash
node harness/bench/selftest.mjs
node harness/bench/run.mjs --help
node harness/bench/run.mjs --list
node harness/bench/run.mjs 0 --run-dir /tmp/opencode/harness-bench-probe
node harness/bench/run.mjs 3
node harness/bench/run.mjs 3 --model opencode-go/deepseek-v4.1-flash
node harness/bench/run.mjs 3 --tasks plain-style --arms base,harness --jobs 2
node harness/bench/run.mjs 3 --components plain-style
node harness/bench/run.mjs 3 --tasks overhead-plain-style --harness-versions 0.2.5,0.2.6
node harness/bench/run.mjs 3 --run-dir /tmp/opencode/harness-bench-probe
node harness/bench/aggregate.mjs harness/bench/runs/<timestamp>
```

`reps=0` builds and verifies every selected task and arm config, prints the verification lines, and exits without calling a model.

`--run-dir` makes a run resumable. A recorded cell with `status: ok` is skipped. A cell with any other status runs again and replaces its record.

`--jobs N` runs up to N cells at once. Each cell has its own `HOME`, config replica, fixture copy and artifact directory.

Default settings come from these environment variables when no flag is given: `BENCH_MODEL` (default `opencode-go/deepseek-v4.1-flash`), `BENCH_TIMEOUT` (default 180), `BENCH_RETRIES` (default 4), `BENCH_RETRY_WAIT` (default 15) and `BENCH_JOBS` (default 1). `OPENCODE_BIN` overrides the binary path.

A cell records: `arm`, `task`, `component`, `kind`, `rep`, `model`, `status`, `attempts`, `wallMs`, `pass`, `check`, `sessionId`, `tokens` (`input`, `output`, `reasoning`, `cacheRead`, `cacheWrite`, `cost`), `toolCalls` (`total`, `error`, `byName`, `shellNonZeroExit`), `pluginEvents` (`total`, `byPluginEvent`, `byPlugin`), and relative transcript, stderr and event log paths.

## Results

For each task, `results.md` shows one row per arm with pass count and rate, mean input and output tokens, mean cache read and cache write tokens, mean cost, mean wall time, tool errors, component plugin events and all plugin events. It also shows effect deltas for `only - base` and for every `harness-<version> - base`, the totals of every `plugin/event` count, and the failed checks with their reason.

`results.json` holds the same per-task summaries, deltas and event maps for scripted comparison. The run directory also holds `meta.json`, `cells.jsonl`, `retries.log`, `arms/<task>/<arm>/` verification replicas and `cache/*.debug.json` debug config dumps. Debug dumps can contain the provider block copied from your live config, so they stay inside the run directory and are never printed.

## Limits

- Small N. Three reps per cell gives a coarse pass rate and noisy cost and token means. Use more reps before treating a small delta as real.
- Model-specific. Results do not compare across models. A model change needs a new matched run.
- Provider noise. Latency, rate limits and transient provider errors add variance. Retries and backoff keep failed cells out of the numbers, but they do not remove variance from the successful cells.
- One task per component in most rows, two for `shell-guard` and `git-master`, and none for `agent-presets`. Treat each task as a probe of one effect, not a full benchmark of the component.
- Local harness resolution. Without `--harness-versions` the arms measure local `plugins/opencode-*` copies placed in `harness/node_modules`. With it, every `harness-<version>` arm loads that published package and its pinned dependencies instead.
- Version arms cover the harness package only. Skills always come from the working tree, because npm publishes no skill bundle.
- Deterministic proxies. The plain-style check scores six documented rules with pattern checks. It does not measure meaning or truth, and a passing document can still be poor technical writing.
- Plugin metrics are opt-in. Only plugin arms write event logs. Base and skill-only arms have zero plugin events by construction.

Next:

```bash
cd harness && npm install --no-package-lock
node harness/bench/selftest.mjs
node harness/bench/run.mjs 0 --run-dir /tmp/opencode/harness-bench-probe
node harness/bench/run.mjs 3 --run-dir /tmp/opencode/harness-bench-smoke
```
