# harness/bench

## OVERVIEW

A local A/B benchmark that measures each OpenCode plugin and skill in this repository, one component at a time and as the full harness batch.

## WHERE TO LOOK

| Task | Location | Notes |
| --- | --- | --- |
| Run cells | `run.mjs` | CLI runner: builds replicas, verifies isolation, runs cells, writes `cells.jsonl` |
| Build reports | `aggregate.mjs` | Reads `cells.jsonl`, writes `results.json` and `results.md` |
| Test the benchmark | `selftest.mjs` | Deterministic checks, no model call |
| Probe session resume | `resume-probe.mjs` | Interrupts a run after the first edit, resumes, compares |
| Token cost per prompt | `token-breakdown.mjs` | Reads Harbor trial databases |
| Add a task | `tasks/*.mjs` | One module per task |
| Load and validate tasks | `tasks/index.mjs` | Imports every `tasks/*.mjs` except `index.mjs` |
| Fixture repos | `fixtures/<name>/` | One repo per task |
| AWF workflow bench | `workflows/` | See `workflows/README.md` |
| Docker Harbor suites | `harbor/` | See `harbor/AGENTS.md` and `harbor/README.md` |
| Long reference | `README.md` | Details, measured results, limits |

## CONVENTIONS

- The runner calls `opencode --standalone run --archived --format json --auto` against a fixture copy.
- A deterministic task check decides pass or fail. No model judges another model.
- The `base` arm loads no plugins and no skills.
- The `only-<component>` arm loads the target plugin with every other registry plugin disabled, or only `skills/<component>` for a skill.
- The `harness` arm loads all 13 plugins and all 10 skills.
- `--harness-versions 0.2.5,0.2.6` replaces that arm with one `harness-<version>` arm per published package, installed under ignored `.versions/` with dependencies pinned by `npm install --before=<publish date>`.
- Skills stay local for every arm: no npm package carries this repository's skills.
- A `kind: agents` task runs `base`, `agents` and `harness`. The `agents` arm loads `plugins/opencode-agents` plus the three `instructions/*.md` files, copied into the replica and referenced by absolute path.
- A `plugin` or `skill` task runs `base`, `only-<component>` and `harness`. A `generic` task runs `base` and `harness`.
- Each cell gets its own empty `HOME` and its own `XDG_CONFIG_HOME` replica.
- `XDG_DATA_HOME`, `XDG_CACHE_HOME` and `XDG_STATE_HOME` stay real, so auth and `opencode.db` keep working.
- Fixtures copy to `/tmp/opencode/harness-bench/<run>/...`. Runs go to `runs/`, which Git ignores.
- Before a run, `syncLocalPlugins()` copies local `plugins/opencode-<name>` into `harness/node_modules/@vasilvestre/opencode-<name>`.
- That copy needs `harness/node_modules`: run `cd harness && npm install --no-package-lock` once.
- A task module default-exports one task object or an array of task objects.
- Required task fields: `name` (unique, lowercase letters, digits and dashes), `kind` (`plugin`, `skill` or `generic`), `component` for plugin and skill tasks, `prompt`, and `check(workDir, ctx)`.
- `check` returns `{ pass, reason?, detail? }`.
- Optional task fields: `pluginOptions`, `mcp`, `env`, `prepare`, `timeoutSec`, `fixture`.
- `node harness/bench/selftest.mjs` runs the deterministic checks.
- `node harness/bench/run.mjs --list` prints every task and its arms.
- `node harness/bench/run.mjs 0 --run-dir /tmp/opencode/harness-bench-probe` verifies replicas with no model call.
- `node harness/bench/run.mjs 3` runs three reps per cell and calls the model.
- `node harness/bench/aggregate.mjs <runDir>` builds the reports.
- `node harness/bench/resume-probe.mjs all` probes session resume.
- `--run-dir` makes a run resumable: it skips a cell with `status: ok`.
- Defaults come from `BENCH_MODEL`, `BENCH_TIMEOUT`, `BENCH_RETRIES`, `BENCH_RETRY_WAIT`, `BENCH_JOBS` and `OPENCODE_BIN`.
- CI runs `harbor/sync-control.mjs --check`, `harbor/public/make-jobs.mjs --check` and `harbor/public/selftest.mjs`. It runs no live model run.
- A run directory holds `cells.jsonl` and debug config dumps that can include your provider block. Never print them.

## ANTI-PATTERNS

- **A check that reads model prose.** Score files, exit codes, database rows or event counts instead.
- **A live model run in CI.** CI runs only the deterministic checks and the Harbor `--check` scripts.
- **Adding a model call to `selftest.mjs`.** It must stay deterministic.
- **Sharing one `HOME` between cells.** Containment comes from the per-cell replica.
- **Editing a cell record by hand.** Rerun the cell with `--run-dir`.
- **Treating one task as the full benchmark.** Each task probes one effect.
