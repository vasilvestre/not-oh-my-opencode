# harness/bench/harbor

## OVERVIEW

Builds Docker images carrying the local OpenCode harness, then runs Harbor suites and trials against them.

## STRUCTURE

```text
Dockerfile, Dockerfile.bench    base image and derived bench image
build.sh, build-bench.sh        stage .build-context/ and build both images
verify-image.sh, verify-suite.sh  deterministic checks, no model call
run-harbor.sh, docker-shim/     Harbor launcher and hang workaround
sync-control.mjs                generates every *-noawf control suite
job-smoke.yaml, tasks/smoke/    smoke job and its task
suite/                          AWF suites, generated controls, job YAMLs
bench-pack/, review-gap-pack/   AWF workflow packs
public/                         Terminal-Bench 2.1 public suites
```

## WHERE TO LOOK

| Path | Role |
| --- | --- |
| `Dockerfile` | Builds `opencode-harness:local` |
| `Dockerfile.bench` | Builds `opencode-harness-bench:local` from the base plus `bench-pack/` |
| `build.sh` | Stages `.build-context/`, builds the base image, calls `build-bench.sh` |
| `verify-image.sh` | Checks the base image without a model call |
| `verify-suite.sh` | Checks the derived image and the easy suite fixtures without a model call |
| `run-harbor.sh` | Runs Harbor; prepends `docker-shim/` when `docker start` hangs |
| `sync-control.mjs` | Rewrites each `*-noawf` suite from its AWF suite; `--check` fails on drift |
| `job-smoke.yaml` | One-trial smoke job against `tasks/smoke/` |
| `suite/` | `tasks`, `tasks-hard`, `tasks-long`, `tasks-review`, generated `-noawf` copies, job YAMLs |
| `bench-pack/`, `review-gap-pack/` | AWF workflow packs |
| `public/` | Terminal-Bench 2.1 public suites; see `public/README.md` |
| `public/run.mjs`, `calibrate.mjs`, `report.mjs`, `effects.mjs`, `leaderboard.mjs`, `lib.mjs` | Public suite run, freeze, report, factorial effects, ranking, shared parsing |
| `public/suites.json` | Source for `jobs/*.json` via `make-jobs.mjs` |
| `public/selftest.mjs` | Checks the public tooling on synthetic trials |
| `public/results/history.jsonl` | One line per recorded report |
| `public/board.mjs`, `public/board/` | Benchmark pages and leaderboard tables, in Blood, compiled to `board.wasm` |
| `public/live.mjs` | Local pages that follow runs in progress; read only, never published |

## CONVENTIONS

- Run `./harness/bench/harbor/build.sh` to build both images, then `./harness/bench/harbor/verify-image.sh` to verify the base image.
- Install Docker, the Harbor CLI (0.30.0 tested), and `rsync` on the host.
- Provide the host tools under `$HOME`: `awf`, `rtk`, `gh`, the workflow packs, and `opencode-dots`. `build.sh` accepts path overrides.
- The build copies no `.env` and fails if the staged context holds one.
- Harbor smoke and suite runs need `OPENCODE_API_KEY`. `--prepare-only`, `--dry-run`, and `--print-config` need only a placeholder.
- After you start `public/run.mjs`, start `node harness/bench/harbor/public/live.mjs` in the background, unless it already answers on port 8790. Give the user `http://127.0.0.1:8790/run/<run-id>`.
- Edit an AWF suite, then run `node harness/bench/harbor/sync-control.mjs` to regenerate its `*-noawf` copy.
- Edit `public/suites.json`, then run `node harness/bench/harbor/public/make-jobs.mjs` to rewrite `public/jobs/*.json`.
- Run these CI checks before you commit: `node harness/bench/harbor/sync-control.mjs --check`, `node harness/bench/harbor/public/make-jobs.mjs --check`, `node harness/bench/harbor/public/selftest.mjs`.
- Edit `public/board/*.blood`, then run `public/board/build.sh` and commit `board.wasm` and `board.sum` with the source. `public/board.test.mjs` fails when they differ.
- Git ignores `.build-context/` and the harbor `jobs/` directory. Run artifacts belong there, never in Git.

## ANTI-PATTERNS

- **A made-up record in `public/results/history.jsonl`.** The site publishes it. Tests build their own synthetic records.
- **Hand-editing a `*-noawf` suite.** Edit the AWF suite and run `sync-control.mjs`. The two arms may differ only in the `docker_image` line.
- **Hand-editing `public/jobs/*.json`.** Edit `public/suites.json` and run `make-jobs.mjs`. CI fails on drift.
- **Committing `.build-context/` or harbor `jobs/`.** Both hold build context and run artifacts, and both stay ignored.
- **Staging a `.env` file.** `build.sh` fails when the build context holds one.
- **Expecting `verify-image.sh`, `verify-suite.sh` or `public/selftest.mjs` to call a model.** They run offline; Harbor trials need `OPENCODE_API_KEY`.
- **Copying root or bench README prose here.** Link the README instead.
