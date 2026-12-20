# Public suites

The local suites in `../suite/` use tasks written for this harness, and plain OpenCode passes all of them. They can show what the harness costs, never what it is worth. The public suites run a fixed subset of a public benchmark, Terminal-Bench 2.1, on three arms, so anyone can rerun the numbers.

| Arm | What runs |
| --- | --- |
| `bare` | OpenCode alone: no plugin, no skill, no mount |
| `harness` | Every harness plugin and the 8 skills, AWF disabled |
| `harness-awf` | The full harness, and the task routed through the `bench-task` workflow |
| `harness-no-plain-style` | The `harness` arm without plain-style, its largest fixed prompt cost |
| `harness-no-hint` | The `harness` arm without shell-guard's system prompt hint |

`harness` against `bare` measures the plugins and skills. `harness-awf` against `harness` measures AWF alone. `harness-no-plain-style` against `harness` (`report.mjs --baseline harness`) prices plain-style, and `harness-no-hint` against `harness` shows whether shell-guard's hint prevents refused shell reads. `run.mjs --arms` picks the arms of a run, so this one stays optional on `main`. All three arms use the same model, the same pinned OpenCode version (Harbor installs it into the task container) and the same permissions. OpenCode's `websearch` and `webfetch` tools are denied in every arm: in a headless run their approval request cannot be answered and ends the run in an error, and a search could find published solutions. Shell access to the network stays as the task allows.

## Two pools

`tb21` holds 26 quicker tasks. On the first calibration sample plain OpenCode passed 24 of them, so it can show little quality difference; its always-passing tasks still measure what the harness costs in tokens. `tb21-hard` holds 24 harder tasks from the same snapshot, picked for headroom. Calibrate both, and freeze from each the tasks plain OpenCode passes only sometimes.

## How the harness reaches a task image

Each public task brings its own image. The harness arms mount the harness from the bench image, read-only, with Docker image mounts:

| From `opencode-harness-bench:local` | To |
| --- | --- |
| `/opt/opencode-harness` | `/opt/opencode-harness` |
| `/opt/awf` | `/opt/awf` |
| `/opt/opencode-dots` | `/opt/opencode-dots` |
| `/opt/harness-bin` (`awf`, `rtk`, `rg`, `gh`) | `/usr/local/sbin` |

`/usr/local/sbin` is on root's `PATH` and empty in the task images, so the tools arrive without changing the task's environment. `check-images.sh` verifies this for every task, and that the tools run against each image's libc. Image mounts (`--mount type=image` with `image-subpath`) need a recent Docker Engine and Compose; `check-images.sh` fails early on a host without them.

## The protocol

1. **Build** the images: `./harness/bench/harbor/build.sh`.
2. **Check** every task image, no model call: `./harness/bench/harbor/public/check-images.sh tb21`. Drop a failing task from the pool before going on.
3. **Smoke** one task on every arm, to see the harness load and the workflow run: `node harness/bench/harbor/public/run.mjs tb21 smoke`. Read `agent/harness-metrics.jsonl` and `agent/awf-state/` in the trials.
4. **Calibrate** on plain OpenCode, 3 samples per pool task: `node harness/bench/harbor/public/run.mjs tb21 calibrate`.
5. **Freeze** the tasks plain OpenCode passes only sometimes: `node harness/bench/harbor/public/calibrate.mjs tb21 harness/bench/harbor/jobs/public/<run-id> --write`. A task it always passes or always fails cannot show a quality difference. Commit `suites.json` and `jobs/`. After that, leave the frozen list alone: a new list cannot be compared with earlier records.
6. **Measure** the frozen subset, 5 samples per task and arm: `node harness/bench/harbor/public/run.mjs tb21 main`.
7. **Report**: `node harness/bench/harbor/public/report.mjs harness/bench/harbor/jobs/public/<run-id> --price in=<usd>,cache=<usd>,out=<usd> --record`. Commit `results/history.jsonl`, then `node harness/bench/harbor/public/leaderboard.mjs` shows every recorded run.

Each sample runs every arm once, in a shuffled order, so a provider slowdown during the run spreads over the arms. A run stopped halfway resumes with the same `--run-id`: finished jobs are skipped and the order is kept. `--print` lists the Harbor commands without running them.

## Reading the report

The report opens with a **scoreboard**: one row per arm, ranked by score. The score is the share of scored trials the hidden tests accept, the same measure as the Terminal-Bench leaderboard, but on this subset only, so it ranks the arms against each other and cannot be compared with the public leaderboard. Each row also shows the peak context (the largest prompt one request sent, fresh input plus cache), input and output tokens per trial, tokens per solved task, cost when `--price` is set, and agent time.

**Fixed prompt cost** compares the first request of each arm's trials: the system prompt, tools, skills and task, sent before any work. Its growth over `bare` is what the harness adds to every request. It barely varies between trials, so the smoke run already measures it; use it to price each plugin and skill before the pass rates say whether they earn it.

**Plugin activity** counts each plugin's events per trial from `harness-metrics.jsonl`: blocks, refusals, rewrites, resumes. The fixed prompt explains only part of the harness's input growth; the rest comes from the extra requests these events cause. The local `tasks/overhead.mjs` already prices each plugin's and skill's fixed prompt one by one, so the public suites do not repeat that ablation.

`leaderboard.mjs` builds the same table from every record in `results/history.jsonl`, one section per suite and subset, so models, OpenCode versions and harness commits rank side by side over time. `--latest` keeps the newest record per model, OpenCode version and arm.

- **Pass rate** counts scored trials: passes, failures, agent timeouts and agent errors. A timed-out trial still passes when the verifier accepts its state.
- **Provider** failures (rate limits, overload, network) and **infrastructure** failures (image pull, container start) are dropped from every rate whatever their reward, and counted per arm. An arm that sends more requests may hit more rate limits: watch that column.
- **Pass rate change** pairs each arm with `bare` task by task, so every task weighs the same. The 95% interval resamples tasks, then trials inside each task. An interval that crosses 0 is not a measured difference.
- **Input tokens** include cache reads, from every session in the trial's `opencode.db`: the parent and the AWF worker. **Input per pass** is the total input divided by the passes: what one solved task costs.
- **Cost** needs `--price`. Cache reads are priced apart because they are most of the input.

## Sizes that can show a difference

With 15 frozen tasks and 5 samples per arm, each arm has 75 trials. A pass-rate interval is then about ±11 points wide, and the paired interval somewhat narrower because the same tasks run on both arms. A harness gain smaller than about 10 points needs more tasks or more samples. Token ratios converge much faster than pass rates.

## Keeping it current

- `make-jobs.mjs` generates every job from `suites.json`; CI fails if a job file drifts.
- `selftest.mjs` checks the parser and the statistics on synthetic trials; CI runs it.
- Rerun `main` after a harness change, and `--record` the report. `results/history.jsonl` keeps each record with its commit, model and OpenCode version, so a regression shows against the previous line.
- Changing the model or the OpenCode version starts a new series: compare records only when both match.

## Files

| File | Purpose |
| --- | --- |
| `suites.json` | Model, OpenCode version, dataset pin, task pool, images, frozen subset, sample counts |
| `make-jobs.mjs` | Writes `jobs/*.json`; `--check` fails on drift |
| `jobs/` | Generated Harbor job files, one per suite, subset and arm |
| `check-images.sh` | Checks the bundle mount and validates the bench workflows in every task image, no model call |
| `run.mjs` | Runs a subset with interleaved arms |
| `calibrate.mjs` | Picks the frozen subset from a calibration run |
| `report.mjs` | Scoreboard, quality, cost and paired comparison; `--record` appends to the history |
| `leaderboard.mjs` | Ranks every recorded run and arm from the history |
| `lib.mjs` | Trial parsing and statistics |
| `selftest.mjs` | Checks the tooling on synthetic trials |
| `results/history.jsonl` | One line per recorded report |
