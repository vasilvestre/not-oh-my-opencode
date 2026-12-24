# Public suites

The local suites in `../suite/` use tasks written for this harness, and plain OpenCode passes all of them. They can show what the harness costs, never what it is worth. The public suites run a fixed subset of a public benchmark, Terminal-Bench 2.1, on plain OpenCode and on the harness, so anyone can rerun the numbers.

| Arm | What runs |
| --- | --- |
| `bare` | OpenCode alone: no plugin, no skill, no mount |
| `harness-<version>` | Every harness plugin and skill of that version, AWF disabled |
| `harness-no-plain-style-<version>` | The `harness` arm without plain-style, its largest fixed prompt cost |
| `harness-no-hint-<version>` | The `harness` arm without shell-guard's system prompt hint |

`harness` against `bare` measures the plugins and skills. `harness-no-plain-style` against `harness` (`report.mjs --baseline harness`) prices plain-style, and `harness-no-hint` against `harness` shows whether shell-guard's hint prevents refused shell reads. `run.mjs --arms` picks the arms of a run. All arms use the same model, the same pinned OpenCode version (Harbor installs it into the task container) and the same permissions. OpenCode's `websearch` and `webfetch` tools are denied in every arm: in a headless run their approval request cannot be answered and ends the run in an error, and a search could find published solutions. Shell access to the network stays as the task allows.

AWF stays off in every arm. It is a workflow runner, and no workflow of its packs fits these tasks. The [pull request bench](../pr-bench/README.md) measures it on work it has a workflow for. Records made before this change can still show a `harness-awf` arm, which forced each task through the `bench-task` workflow.

## Harness versions

Every arm but `bare` runs one version of the harness, and its name ends with that version: `harness-0.2.6`, `harness-no-hint-0.2.6`. The version is the one in `harness/package.json` (`@vasilvestre/opencode-harness`). `suites.json` lists the versions to compare under `harnessVersions`, oldest first:

- `main` runs `bare`, then `harness` for every listed version, so an older and a newer harness compare inside one run, task by task. `report.mjs --baseline harness-0.2.5` puts the newer version against the older.
- `smoke` and `ablation` run the newest version.

Each version is a bench image, `opencode-harness-bench:<version>`, plus a copy of its skills in `../.skills/<version>/` (Harbor injects skills from a host path, so the copy keeps each version on its own skills). `build.sh` labels the image with the harness version, the commit and a hash of everything it contains, tags it with the version and copies its skills. It refuses to reuse a version tag for a different content: bump the version in `harness/package.json` before benchmarking a change, or set `ALLOW_RETAG=1` to replace it on purpose.

`run.mjs` checks that every version's image and skills copy exist, and records each image's ID, commit and content hash in `run.json`. A resumed run refuses to continue on a changed image. The report prints the versions it covers, and the leaderboard shows the harness commit of each versioned arm.

To adopt an image built before version tags, tag it and copy its skills:

```bash
docker tag opencode-harness-bench:local opencode-harness-bench:0.2.5
harness/bench/harbor/snapshot-skills.sh opencode-harness-bench:0.2.5 0.2.5
```

## Two pools

`tb21` holds 26 quicker tasks. On the first calibration sample plain OpenCode passed 24 of them, so it can show little quality difference; its always-passing tasks still measure what the harness costs in tokens. `tb21-hard` holds 24 harder tasks from the same snapshot, picked for headroom. Calibrate both, and freeze from each the tasks plain OpenCode passes only sometimes.

## How the harness reaches a task image

Each public task brings its own image. The harness arms mount the harness from the bench image, read-only, with Docker image mounts:

| From `opencode-harness-bench:<version>` | To |
| --- | --- |
| `/opt/opencode-harness` | `/opt/opencode-harness` |
| `/opt/awf` | `/opt/awf` |
| `/opt/opencode-dots` | `/opt/opencode-dots` |
| `/opt/harness-bin` (`awf`, `rtk`, `rg`, `gh`) | `/usr/local/sbin` |

`/usr/local/sbin` is on root's `PATH` and empty in the task images, so the tools arrive without changing the task's environment. `check-images.sh` verifies this for every task, and that the tools run against each image's libc. Image mounts (`--mount type=image` with `image-subpath`) need a recent Docker Engine and Compose; `check-images.sh` fails early on a host without them.

Every arm, `bare` included, also mounts `uv` and `uvx` 0.9.5 from `ghcr.io/astral-sh/uv`, so the tests find `uvx` even when its download fails. The agent sees them too.

Harbor installs Node and OpenCode at the start of a trial: three minutes, 750 MB, and whatever package versions the mirrors serve that day. `ready-images.mjs` runs that same install once per task and keeps the image as `opencode-bench-ready/<task image>`; `ready-images.yaml` starts the trials from it, and Harbor skips its own install. `run.mjs` builds the missing ones, and records the image IDs in `run.json`. Each takes 2 to 3 GB.

Do not mount Node and OpenCode instead: Harbor would then also skip its `apt-get install npm`, which brings Python, gcc, make and git to images that lack them, and the tasks get harder. A prepared image has them: on the ten short tasks its packages, files and environment were compared with a real Harbor install. Do not rebuild the images between two runs you want to compare.

`litellm-hosts.yaml` gives each container two DNS servers, so one lost reply does not fail a download. The tests still download Python and their packages.

## The protocol

1. **Build** the images: `./harness/bench/harbor/build.sh`.
2. **Check** every task image, no model call: `./harness/bench/harbor/public/check-images.sh tb21`. Drop a failing task from the pool before going on.
3. **Smoke** one task on every arm, to see the harness load: `node harness/bench/harbor/public/run.mjs tb21 smoke`. Read `agent/harness-metrics.jsonl` in the trials.
4. **Calibrate** on plain OpenCode, 3 samples per pool task: `node harness/bench/harbor/public/run.mjs tb21 calibrate`.
5. **Freeze** the subset: `node harness/bench/harbor/public/calibrate.mjs tb21-hard harness/bench/harbor/jobs/public/<run-id> --write`. The default `cost` mode keeps every task except those whose median input exceeds `--max-input` (4M tokens), and prints the main run's token budget. `--mode headroom` keeps only the tasks plain OpenCode passes sometimes, the only ones that can show a pass-rate gain; it needs at least 8 of them. Commit `suites.json` and `jobs/`. After that, leave the frozen list alone: a new list cannot be compared with earlier records.
6. **Measure** the frozen subset on `bare` and `harness`, `samples` per task and arm (3 on `tb21-hard`): `node harness/bench/harbor/public/run.mjs tb21-hard main`.
   To follow a run, start `node harness/bench/harbor/public/live.mjs` and open <http://127.0.0.1:8790/>. It lists every run on this machine, shows the outcome of each trial so far and what each agent is doing, and refreshes every 5 seconds. It only reads, it listens on 127.0.0.1, and it is never published. Each run shows the peak context, agent time and tokens of every trial and task. Add `--price <model>:in=<usd>,cache=<usd>,out=<usd>`, once per model, to see the cost. A run in progress gets no verdict: half a run says nothing about an arm. When it ends, its analysis page shows what `report.mjs` computes, and `effects.mjs` for a factorial run.
6b. **Ablate** on the short frozen tasks listed under `ablation` in `suites.json`: `harness`, `harness-no-hint` and `harness-no-plain-style`, `ablationSamples` each: `node harness/bench/harbor/public/run.mjs tb21-hard ablation`, then `report.mjs … --baseline harness`. A fixed prompt difference shows with few trials on short tasks, so the ablation stays cheap.
7. **Report**: `node harness/bench/harbor/public/report.mjs harness/bench/harbor/jobs/public/<run-id> --price in=<usd>,cache=<usd>,out=<usd> --record`. Commit `results/history.jsonl`, then `node harness/bench/harbor/public/leaderboard.mjs` shows every recorded run.

Each sample runs every arm once, in a shuffled order, so a provider slowdown during the run spreads over the arms. A run stopped halfway resumes with the same `--run-id`: finished jobs are skipped and the order is kept. `--print` lists the Harbor commands without running them. By default jobs run one after another with `concurrentTrials` trials in flight. `--job-concurrency N` runs up to N jobs at once and splits `concurrentTrials` across them (for example, `4` gives 4 jobs × 3 trials for 12 total), so the total container budget stays fixed while per-job tails overlap.

## What the public suites can prove

On both pools plain OpenCode with the default model passed about 88% of the tasks on the first sample, and a check of every trial found no download of a published solution. A harness cannot show a pass-rate gain where nearly everything already passes. Two claims stay measurable:

- **The harness does not lower the pass rate.** The report's verdict is **not worse** when the paired 95% interval of the pass-rate change stays above −10 points (`--margin`).
- **What the harness changes in tokens per solved task.** Paired task by task, this converges with far fewer trials than a pass rate.

A pass-rate gain needs `--mode headroom` and a model that fails more often.

## Reading the report

The **Verdict** section comes right after the scoreboard: for each arm against the baseline, the pass-rate change, the non-inferiority verdict and the tokens-per-solve ratio, each with its 95% interval.

The report opens with a **scoreboard**: one row per arm, ranked by score. The score is the share of scored trials the hidden tests accept, the same measure as the Terminal-Bench leaderboard, but on this subset only, so it ranks the arms against each other and cannot be compared with the public leaderboard. Each row also shows the peak context (the largest prompt one request sent, fresh input plus cache), input and output tokens per trial, tokens per solved task, cost when `--price` is set, and agent time.

**Fixed prompt cost** compares the first request of each arm's trials: the system prompt, tools, skills and task, sent before any work. Its growth over `bare` is what the harness adds to every request. It barely varies between trials, so the smoke run already measures it; use it to price each plugin and skill before the pass rates say whether they earn it.

**Plugin activity** counts each plugin's events per trial from `harness-metrics.jsonl`: blocks, refusals, rewrites, resumes. The fixed prompt explains only part of the harness's input growth; the rest comes from the extra requests these events cause. The local `tasks/overhead.mjs` already prices each plugin's and skill's fixed prompt one by one, so the public suites do not repeat that ablation.

`leaderboard.mjs` builds the same table from every record in `results/history.jsonl`, one section per suite and subset, so models, OpenCode versions and harness commits rank side by side over time. `--latest` keeps the newest record per model, OpenCode version and arm.

`node site/build.mjs` turns the same history into pages under `site/dist/bench/`: the leaderboard with its verdicts, one page per record, the evolution by harness version, the method, and the AWF page, which reads the pull request bench's own history. They publish with the GitHub Pages site once `results/history.jsonl` is committed. A record made before `perTask` existed renders without its task grid.

The pages and the `leaderboard.mjs` tables are written in [Blood](https://github.com/anomalyco/blood) and compiled to `board/board.wasm`, which runs in Node and in the browser. The module is committed, so nobody needs the compiler to build the site. After a change to `board/*.blood`, run `board/build.sh` with Blood 0.0.20 and clang on the `PATH`, then commit `board.wasm` and `board.sum`: `board.test.mjs` fails when they do not match the sources.

- **Pass rate** counts scored trials: passes, failures, agent timeouts and agent errors. A timed-out trial still passes when the verifier accepts its state.
- **Provider** failures (rate limits, overload, network) and **infrastructure** failures (image pull, container start) are dropped from every rate whatever their reward, and counted per arm. Harbor wraps some of them in `NonZeroAgentExitCodeError`: a proxy answering 502, a provider that never sends response headers (`provider.transport`), a Node install that fails before the agent starts. The report reads the exception message and OpenCode's own error events, never tool output, and counts those as provider or infrastructure failures too. An agent timeout whose last event is a retry of a provider error counts as a provider failure as well, passed or not: the clock ran out on the provider. A trial that recovered from a retry and then timed out stays an agent timeout. A zero whose tests never ran, because the verifier could not download `uv`, counts as an infrastructure failure: only a new trial can give its result. An arm that sends more requests may hit more rate limits: watch that column.
- **Pass rate change** pairs each arm with `bare` task by task, so every task weighs the same. The 95% interval resamples tasks, then trials inside each task. An interval that crosses 0 is not a measured difference.
- **AWF**, on older runs only, shows in how many trials the workflow started and in how many at least one agent step completed. A trial with a start and no completed step was solved by the parent agent and does not measure AWF.
- **Input tokens** include cache reads, from every session in the trial's `opencode.db`: the parent and any subagent. **Input per pass** is the total input divided by the passes: what one solved task costs.
- **Cost** needs `--price`. Cache reads are priced apart because they are most of the input.

## Another model

`run.mjs … --model provider/model` runs any subset on another model than `suites.json`'s, for example a free one. The run keeps its own copy of each job under `<run-dir>/configs/`, with that model, and `run.json` records it. A resumed run keeps its model and refuses another. Reports and the leaderboard show the model, so each model forms its own series. A weaker model also leaves more room for the harness to raise the pass rate. Recalibrate first: the frozen list was picked for the default model.

## Sharing the machine between runs

Inside one run, `--job-concurrency N` runs N jobs at once and splits `concurrentTrials` between them. Two runs started side by side, say one model each, still add up. `--slots N` instead takes places from a pool of N shared by every run started with `--slots` on the machine: each place runs one job, one trial at a time, so N trials run in total whichever run they belong to, and a run that ends hands its places to the others. Lock files under `jobs/public/.slots/` hold the places; one whose process died is reclaimed, and the places are freed on exit or Ctrl-C.

```bash
node harness/bench/harbor/public/run.mjs tb21-hard main --model litellm/muse-ember-1.1 --tasks ablation --slots 4 --run-id muse-038-short &
node harness/bench/harbor/public/run.mjs tb21-hard main --model litellm/deepseek-flash --tasks ablation --slots 4 --run-id deepseek-038-short &
```

## Part of the tasks

`run.mjs … --tasks ablation` runs a subset on the suite's 10 short tasks instead of the whole frozen list, and `--tasks a,b,c` on the tasks named. It costs a fraction of a full run and suits what converges with few tasks: cost and tokens per solve, agent time, a weak model. A pass-rate verdict needs the whole frozen list. `run.json` records the task set, a resumed run refuses another one, and reports file the run as its own series, for example `main (ablation)`, so the leaderboard never ranks it with full runs.

## Finding the lightest harness that keeps the score

Two tools find which instructions, skills and plugins earn their place.

**Skills loaded.** The report counts, per arm, which skills the agent loaded, in what share of trials, and how often those trials passed. A skill's description sits in every request (about 60 tokens); its body enters the context only when the agent loads it (up to several thousand tokens). A skill never loaded costs its description for nothing; one loaded often on tasks it does not help costs its whole body. It needs no extra run: it reads the trials already there.

**The factorial subset.** Instructions cost their full text in every request, so the question there is whether to keep them. `factorial` runs 16 configurations of the newest harness version on the `ablation` tasks, each switching on or off seven parts in a 2^(7-3) fractional factorial design:

| Switch | What it turns on or off |
| --- | --- |
| `plain` | the plain-style plugin |
| `hygiene`, `routing`, `measuring` | each default instruction |
| `hint` | shell-guard's read and edit hint |
| `skills` | the harness's skills |
| `agents` | the agents plugin and its subagents |

Each switch is on in 8 configurations and off in the other 8, with the other switches balanced across both halves, and no switch's effect is confounded with another switch or with a two-switch interaction (resolution IV). Sixteen runs thus measure all seven effects at once, where one-at-a-time ablation would need more runs for less precision. AWF stays off in every configuration, and Harbor injects no skill: the harness installs its own, so the factorial needs harness 0.3.0 or later.

```bash
node harness/bench/harbor/public/run.mjs tb21-hard factorial --run-id tb21-hard-factorial-1
node harness/bench/harbor/public/effects.mjs harness/bench/harbor/jobs/public/tb21-hard-factorial-1 --price in=<usd>,cache=<usd>,out=<usd>
```

`effects.mjs` reports, per switch, what turning it on adds to the first request, its ratio on input and cost per trial, and its change in pass rate, each with a 95% interval from resampling tasks, then trials. A switch that costs more with no score gain is a candidate to drop. Costs show with these sizes; only large score effects do, so check the lighter configuration on the frozen list with `main` before adopting it. `factorialSamples` in `suites.json` sets the samples per configuration (2 by default); with 10 short tasks that is 320 trials, about 100M tokens.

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
| `make-jobs.mjs` | Writes `jobs/*.json` for smoke (every arm on the newest version), calibrate (`bare`), main (`bare`, then `harness` per version) and ablation; `--check` fails on drift |
| `jobs/` | Generated Harbor job files, one per suite, subset and arm |
| `check-images.sh` | Checks the bundle mount and its tools in every task image, no model call |
| `run.mjs` | Runs a subset with interleaved arms |
| `calibrate.mjs` | Picks the frozen subset from a calibration run |
| `report.mjs` | Scoreboard, verdict, cost drivers, skills loaded, plugin activity; `--record` appends to the history |
| `effects.mjs` | Each harness switch's effect from a factorial run |
| `leaderboard.mjs` | Ranks every recorded run and arm from the history |
| `board.mjs` | Reads the history, attaches the verdicts, calls `board.wasm`; used by `leaderboard.mjs` and `site/build.mjs` |
| `board/` | Blood sources, `board.wasm`, and the pages' script and style |
| `board.test.mjs` | Checks the tables and pages on synthetic records |
| `live.mjs` | Local pages that follow the runs of this machine |
| `ready-images.mjs`, `Dockerfile.ready`, `ready-images.yaml` | Task images with the agent already installed |
| `live.test.mjs` | Checks the live pages on a synthetic run |
| `lib.mjs` | Trial parsing and statistics |
| `selftest.mjs` | Checks the tooling on synthetic trials |
| `results/history.jsonl` | One line per recorded report |
