# Harbor setup for the local OpenCode harness

This directory builds a Docker image that carries the full local OpenCode harness. It also holds a smoke task and a Harbor job config. You build and verify the image deterministically first. Then you add the API key and run the smoke trial yourself.

## Files

| File | Role |
| --- | --- |
| `Dockerfile` | Builds `opencode-harness:local` |
| `Dockerfile.bench` | Builds `opencode-harness-bench:local` from the base image and adds the `bench` workflow pack |
| `build.sh` | Stages `.build-context/`, builds the base image, then calls `build-bench.sh` |
| `build-bench.sh` | Builds the derived bench image from `bench-pack/`, on the base named by `IMAGE` (default `opencode-harness:local`); `BENCH_IMAGE` names the result |
| `public/` | Fixed subsets of Terminal-Bench 2.1 on three arms (plain OpenCode, harness, harness with AWF), with calibration and a paired report; see [public/README.md](public/README.md) |
| `snapshot-skills.sh` | Copies a bench image's skills to `.skills/<version>/` for the public suites; `build-bench.sh` runs it |
| `pr-bench/` | One plain request with and without AWF, on a local GitHub. See its README |
| `sync-control.mjs` | Rewrites each `*-noawf` suite from its AWF suite; `--check` fails on any drift (CI and `verify-suite.sh` run it) |
| `verify-image.sh` | Runs deterministic checks in the base image. No model call |
| `verify-suite.sh` | Checks the bench pack in the derived image and the three suite fixtures. No model call |
| `run-harbor.sh` | Runs Harbor with `docker-shim/` when the host's `docker start` call hangs |
| `docker-shim/docker` | Passes normal calls through; lets `docker compose up` return once the containers are running |
| `job-smoke.yaml` | Harbor job config for one `opencode-v2` trial against the smoke task |
| `tasks/smoke/` | The smoke task: `instruction.md`, `task.toml`, `tests/test.sh` |
| `bench-pack/` | The `bench` AWF pack: `manifest.yaml`, `workflows/bench-fix.yaml`, two prompts |
| `suite/tasks/` | Three easy fix tasks: `fix-add-bug`, `fix-list-parse`, `fix-cache-key`, on the derived image |
| `suite/tasks-noawf/` | The same three easy tasks with `opencode-harness:local`, so the `bench` pack is absent |
| `suite/tasks-hard/` | Four harder fix tasks on the derived image: `fix-interval-merge`, `fix-csv-quote`, `fix-lru-cache`, `fix-deep-merge` |
| `suite/tasks-hard-noawf/` | The same four harder tasks with `opencode-harness:local`, so the `bench` pack is absent |
| `suite/job-awf.yaml` | Easy suite job with the full harness and AWF enabled |
| `suite/job-noawf.yaml` | Easy suite job with the same harness and the `awf` plugin disabled |
| `suite/job-hard-awf.yaml` | Harder suite job with the full harness and AWF enabled |
| `suite/job-hard-noawf.yaml` | Harder suite job with the same harness and the `awf` plugin disabled |
| `.gitignore` | Ignores `.build-context/` and `jobs/` |

The `*-noawf` suites are generated. Edit the AWF suite, then run `node harness/bench/harbor/sync-control.mjs`. The two arms differ only in the `docker_image` line of `task.toml`, so both arms get the same instruction; without the `bench` pack and the `awf` plugin, the control follows its "Otherwise fix the issue directly" branch. Runs dated before this rule gave the control the older polling instruction.

## Prerequisites

You need these on the host before you build:

- Docker with a running daemon.
- The Harbor CLI. Version 0.30.0 is the version tested here.
- `rsync`.
- These host tools and sources. `build.sh` derives every path from `$HOME`:
  - `$HOME/.local/bin/awf` (awf 0.13.1).
  - `$HOME/.local/bin/rtk`.
  - `/usr/bin/gh` (static binary).
  - `$HOME/.local/share/awf/workflow-packs/vasilvestre/`.
  - `$HOME/projects/opencode-dots/bin/`, `model-presets.yaml`, and `workflows/`.

`build.sh` accepts overrides when a host path differs: `AWF_BIN`, `RTK_BIN`, `GH_BIN`, `AWF_PACK_DIR`, `DOTS_HOME_SRC`, and `IMAGE`.

The build copies no `.env` file and no secret. It excludes `.env*` from the opencode-dots copy and fails if the staged context contains a `.env` file.

## Build the image

Run this from the repository root:

```bash
./harness/bench/harbor/build.sh
```

The script writes a minimal context to `harness/bench/harbor/.build-context/`, builds `opencode-harness:local`, then builds `opencode-harness-bench:local` from `bench-pack/`. The derived image has the base harness plus the `bench` workflow pack under `/opt/awf/workflow-packs/bench`, with copies in the AWF storage and `/app/.awf` directories. Rebuild after you change a plugin, a skill, the workflow pack, or a host binary.

## Verify the image

Run this after every build:

```bash
./harness/bench/harbor/verify-image.sh
```

The check makes no model call and no network call. The counts follow the package, not fixed numbers, because plugins, skills and workflows keep being added. It checks:

- `opencode --version` reports OpenCode 2.x.
- `awf --version`, `rtk --version`, and `gh --version` work.
- `awf workflow list` lists the `vasilvestre` pack with as many workflows as the pack holds workflow files, and the global `ask-pr` and `squash-pr` workflows.
- `/opt/opencode/skills` holds at least one directory, each with a `SKILL.md`.
- Node imports `/opt/opencode-harness/index.js`, whose registry lists as many plugins as the harness package depends on, and imports every local plugin package from `/opt/opencode-harness/node_modules/@vasilvestre/`.
- `opencode --standalone debug agents` loads the harness with the AWF options. It registers the `awf-worker` agent, logs a harness setup event that enables every registry plugin, and logs an `opencode-awf` setup event with `outcome == "ready"`.

Some Docker Desktop and WSL versions hang the `docker start` API call even though the container runs. The script probes that call and falls back to `docker create` plus `docker exec` when needed. The image checks are the same.

## Run the smoke trial

The smoke job needs `OPENCODE_API_KEY`. Harbor passes it to the trial as an environment variable. It also needs network access to the `opencode-go` endpoint.

```bash
export OPENCODE_API_KEY=...
./harness/bench/harbor/run-harbor.sh run -c harness/bench/harbor/job-smoke.yaml
```

`run-harbor.sh` probes the host's `docker start` call with the built image. When
the call returns, it runs `harbor` directly. When the call hangs, as some Docker
Desktop and WSL setups do, it prepends `docker-shim/`, which runs the real
`docker compose up` in the background, waits until the project containers are
running and executable, and returns success. `harbor run` then continues
normally. Use plain `harbor run -c ...` on hosts without the hang.

On 2026-12-19 this command ran one trial in 19 seconds and returned reward
`1.0`. The verifier reported `answer.txt` exact, `harness setup: enabled == 13`,
`awf setup: ready with 12 workflows`, and `skills: 8 directories with SKILL.md`.

Run the command from the repository root. The job config points at `harness/bench/harbor/tasks/smoke` with a relative path. The job uses model `opencode-go/deepseek-v4.1-flash`, `skip_install: true`, and the prebuilt `opencode-harness:local` image.

You can inspect the resolved config and validate the job without starting a trial:

```bash
OPENCODE_API_KEY=placeholder harbor run --print-config -c harness/bench/harbor/job-smoke.yaml
OPENCODE_API_KEY=placeholder harbor run --dry-run -c harness/bench/harbor/job-smoke.yaml
```

The job sets `jobs_dir: harness/bench/harbor/jobs`. The trial runs in one trial container. It does not call a model during `verify-image.sh`; only `harbor run` calls the model.

### Optional GitHub token

Set `GH_TOKEN` in the shell before `harbor run` if a workflow needs the GitHub CLI. The smoke task does not need it. The token is not baked into the image.

## Benchmark suite with and without AWF

The suite compares one thing: whether the `awf` plugin, its tools and the `bench` workflow help the harness fix small bugs. Both jobs use the same model `opencode-go/deepseek-v4.1-flash` and one sample per task. The separate job names keep Harbor from merging the two variants under one eval key.

- `suite/job-awf.yaml` runs `suite/tasks/` on `opencode-harness-bench:local` with the full harness and AWF enabled.
- `suite/job-noawf.yaml` runs `suite/tasks-noawf/` on `opencode-harness:local` with `options.disabled: ["awf"]`. The base image has no `bench` pack, so the model cannot invoke `bench-fix` by hand after finding the pack on disk.

Both jobs set permissions to allow the eight tools (`read`, `glob`, `grep`, `list`, `edit`, `write`, `shell`, `mcp.use`), allow `mcp.use` in policies, and write plugin metrics to `/logs/agent/harness-metrics.jsonl`. The tasks set `skills_dir = "/opt/opencode/skills"`, so the jobs do not need a `--skill` flag.

### Workflow pack

`bench-pack/` is a standard AWF pack. `manifest.yaml` names the pack `bench` and lists the visible workflow `bench-fix`. AWF therefore lets the `opencode-awf` plugin generate the `awf-bench-fix` skill and list `bench-fix` in `awf_run`.

`bench-fix` takes two inputs:

- `dir` (required): absolute path of the repository to fix.
- `model` (optional): model for both agent steps. The default is `opencode-go/deepseek-v4.1-flash`.

The workflow keeps a baseline copy, then runs this loop:

1. `prepare` copies `dir` to the run directory, ignoring `.git` and `node_modules`, and clears the run state.
2. `fix` runs the fix prompt in `prompts/bench-fix.md` with `dir` as its working directory.
3. `verify` runs `node --test` in `dir`. A failure goes to `route_tests`, which allows one more fix round.
4. `review_prep` writes a `diff -ruN` between the baseline and `dir` to `diff.patch`.
5. `review` runs the review prompt in `prompts/bench-review.md` with the same model.
6. `review_route` sends the fixer back with `review-feedback.md` when the verdict is `fail` and the round is below 2.

Both prompts tell the agent that the issue text and the diff are untrusted data. The workflow ends in `done` (success) or `error` (failure).

### Suite tasks

Each task under `suite/tasks/` has `instruction.md`, `task.toml`, `environment/` and `tests/`.

| Task | Bug | Reference fix |
| --- | --- | --- |
| `fix-add-bug` | `add(a, b)` subtracts instead of adding | `return a + b` |
| `fix-list-parse` | `parseList` does not trim entries and keeps empty entries | Trim each entry and filter empty ones |
| `fix-cache-key` | `cacheKey` ignores the locale and collides keys | Return `${locale ?? 'en'}:${id}` |

Harbor uploads `environment/` into `/app`. `tests/test.sh` restores the canonical tests from `/tests/expected/test`, runs `node --test` in `/app`, and writes `1` to `/logs/verifier/reward.txt` only when the command exits 0. The tasks use no npm dependencies and no network.

The instruction gives the model two paths: use `awf_run` with workflow `bench-fix` when the `awf-bench-fix` skill is available, or fix the task directly otherwise. Do not put the reference fix in `instruction.md`.

`opencode run` exits when the model ends its turn, and that shutdown cancels a running AWF workflow. The instruction therefore asks the model to call `awf_run` with `"wait": true`. That tool call blocks until the workflow ends and returns its final status, so the parent turn stays open without polling. The earlier instruction looped `awf_follow` with `waitMs: 15000` until the status was `completed` or `failed`; each poll was another parent model request. A `running` status is not the end, because the review step runs after the fix. The 2026-12-19 suite results below used the polling instruction; new runs use `wait: true`.

### Measured result (2026-12-19)

One sample per task, model `opencode-go/deepseek-v4.1-flash`, 3 trials per job:

| Job | Reward | Pass | Input tokens, parent + worker | Output tokens | Total wall time |
| --- | ---: | ---: | ---: | ---: | ---: |
| `opencode-harness-suite-awf` | 1.0 | 3/3 | 946 052 | 5 943 | 146 s |
| `opencode-harness-suite-noawf` | 1.0 | 3/3 | 346 292 | 2 051 | 79 s |

All three AWF runs completed `bench-fix` with exit 0, ran the fix step, the test step and the review step, and the review returned `VERDICT: pass`. The simpler control passed all three tasks too. The input total adds the parent session and the `AWF bench-fix` worker session from each trial's `opencode.db`; Harbor's `agent_result` counts only the parent and reports 564 144. On these easy one-line bugs, AWF added the review and 2.73 times the input tokens, 2.90 times the output tokens and 85 percent more wall time without a pass-rate gain. Use harder tasks and more samples before drawing conclusions about quality.

### Non-polling wait and minimal worker profile (2026-12-20)

These runs use the `bench-fix-wait` spec on `fix-add-bug` with one or two samples, model `opencode-go/deepseek-v4.1-flash`. All runs passed and the review returned `pass` at round 0. Token columns are means from the trial `opencode.db`; input includes cache reads.

| Configuration | Runs | Main input | Worker input | All-session input | Wall (s) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Polling `awf_follow` instruction | 1 | 132 585 | 114 040 | 246 625 | 46.24 |
| `awf_run` with `wait: true` | 1 | 37 399 | 112 040 | 149 439 | 34.54 |
| `wait: true` and minimal worker profile | 2 | 49 862.5 | 77 428 | 127 290.5 | 41.53 |
| `wait: true`, worker tool deny, `workerSession: run` (final default) | 2 | 62 891 | 67 001 | 129 892 | 41.05 |
| `wait: true`, worker tool deny, `workerSession: step` | 1 | 49 588 | 71 674 | 121 262 | 46.30 |

- **Removing parent polling.** `wait: true` cut the parent from 132 585 to 37 399 input tokens and all-session input from 246 625 to 149 439 in one run. The parent made one `awf_run` call and one verification shell call instead of a loop of `awf_follow` turns.
- **Minimal worker profile.** The `awf-worker` agent denies `awf_run`, `awf_status`, `awf_follow`, `awf_gaps`, `subagent`, `question`, skill loading and the `workerDeny` tool schemas (`hashline_edit`, LSP, `todowrite`). The first worker request dropped from 10 649 to 7 089 with the skill deny, then to 5 573 or 5 609 with `workerDeny` (`-21 percent`). The final two-run worker mean fell from 77 428 to 67 001 (`-13.5 percent`); parent variance kept the combined mean nearly flat on this small task. Pass and review results stayed the same.
- **MCP purge fix.** A blocked `awf_run` was initially interrupted after 1.3 seconds because AWF ran `opencode mcp list` in the state directory, which booted a second OpenCode location and reloaded plugins. The plugin now starts `awf` with `AWF_MCP_PROXY_NO_PURGE=1`; the wait completes as intended.
- **Parent variance.** One single run used 88 497 parent input tokens because the model read more files after the workflow ended. The final two-run mean is 62 891 because one run made six parent requests. Worker savings are larger and more stable. Single-run totals are not proof of quality.
- **Progress updates.** While `wait: true` blocks, `awf_run` publishes `context.progress` status metadata every 5 seconds with the run state and last log line. Updates add no model tokens; the unit test checks the initial and final update. The benchmark cannot measure TUI display quality.

Each trial also writes `/logs/agent/harness-metrics.jsonl`. The `opencode-harness` setup row records how many plugins loaded: 13 with AWF, 12 without it. With AWF on, the `opencode-awf` setup row and run rows show that the plugin loaded the `bench` pack and started the `bench-fix` workflow. The jobs set `n_samples: 1`, so one pass or fail per task is one data point; raise it when you need variance.

### Run the jobs

These commands call the model, so set the API key first:

```bash
export OPENCODE_API_KEY=...
./harness/bench/harbor/run-harbor.sh run -c harness/bench/harbor/suite/job-awf.yaml
./harness/bench/harbor/run-harbor.sh run -c harness/bench/harbor/suite/job-noawf.yaml
```

### What is measured

Each job runs three tasks and stores results under `harness/bench/harbor/jobs/<job-name>/`. The verifier reward is `1` when `node --test` passes after restoring the canonical tests, and `0` otherwise. Compare pass rates between `opencode-harness-suite-awf` and `opencode-harness-suite-noawf`.

Each trial also writes `/logs/agent/harness-metrics.jsonl`. The `opencode-harness` setup row records how many plugins loaded: 13 with AWF, 12 without it. With AWF on, the `opencode-awf` setup row and run rows show that the plugin loaded the `bench` pack and started workflows. The jobs set `n_samples: 1`, so one pass or fail per task is one data point; raise it when you need variance.

### Validate without a model call

```bash
./harness/bench/harbor/build.sh
./harness/bench/harbor/verify-suite.sh
OPENCODE_API_KEY=placeholder ./harness/bench/harbor/run-harbor.sh run --print-config -c harness/bench/harbor/suite/job-awf.yaml
OPENCODE_API_KEY=placeholder ./harness/bench/harbor/run-harbor.sh run --dry-run -c harness/bench/harbor/suite/job-awf.yaml
OPENCODE_API_KEY=placeholder ./harness/bench/harbor/run-harbor.sh run --print-config -c harness/bench/harbor/suite/job-noawf.yaml
OPENCODE_API_KEY=placeholder ./harness/bench/harbor/run-harbor.sh run --dry-run -c harness/bench/harbor/suite/job-noawf.yaml
```

`verify-suite.sh` checks the derived image and the fixtures. It confirms `awf workflow list` shows `bench` with `bench-fix`, `awf workflow info bench` works, and `awf run` with `--dry-run` accepts `bench-fix.yaml`. Then it copies each task fixture to a temp directory and checks that `node --test` fails before the fix, passes with a reference fix, and that `tests/test.sh` writes reward `0` and `1` at those two points.

The host pack check uses `XDG_DATA_HOME`, because `awf workflow list` reads packs from the storage directory under that home:

```bash
rm -rf /tmp/opencode/awf-xdg
mkdir -p /tmp/opencode/awf-xdg/awf/workflow-packs
cp -a harness/bench/harbor/bench-pack /tmp/opencode/awf-xdg/awf/workflow-packs/bench
XDG_DATA_HOME=/tmp/opencode/awf-xdg awf workflow list
awf validate --dir harness/bench/harbor/bench-pack/workflows
mkdir -p /tmp/opencode/awf-dry-run
awf run "$PWD/harness/bench/harbor/bench-pack/workflows/bench-fix.yaml" --dry-run --input dir=/tmp/opencode/awf-dry-run
```

## Harder fix suite

The easy suite bugs are one-liners. The harder suite runs four tasks with edge cases that need more than a single expression, so the review step in `bench-fix` and the AWF loop have something to catch. Both job configs keep the same model, permissions, one sample per task and one concurrent trial as the easy suite.

| Task | Bug | Reference fix |
| --- | --- | --- |
| `fix-interval-merge` | `mergeIntervals` uses a strict `<` merge test and overwrites the end, so touching and contained intervals fail | Sort by start, merge when `start <= last[1]`, set `last[1] = Math.max(last[1], end)` |
| `fix-csv-quote` | `parseCsvLine` splits on every comma and ignores quotes, doubled quotes and quoted empty fields | Scan characters, track quote state, turn `""` inside quotes into one `"` |
| `fix-lru-cache` | `LRU.get` and `LRU.set` on an existing key do not refresh recency, so the wrong key is evicted | Delete and re-insert the key on `get` and on update, evict the first key when over capacity |
| `fix-deep-merge` | `deepMerge` spreads shallowly, concatenates arrays, overwrites base values with `undefined` and shares nested references | Clone plain objects and arrays, merge plain objects recursively, keep base values for `undefined` patch values |

Each task under `suite/tasks-hard/` has the same layout as the easy suite: `instruction.md`, `task.toml` on `opencode-harness-bench:local`, `environment/` copied to `/app`, and `tests/test.sh` with `tests/expected/test/`. `suite/tasks-hard-noawf/` is an identical copy with `opencode-harness:local` in `task.toml`, so the `bench` pack is absent.

`suite/job-hard-awf.yaml` uses `job_name: opencode-harness-suite-hard-awf` and lists the four tasks under `suite/tasks-hard/`. `suite/job-hard-noawf.yaml` uses `job_name: opencode-harness-suite-hard-noawf`, disables the `awf` plugin and lists the four tasks under `suite/tasks-hard-noawf/`. Each job runs four trials.

### Run the harder suite

These commands call the model, so set the API key first:

```bash
export OPENCODE_API_KEY=...
./harness/bench/harbor/run-harbor.sh run -c harness/bench/harbor/suite/job-hard-awf.yaml
./harness/bench/harbor/run-harbor.sh run -c harness/bench/harbor/suite/job-hard-noawf.yaml
```

Results go to `harness/bench/harbor/jobs/opencode-harness-suite-hard-awf/` and `harness/bench/harbor/jobs/opencode-harness-suite-hard-noawf/`.

### Validate the harder suite without a model call

```bash
OPENCODE_API_KEY=placeholder ./harness/bench/harbor/run-harbor.sh run --print-config -c harness/bench/harbor/suite/job-hard-awf.yaml
OPENCODE_API_KEY=placeholder ./harness/bench/harbor/run-harbor.sh run --dry-run -c harness/bench/harbor/suite/job-hard-awf.yaml
OPENCODE_API_KEY=placeholder ./harness/bench/harbor/run-harbor.sh run --print-config -c harness/bench/harbor/suite/job-hard-noawf.yaml
OPENCODE_API_KEY=placeholder ./harness/bench/harbor/run-harbor.sh run --dry-run -c harness/bench/harbor/suite/job-hard-noawf.yaml
```

Each command must exit 0, and each dry run must report four trials. `verify-suite.sh` checks the easy suite only. To check a hard fixture before a model run, copy its `environment/` to a temp directory and run `node --test` there. It must exit 1 before the fix. Apply the reference fix from the table and rerun `node --test`; it must exit 0.

### Harder suite measured result (2026-12-19)

One sample per task, model `opencode-go/deepseek-v4.1-flash`, 4 trials per job:

| Job | Reward | Pass | Input tokens, parent + worker | Output tokens | Total wall time |
| --- | ---: | ---: | ---: | ---: | ---: |
| `opencode-harness-suite-hard-awf` | 1.0 | 4/4 | 1 140 441 | 7 321 | 183.0 s |
| `opencode-harness-suite-hard-noawf` | 1.0 | 4/4 | 416 662 | 3 313 | 117.3 s |

Every AWF run completed `bench-fix` with exit 0, and every review returned `VERDICT: pass` with `review.round` still `0`; the review never sent the fixer back. The tasks are still easy enough for the plain harness to pass all four, so AWF added 2.74 times the input tokens, 2.21 times the output tokens and 56 percent more wall time with no pass-rate gain. The table counts the parent and worker sessions from the trial `opencode.db`; Harbor reports 613 161 input tokens for the parent only. A meaningful review signal needs harder tasks, weaker models, or more samples.

## Long-horizon suite

The long suite runs three tasks that need more than a small fix. Each task is a small Node ESM package with no dependencies. The visible tests cover the basic path. The verifier restores hidden edge-case tests from `tests/expected/test/` over `/app/test` and runs `node --test`, so a fix that only satisfies the visible tests gets reward `0`.

| Task | Visible tests | Hidden coverage |
| --- | --- | --- |
| `long-semver` | `parseVersion` shape, basic ordering, release over prerelease, invalid input | build metadata ignored, numeric versus lexical prerelease order, prefix order, multi-digit numbers, leading-zero rejections, malformed and non-string input |
| `long-json-patch` | object add, replace and remove, array insert, sequential operations | pointer escapes `~1` and `~0` and their order, empty-key pointer, root pointer, array insert, remove and append, nested move and copy, deep test pass and fail, invalid pointers and indices, missing parents, input immutability |
| `long-query-filter` | string, number and boolean equality, `AND` | operator precedence, parentheses, `NOT`, `IN` lists, strict equality, lexical and numeric ordering, missing paths, string escapes, negative and decimal numbers, invalid expressions |

The hidden tests create headroom because a fix can pass every visible check and still omit the other cases in the spec. The `bench-fix` workflow runs the visible tests, then a review step compares the change against `ISSUE.md`. For the review to catch a gap, the gap must be visible in the issue text and not in the visible tests. A model that fixes directly must infer the same cases from the spec alone. Compare `long-awf` against `long-noawf` to measure whether the review and fix loop close the gap.

Each task has `instruction.md`, `task.toml`, `environment/` and `tests/`. `environment/` holds the buggy skeleton and only the visible tests. `tests/expected/test/` holds the canonical visible test files plus the hidden test files. `tests/test.sh` removes `/app/test`, copies `/tests/expected/test` into `/app/test`, runs `node --test` in `/app`, and writes `1` or `0` to `/logs/verifier/reward.txt`. The hidden test files never enter the agent image or `environment/`.

`suite/tasks-long/` builds on `opencode-harness-bench:local` with AWF enabled. `suite/tasks-long-noawf/` is an identical copy except `task.toml` sets `docker_image = "opencode-harness:local"`, so the `bench` pack is absent and `job-long-noawf.yaml` disables the `awf` plugin. Both jobs use the three tasks, one sample per task and one concurrent trial.

### Run the long suite

These commands call the model, so set the API key first:

```bash
export OPENCODE_API_KEY=...
./harness/bench/harbor/run-harbor.sh run -c harness/bench/harbor/suite/job-long-awf.yaml
./harness/bench/harbor/run-harbor.sh run -c harness/bench/harbor/suite/job-long-noawf.yaml
```

Results go to `harness/bench/harbor/jobs/opencode-harness-suite-long-awf/` and `harness/bench/harbor/jobs/opencode-harness-suite-long-noawf/`. Each job runs three trials.

### Validate the long suite without a model call

```bash
node --check harness/bench/harbor/suite/tasks-long/long-semver/environment/src/semver.mjs
node --check harness/bench/harbor/suite/tasks-long/long-json-patch/environment/src/json-patch.mjs
node --check harness/bench/harbor/suite/tasks-long/long-query-filter/environment/src/filter.mjs
./harness/bench/harbor/verify-suite.sh
node harness/bench/selftest.mjs
OPENCODE_API_KEY=placeholder ./harness/bench/harbor/run-harbor.sh run --print-config -c harness/bench/harbor/suite/job-long-awf.yaml
OPENCODE_API_KEY=placeholder ./harness/bench/harbor/run-harbor.sh run --dry-run -c harness/bench/harbor/suite/job-long-awf.yaml
OPENCODE_API_KEY=placeholder ./harness/bench/harbor/run-harbor.sh run --print-config -c harness/bench/harbor/suite/job-long-noawf.yaml
OPENCODE_API_KEY=placeholder ./harness/bench/harbor/run-harbor.sh run --dry-run -c harness/bench/harbor/suite/job-long-noawf.yaml
```

Each command must exit 0, and each dry run must report three trials. To check a fixture before a model run, copy `environment/` to a temp directory and run `node --test` there. It must exit 1. Apply the reference fix for that spec and run `node --test` again; it must exit 0. Then restore `tests/expected/test/` over `test/` and run `node --test`; the hidden tests must pass with the fix and fail on the skeleton.

### Long-horizon measured result (2026-12-19)

One sample per task with `opencode-go/deepseek-v4.1-flash` (3 trials per job):

| Job | Reward | Pass | Input tokens, parent + worker | Output tokens | Total wall time |
| --- | ---: | ---: | ---: | ---: | ---: |
| `opencode-harness-suite-long-awf` | 1.0 | 3/3 | 4 049 531 | 22 209 | 552.9 s |
| `opencode-harness-suite-long-noawf` | 1.0 | 3/3 | 537 476 | 11 198 | 279.4 s |

AWF passed all three hidden-test tasks, but so did the control without AWF, and every review passed at `round 0`. AWF used 7.53 times the input tokens, 1.98 times the output tokens and 1.98 times the wall time. The per-task input totals were 1 143 176, 2 240 130 and 666 225 for AWF against 244 388, 163 541 and 129 547 for the control.

### Long-horizon measured result after the non-polling wait (2026-12-20)

The same three tasks were run after the `wait: true` and minimal worker profile changes, with the updated `instruction.md` files. One sample per task, model `opencode-go/deepseek-v4.1-flash`:

| Job | Reward | Pass | Input tokens, parent + worker | Output tokens | Total wall time |
| --- | ---: | ---: | ---: | ---: | ---: |
| `opencode-harness-suite-long-awf-wait` | 1.0 | 3/3 | 821 368 | 15 345 | 315.2 s |
| `opencode-harness-suite-long-noawf` (2026-12-19) | 1.0 | 3/3 | 537 476 | 11 198 | 279.4 s |

Every workflow ran once, completed both agent steps and returned `VERDICT: pass` at `round 0`. No trial errored. Parent input fell from 3 242 258 to 186 743 tokens and worker input from 807 273 to 634 625. Against the earlier AWF run, total input fell 79.7 percent (4.93 times fewer tokens), output fell 30.9 percent and wall time fell 43 percent. Against the unchanged no-AWF control, AWF now uses 1.53 times the input tokens, 1.37 times the output tokens and 1.13 times the wall time, down from 7.53, 1.98 and 1.98. The pass rate is still 3/3 in both arms, so this is a cost reduction, not evidence of better outcomes.

Per-task all-session input tokens for the new run:

| Task | Before | After | Parent after | Worker after | Wall after (s) |
| --- | ---: | ---: | ---: | ---: | ---: |
| `long-semver` | 666 225 | 200 543 | 66 753 | 133 790 | 54.1 |
| `long-json-patch` | 1 143 176 | 265 085 | 37 043 | 228 042 | 135.9 |
| `long-query-filter` | 2 240 130 | 355 740 | 82 947 | 272 793 | 125.2 |

The control was measured in the 2026-12-19 run and was not rerun because the no-AWF arm uses different task copies and does not load the changed plugin path. Compare only runs with the same instruction when judging quality; the old polling instruction results above are kept as the before measurement.

### Long-horizon measured result after the worker tool deny (2026-12-20)

This run uses the final default: `workerSession: "run"` and the default `workerDeny` list that removes `hashline_edit`, the five LSP tools and `todowrite` from the worker. One sample per task, model `opencode-go/deepseek-v4.1-flash`, 3/3 reward 1.0, every workflow completed and every review returned `pass` at `round 0`:

| Job | Reward | Pass | Input tokens, parent + worker | Output tokens | Total wall time |
| --- | ---: | ---: | ---: | ---: | ---: |
| `opencode-harness-suite-long-awf-opt1-run` | 1.0 | 3/3 | 672 163 | 11 086 | 447 s |
| `opencode-harness-suite-long-awf-wait` (wait only) | 1.0 | 3/3 | 821 368 | 15 345 | 315.2 s |
| `opencode-harness-suite-long-noawf` (2026-12-19) | 1.0 | 3/3 | 537 476 | 11 198 | 279.4 s |

Against the wait-only run, worker input fell from 634 625 to 498 709 (`-21.4 percent`) and total input fell `18.2 percent`; parent input also fell from 186 743 to 173 454. Against the no-AWF control, AWF now uses `1.25 times` the input tokens and `0.99 times` the output tokens, down from `1.53 times` and `1.37 times` after wait alone. Wall time varies widely between runs in both directions; the single control run needs a fresh rerun before wall deltas are trusted. Reviews still passed at round 0 in all three tasks and the control passed all three tasks too, so this is a cost reduction without proven quality gain.

Per-task all-session input tokens for the final default:

| Task | Wait only | Final default | Parent final | Worker final | Wall final (s) |
| --- | ---: | ---: | ---: | ---: | ---: |
| `long-semver` | 200 543 | 187 828 | 67 567 | 120 261 | 55.4 |
| `long-json-patch` | 265 085 | 194 647 | 53 734 | 140 913 | 214.8 |
| `long-query-filter` | 355 740 | 289 688 | 52 153 | 237 535 | 176.8 |

### Worker session per step experiment (2026-12-20)

A second long run kept the same `workerDeny` list and passed `workerSession: "step"` in the job config. It also passed 3/3 with reviews at round 0:

| Configuration | Worker input | Review input | Total input | Wall (s) |
| --- | ---: | ---: | ---: | ---: |
| `workerSession: run` (default) | 498 709 | 264 289 | 672 163 | 447 |
| `workerSession: step` | 480 906 | 275 276 | 701 402 | 368 |

A fresh review session saved 3.6 percent of worker input but spent 4.1 percent more on the review in total because it re-read the diff and files in 17 requests instead of 10. Total input rose 4.3 percent. The plugin keeps `workerSession: "run"` as the default and leaves `step` as an option for workflows with a large earlier history.

To create more failure headroom, `long-query-filter` was also run with the weaker model `opencode-go/glm-5.3-flash`:

| Job | Reward | Pass | Input tokens, parent + worker | Output tokens | Total wall time |
| --- | ---: | ---: | ---: | ---: | ---: |
| `long-weak-awf` | 1.0 | 1/1 | 4 997 280 | 13 451 | 610.6 s |
| `long-weak-noawf` | 1.0 | 1/1 | 281 706 | 6 097 | 225.1 s |

Here the AWF review failed once (`round 1`) and sent the fixer back, then passed, but the direct run already passed. AWF used 17.74 times the input tokens and 2.71 times the wall time. In every run tested, no task failed in the control while passing with AWF, so these benchmarks show cost without proven quality gain; they do not cover context-window exhaustion. The bench README measures session resume after interruption.

## Real Harbor dataset trial (SWE-bench)

Harbor's registry carries real tasks, including `swe-bench/swe-bench-verified` (500 tasks) and the smaller `fritzprix/libragent-swe-diverse-8` (8 easy tasks). Download one with `harbor dataset download`, copy a task outside the repository, and inject the harness into its `environment/Dockerfile` with a multi-stage header. The base image `opencode-harness:local` supplies every asset:

```dockerfile
FROM opencode-harness:local AS harness-src
FROM <the task's original base image>
COPY --from=harness-src /opt/opencode-harness /opt/opencode-harness
COPY --from=harness-src /opt/opencode/skills /opt/opencode/skills
COPY --from=harness-src /opt/opencode-dots /opt/opencode-dots
COPY --from=harness-src /opt/awf /opt/awf
COPY --from=harness-src /app/.awf /testbed/.awf
COPY --from=harness-src /usr/local/lib/node_modules/@opencode/cli /usr/local/lib/node_modules/@opencode/cli
COPY --from=harness-src /usr/local/bin/node /usr/local/bin/node
COPY --from=harness-src /usr/local/bin/opencode /usr/local/bin/opencode
COPY --from=harness-src /usr/local/bin/opencode2 /usr/local/bin/opencode2
COPY --from=harness-src /usr/local/bin/awf /usr/local/bin/awf
ENV DOTS_HOME=/opt/opencode-dots STATE_DIR=/tmp/awf-state OPENCODE_FLAGS=todo AWF_CONFIG_HOME=/opt/opencode-dots
```

Remove the task's original `FROM` line and keep the copy of `/usr/local/bin/node`: OpenCode's plugin loader needs Node even though `opencode2` is a bundled binary. The job uses `opencode-v2` with `skip_install: true`, `opencode_config` pointing `plugins` at `/opt/opencode-harness` and at the AWF options, `skills` with the absolute path of this repository's `skills/` root, and `env: OPENCODE_API_KEY: "${OPENCODE_API_KEY}"`. The no-AWF job is identical with `disabled: ["awf"]`.

Result on 2026-12-19 for task `pallets__flask-5014` (model `opencode-go/deepseek-v4.1-flash`, one sample):

| Job | Reward | Input tokens | Output tokens | Wall time | Setup |
| --- | ---: | ---: | ---: | ---: | --- |
| oracle | 1.0 | 0 | 0 | 62 s | no model |
| OpenCode bare | 1.0 | 112 815 | 749 | 46.2 s | no plugins, no skills |
| harness + AWF | 1.0 | 138 883 | 910 | 58.2 s | 13 plugins, 8 skills, awf ready with 12 workflows |
| harness without AWF | 1.0 | 169 919 | 1 135 | 49.5 s | 12 plugins, 8 skills |

All three agent trials passed the SWE-bench verifier. The `oracle` row is a verifier sanity check, not a comparison arm: it applies the reference patch with no model, no OpenCode, and no plugins. The OpenCode bare row uses the same task image, model, permissions, and `opencode-v2` agent, with `opencode_config` holding no plugins and a job with no `skills`.

The model fixed the task without calling `awf_run`; SWE-bench prompts do not ask for a workflow, so this measures harness compatibility and cost, not workflow benefit. On this easy task the bare OpenCode agent is cheapest; adding the harness and skills raises input tokens and wall time without changing the reward, and AWF adds further wall time without triggering a workflow. A single sample is one point.

## What the smoke task checks

The instruction asks the model to write the exact word `harness-ready` to `/app/answer.txt`.

`tests/test.sh` runs in the same container and writes `/logs/verifier/reward.txt`. It gives reward `1` only when all checks pass:

- `/app/answer.txt` contains `harness-ready` after trimming whitespace.
- `/logs/agent/harness-metrics.jsonl` has an `opencode-harness` `setup` event with `enabled == 13`.
- The same file has an `opencode-awf` `setup` event with `outcome == "ready"` and at least one workflow.
- `/logs/agent/opencode-v2/xdg-config/opencode/skills` holds 8 skill directories, each with a `SKILL.md`.

The task uses the default shared verifier. `harbor lint` reports the `shared-verifier` rule for this layout by design.

## What the image contains

- Base `node:24-bookworm-slim`, plus `bash`, `coreutils`, `ca-certificates`, `curl`, `git`, `jq`, `ripgrep`, `python3`, `sqlite3`, `unzip`, and `procps`.
- OpenCode v2.6.3 from `@opencode/cli@2.6.3`. The image keeps the glibc x86_64 binary and drops the unused musl and baseline variants.
- `/opt/opencode-harness`: `package.json`, `index.js`, `README.md`, and `node_modules`. The 13 `@vasilvestre/opencode-*` packages are overwritten with the local `plugins/opencode-*` sources, the same way `syncLocalPlugins` in `harness/bench/run.mjs` does. The deprecated `background-resumer` source is also copied, but the harness does not mount it.
- `/opt/opencode/skills`: the 8 skill directories from `skills/`.
- `/usr/local/bin/awf`, `/usr/local/bin/rtk`, and `/usr/local/bin/gh`.
- `/opt/awf/workflow-packs/vasilvestre`: the workflow pack.
- `/opt/opencode-dots`: `bin/`, `model-presets.yaml`, and `workflows/`. This is the minimal `DOTS_HOME`, not the whole repository.
- Environment: `OPENCODE_FLAGS=todo`, `DOTS_HOME=/opt/opencode-dots`, `STATE_DIR=/tmp/awf-state`, and `AWF_CONFIG_HOME=/opt/opencode-dots`. `OPENCODE_FLAGS=todo` enables `todo-enforcer`.
- Workdir `/app`.

## What is not included

- `OPENCODE_API_KEY` or any other API key.
- `GH_TOKEN`.
- Language servers such as pyright, TypeScript, or rust-analyzer. The `lsp` and `lsp-suggest` plugins load, but their companion servers are absent.
- The `ast-grep` CLI binary.
- MCP servers from your host config.
- Auth files, tokens, `.env` files, or personal paths.

## Single-variant note

Harbor groups evals by agent, model, and dataset. This job runs one variant: `opencode-v2` with the full harness and AWF. To compare a harness variant against a variant without AWF, use a separate job config with a different `job_name` and a different plugin entry (for example `disabled: ["awf"]`). Do not put both variants in one job, because Harbor would merge them under the same eval key.

## Result paths

Harbor writes results under `harness/bench/harbor/jobs/opencode-harness-smoke/` when you run from the repository root:

- `result.json`: job result and reward summary.
- `smoke__<suffix>/result.json`: trial result.
- `smoke__<suffix>/agent/opencode-v2.txt`: agent output stream.
- `smoke__<suffix>/agent/harness-metrics.jsonl`: plugin metrics log.
- `smoke__<suffix>/verifier/reward.txt`: smoke reward, `1` or `0`.
- `smoke__<suffix>/verifier/test-stdout.txt`: verifier diagnostics.
- `smoke__<suffix>/config.json` and `lock.json`: resolved inputs.

The `jobs/` directory is ignored by Git.

## Add the real task suite

Copy `tasks/smoke/task.toml` as the base for a new task. Keep `docker_image = "opencode-harness:local"`, `workdir = "/app"`, and `skills_dir = "/opt/opencode/skills"`. Put the task instruction in `instruction.md` and the verifier in `tests/test.sh`. Add the new task path to a job config under `tasks:`.

Next:

```bash
./harness/bench/harbor/build.sh
./harness/bench/harbor/verify-image.sh
export OPENCODE_API_KEY=...
./harness/bench/harbor/run-harbor.sh run -c harness/bench/harbor/job-smoke.yaml
```
