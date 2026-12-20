# AWF workflow test bench

This directory tests one candidate AWF workflow pack and one workflow against one Harbor task. It validates the candidate before any model call, builds a derived Docker image, prepares a workflow arm and an optional control arm, and writes a report.

The bench has three modes. `--prepare-only` runs the full preflight, builds the derived image, copies the task, generates the Harbor jobs, and checks both jobs with `--print-config` and `--dry-run`. A real run does the same and then calls Harbor for each arm with your API key. `--report-only <dir>` rebuilds `report.json` and `report.md` from existing job results without a model call or an API key.

## Files

| File | Role |
| --- | --- |
| `bench.mjs` | CLI test bench: preflight, image build, task prep, job generation, run, report |
| `suggestions.mjs` | Reads AWF gap records and shows uncovered signatures, suggested workflow names, pack definitions, and spec files |
| `specs/bench-fix.json` | Worked spec for the `bench` pack, workflow `bench-fix`, and task `fix-add-bug` |
| `specs/bench-fix-wait.json` | Same task and workflow with an instruction that calls `awf_run` with `wait: true` |
| `specs/review-gap.json` | Direct fix and `bench-fix` run against the `review-gap` task |
| `specs/review-gap-review.json` | `bench-review-gap` workflow that starts from a partial fix which misses the ticket criteria |
| `.gitignore` | Ignores generated runs under `runs/` |

## Quality axes

The bench measures four qualities of a candidate workflow.

1. **Coherence.** The pieces fit together. The manifest names the pack and lists the workflow. The workflow YAML and its state graph validate, and the dry-run plan contains every step command. Required inputs are present in the spec, and `awf run --dry-run` accepts the inputs. Every `prompt_file` resolves to an existing file. `{{.inputs.<name>}}` references match declared inputs or spec inputs. The derived image lists the pack and workflow. The task has a `docker_image` line, so the bench replaces it instead of building a task image. The generated Harbor jobs pass `--print-config` and `--dry-run`.
2. **Constancy.** Repeated runs agree. The report shows pass outcome counts, reward counts, workflow status distribution, exit codes, state statuses, review verdicts and rounds, plus token and wall time spread. It flags runs where `workflowInvoked` is false.
3. **Consumption.** The workflow uses resources. The report shows input, output, and cache tokens and wall time per arm, with totals, means, minimums, maximums, and standard deviation. Input tokens count all sessions in the trial `opencode.db` (the parent session plus the AWF worker session) and include cache reads. Harbor `agent_result` counts only the main session, so the bench keeps it as `reportedTokens` in JSON and does not use it for comparisons. Workflow concurrency is not measured.
4. **Usefulness.** The workflow improves on the control. When the control arm exists, the report shows pass-rate delta, input token percent change, and wall time percent change. N is small, so the report never states that usefulness is proven. It also prints a "Why not useful yet" hint when no workflow ran or when every trial passes in both arms.

## Spec contract

A spec is one JSON object. Paths resolve relative to the repository root.

```json
{
  "name": "bench-fix",
  "pack": "harness/bench/harbor/bench-pack",
  "workflow": "bench-fix",
  "inputs": { "dir": "/app", "model": "opencode-go/deepseek-v4.1-flash" },
  "task": "harness/bench/harbor/suite/tasks/fix-add-bug",
  "skills": [],
  "instruction": null,
  "control": true
}
```

| Field | Required | Meaning |
| --- | --- | --- |
| `name` | yes | Report title and job name prefix |
| `pack` | yes | Workflow pack directory that holds `manifest.yaml` |
| `workflow` | yes | Workflow name listed in the pack manifest |
| `inputs` | yes | Workflow inputs passed as `--input key=value` during dry-run |
| `task` | yes | Harbor task directory with `task.toml`, `instruction.md`, `environment/`, and `tests/` |
| `skills` | no | Skill paths for the Harbor job, relative to the repo root or absolute |
| `instruction` | no | String that replaces the copied task `instruction.md`; `null` keeps the task file |
| `control` | no | `true` by default; adds a control arm with the base image and the `awf` plugin disabled |

The task must have a `docker_image` line in `task.toml`. The bench replaces that line with the derived image for the workflow arm and with `opencode-harness:local` for the control arm. The bench fails when the line is missing and does not build the task Dockerfile.

The task instruction must keep the parent `opencode run` session alive until the workflow ends. Give it one of two forms:

- Call `awf_run` with `wait: true`. The tool call blocks until the workflow ends and returns its final status in the tool result. The wait is capped by the plugin `waitTimeoutMs` option (30 minutes by default). Use this form in headless and benchmark runs.
- Call `awf_run` with the workflow name, then loop `awf_follow` until the status is `completed` or `failed`. This was the only workable form before `wait`; each poll costs another parent model request.

Without one of these forms the parent session can end and cancel the workflow. Without the instruction, the workflow invocation rate is zero. The bench warns when the effective instruction omits `awf_run`, `awf_follow` or `wait`, or the workflow name.

`bench-fix-wait.json` uses `wait: true`. On one run of `fix-add-bug` with `bench-fix`, the workflow arm stayed at 1/1 pass and moved from 132 585 to 37 399 parent input tokens (including cache read) and from 246 625 to 149 439 all-session input tokens. The worker stayed near 114 000 tokens because the parent savings come from removing the `awf_follow` turns. With the final worker profile (`workerDeny` list, default `workerSession: "run"`), a two-run mean was 129 892 all-session input tokens: 62 891 parent and 67 001 worker; the first worker request dropped from 7 089 to 5 573 or 5 609 tokens. Parent variance dominates that small task, so use the long-suite table in the Harbor README for totals.

The plugin sets `AWF_MCP_PROXY_NO_PURGE=1` for the `awf` child process. Without it, AWF runs `opencode mcp list` against the state directory. OpenCode then boots a second location, reloads plugins and interrupts a blocked `awf_run` call.

## CLI

```bash
node harness/bench/workflows/bench.mjs --spec <spec.json> [--runs N] [--model MODEL] [--run-dir DIR] [--prepare-only] [--no-control] [--keep]
node harness/bench/workflows/bench.mjs --report-only <runDir>
```

| Option | Meaning |
| --- | --- |
| `--spec <file>` | Spec JSON. Required unless you pass `--report-only` or `--help` |
| `--runs N` | Samples per arm. Default 1 |
| `--model MODEL` | Overrides the job model and the workflow `model` input when the spec or workflow has one |
| `--run-dir DIR` | Output directory. Default `harness/bench/workflows/runs/<name>-<timestamp>` |
| `--prepare-only` | Stops after preflight, image build, task copies, job generation, `--print-config`, and `--dry-run`. Exits 0. No model call |
| `--no-control` | Skips the control arm even when the spec enables it |
| `--keep` | Keeps the temporary Docker build context |
| `--report-only <dir>` | Rebuilds `report.json` and `report.md` from existing job results. No model call and no API key |
| `--help` | Prints usage and exits 0 |

`--prepare-only` never needs a real API key. It sets `OPENCODE_API_KEY=placeholder` for the Harbor validation calls when the variable is missing. A real run requires `OPENCODE_API_KEY` in the process environment. The bench passes the process environment to Harbor and redacts the key from saved logs.

The derived image is `opencode-harness-wf:<short-hash>` from `opencode-harness:local`. The hash covers the base image ID, the pack contents, the pack name, the workflow name, and the generated Dockerfile. The bench reuses an existing image with the same hash. The image copies the pack to `/opt/awf/workflow-packs/<packName>`, `/app/.awf/workflow-packs/<packName>`, and `/root/.local/share/awf/workflow-packs/<packName>`. The image build verifies `awf workflow list --format json` and validates the pack workflows before the build finishes.

The bench runs the workflow arm and then the control arm one at a time. On a nonzero Harbor exit it still reads the trial files that exist and writes the report.

## Reports

A real run writes `report.json` and `report.md` in the run directory and prints a concise summary.

- `report.json` holds per-arm runs, pass count and rate, reward counts, failures, token statistics, wall time statistics, exception count, workflow events, state statuses, review verdicts and rounds, consistency spreads, consumption totals, usefulness deltas, warnings, hints, and per-trial rows.
- `report.md` presents the same results as tables and short lists.

The workflow section reads `agent/harness-metrics.jsonl` for `opencode-awf` `run` and `step` events. It reads state files under `agent/opencode-v2/xdg-data/awf/states/*.json`. It reads review files under `agent/awf-state/<workflow>/review.verdict` and `round`, with a fallback under `logs/agent/awf-state/<workflow>/`. These are the Harbor copies of `/logs/agent`.

Token counting reads `agent/opencode-v2/xdg-data/opencode/opencode.db` and queries `session_v2` for every session. Input tokens are `tokens_input + tokens_cache_read` summed across all sessions, so the AWF worker session is included. The main session is matched from `agent/trajectory.json` `session_id`, then from the `opencode-awf` run event `sessionID`, then by the largest session when neither matches. `sessions` is the session count and `workerSessions` is `max(0, sessions - 1)`. Each trial records `tokenSource` as `opencode_db` or `harbor`. The bench copies the database and its `-wal` and `-shm` sidecars to a temporary directory before opening it read-only, so the saved trial files stay untouched. When the database is missing or unreadable, the bench falls back to Harbor `agent_result` totals and sets `tokenSource` to `harbor`. Harbor values remain available as `reportedTokens` in `report.json` for compatibility and are kept out of usefulness comparisons.

## Review-gap experiment

The `review-gap` task at `harness/bench/harbor/suite/tasks-review/review-gap` has a ticket with five slugify acceptance criteria. Its visible tests cover only basic ASCII slugs and trimming. The partial fix in `harness/bench/harbor/review-gap-pack/prompts/slug-partial.mjs` passes the visible tests and fails the hidden tests for accented letters, special Latin transliteration, non-Latin scripts and non-string input. Run it locally with the hidden test copy to see `node --test` exit 1.

The `bench-review-gap` workflow starts by applying that partial patch, then runs the review step. On 2026-12-20 with `opencode-go/deepseek-v4.1-flash`:

- The workflow completed with reward `1.0`, 5 agent steps, 2 failed review rounds followed by a passing round, all-session input `319 240` tokens (parent `68 133`, worker `251 107`).
- Review round 1 found the missing accent handling and transliteration map, and sent the fixer back. The fixer added them.
- Review round 2 found a regression in that fix: removing all non-ASCII characters turned non-breaking spaces and em dashes into no separator (`Hello—World` became `helloworld`). It sent the fixer back again.
- Review round 3 passed. The partial patch alone would have received reward `0` because the hidden tests fail.

The direct control on the same task passed with both `opencode-go/deepseek-v4.1-flash` and `opencode-go/glm-5.3-flash` (1/1 each), so this experiment proves the review loop recovers a faulty or incomplete fix, not that every model needs it.

```bash
node harness/bench/workflows/bench.mjs --spec harness/bench/workflows/specs/review-gap-review.json --runs 1
```

## Suggested workflows from gap records

`suggestions.mjs` reads AWF gap records and shows signatures that no workflow caught. It imports `summarizeGaps` and `suggestedWorkflow` from `plugins/opencode-awf/lib/gaps.js` and does not change that module.

```bash
node harness/bench/workflows/suggestions.mjs [--gaps PATH] [--pack DIR] [--specs DIR] [--json]
```

The default gaps path is `$HOME/.local/share/opencode/awf/gaps.jsonl`. `suggestedWorkflow()` maps each uncovered signature to a workflow name. For example, `github:pr-create` maps to `create-pr` and `deps:update` maps to `update-dependencies`.

With `--pack`, the script checks whether the manifest or a workflow file defines each suggested name. With `--specs`, it checks whether `<specs>/<suggested>.json` exists. It also lists existing workflows that matched gap records. The script reports only; it never creates a workflow YAML or a spec file.

On the current machine the gaps file has two uncovered signatures: `github:pr-create` maps to `create-pr`, and `deps:update` maps to `update-dependencies`. The `bench` pack defines neither, and `specs/` has no spec for either.

To turn a suggestion into a testable candidate, add the workflow YAML and prompts to a pack, add its name to the manifest, write `specs/<suggested>.json`, and run `--prepare-only` first.

## Validation without a model call

Run these from the repository root. Every command must exit 0.

```bash
node --check harness/bench/workflows/bench.mjs
node --check harness/bench/workflows/suggestions.mjs
node harness/bench/workflows/bench.mjs --help
node harness/bench/workflows/suggestions.mjs --pack harness/bench/harbor/bench-pack --specs harness/bench/workflows/specs
node harness/bench/workflows/bench.mjs --spec harness/bench/workflows/specs/bench-fix.json --prepare-only --runs 1 --run-dir /tmp/opencode/awf-bench-prepare
node harness/bench/selftest.mjs
```

The `--prepare-only` command builds `opencode-harness-wf:<hash>` from `opencode-harness:local`, copies `fix-add-bug` to `/tmp/opencode/awf-bench-prepare/tasks/fix-add-bug/workflow` and `.../control`, writes one job YAML per arm, and validates both jobs with `--print-config` and `--dry-run`. It creates no Harbor job and makes no model call.

To rebuild a report from an existing run directory without a model call, point `--report-only` at it:

```bash
node harness/bench/workflows/bench.mjs --report-only /tmp/opencode/awf-bench-real
```

The base image must exist before you run the bench. Build the harness images with `./harness/bench/harbor/build.sh` when they are missing.

## Limitations

- N is small. One or a few runs per arm cannot prove usefulness. Increase `--runs` and use harder tasks before drawing conclusions.
- A workflow only helps when the model invokes it. The task instruction must name the workflow and ask for `awf_run` with `wait: true` (or an `awf_follow` loop). Check the `workflowInvoked` flag in the report.
- Each new pack content hash builds a derived Docker image. The first build costs time and disk space. Repeat runs with the same pack reuse the cached image.
- `awf validate <path>` fails on AWF 0.13.1 because the positional argument is a workflow name, not a path. The bench tries that form and falls back to `awf validate --dir` on a single-file temporary directory.
- `awf validate` has no JSON output mode on AWF 0.13.1. The bench captures its text output on success and failure.
- `awf validate --pack <name>` reports the pack missing inside the derived image even when `awf workflow list` shows it. The image build falls back to `awf validate --dir` on the installed pack workflows.
- `run-harbor.sh` handles hosts where the Docker Desktop `docker start` call hangs. The bench calls that script for Harbor commands. `docker build` still uses the host Docker directly.
- Workflow concurrency is not measured.
- Harbor trial file layout can change between Harbor versions. Missing files are reported as none rather than failing the report.
- The control arm uses `opencode-harness:local` and disables the `awf` plugin, so the candidate pack is absent.
- Token totals come from the trial `opencode.db`. If the database is missing or unreadable, the report falls back to Harbor `agent_result` and marks `tokenSource` as `harbor`, which counts only the main session.
- When the parent session ID cannot be matched, the largest session is treated as main. The JSON `sessionsDetail` and `sessionTitles` show which session was chosen.
- Harbor `agent_result` tokens count only the main session. The report keeps them as `reportedTokens` but uses all-session `opencode.db` input tokens for `inputTokenPercentChange` and consumption comparisons.

## Add a workflow spec or task

1. Create the workflow YAML and prompts in a pack directory and list the workflow in `manifest.yaml`.
2. Copy `specs/bench-fix.json` to `specs/<name>.json` and set `name`, `pack`, `workflow`, `inputs`, and `task`.
3. Give every required workflow input a value in `inputs`.
4. Choose a prebuilt-image task with `docker_image` in `task.toml`, or write an `instruction` string in the spec.
5. Run `--prepare-only` and fix every preflight error.
6. Set `OPENCODE_API_KEY` and run the spec without `--prepare-only`.

Next:

```bash
node harness/bench/workflows/bench.mjs --spec harness/bench/workflows/specs/bench-fix.json --prepare-only --runs 1 --run-dir /tmp/opencode/awf-bench-prepare
export OPENCODE_API_KEY=...
node harness/bench/workflows/bench.mjs --spec harness/bench/workflows/specs/bench-fix.json --runs 1
```
