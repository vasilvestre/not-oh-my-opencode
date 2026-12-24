# PROJECT KNOWLEDGE BASE

**Generated:** 2026-12-21
**Commit:** 431b57a

## OVERVIEW

A showcase of OpenCode v2 bricks: 12 agents, 6 commands, 4 instruction files, 10 skills, 16 plugin submodules, and the `@vasilvestre/opencode-harness` package that mounts 15 of the plugins and registers the agents, commands, instructions and skills as one. `harness/bench/` holds a local A/B benchmark for the bricks. It holds what cannot ship as npm packages, links what can, and points at them.

## STRUCTURE

```
.
├── agents/            12 agents, Markdown plus YAML frontmatter
├── commands/          6 slash commands
├── instructions/      4 rule files, loaded through opencode.jsonc
├── skills/            10 skills, one directory each, installed by the skills.sh CLI
├── plugins/           16 Git submodules, one per plugin
├── apps/              companion submodules, not plugins
├── harness/           package @vasilvestre/opencode-harness, mounts 15 plugins
│   └── bench/         local A/B benchmark and Harbor Docker suites
├── site/              one generated page, published on GitHub Pages
├── install.mjs        links plugins or copies agents and commands into a config directory
├── check.mjs          repository checks
├── measure.mjs        reads plugin metrics JSONL and the opencode-lint report
├── showcase.mjs       syncs README counts and plugin tables from the repo
└── opencode.example.jsonc
```

## WHERE TO LOOK

| Task | Location | Notes |
| --- | --- | --- |
| Add or change an agent | `agents/*.md` | `description` and `mode` required, no `model` |
| Add a slash command | `commands/*.md` | Frontmatter: `description`, optional `agent` or `model` |
| Add or change a skill | `skills/<name>/SKILL.md` | `name` must equal the directory name |
| Add a rule every session reads | `instructions/*.md` | Then list it under `instructions` in the config |
| Read a folder's install steps | `*/README.md` | One per folder, linked from the root README |
| Maintain the root README | `commands/maintain-readme.md` | The `/maintain-readme` command |
| Sync README counts and tables | `showcase.mjs` | Rewrites counts, badge and plugin rows from the repo |
| Change what the installer does | `install.mjs` | Writes only inside the config directory |
| Change the harness package | `harness/index.js` | `registry` of 15 plugins; options `disabled`, `plugins`, `log`, `instructions`, `skills` |
| Run or extend the benchmark | `harness/bench/README.md` | Tasks in `tasks/`, fixtures in `fixtures/` |
| Compare a request with and without AWF | `harness/bench/harbor/pr-bench/README.md` | Local GitHub, squash and rebase scenarios |
| Build or run the Harbor suites | `harness/bench/harbor/README.md` | Docker image, generated `*-noawf` suites, public tooling |
| Change the public bench | `harness/bench/harbor/public/bench.json` | Model, arms, task lists; read by pearl |
| Change the benchmark pages | `harness/bench/harbor/public/board/` | Blood sources; rebuild `board.wasm` with `build.sh` |
| Follow a public benchmark run | `pearl view harness/bench/harbor/jobs/public` | Local pages on 127.0.0.1:8791 |
| Follow a pull request run, read an analysis | `harness/bench/harbor/public/live.mjs` | Local pages on 127.0.0.1:8790 |
| Change the published page | `site/build.mjs` | Generates it from this repository, no content of its own |
| Change a plugin | Its own repository | The submodule stays a submodule |
| See the commit style | `git log -n 5` | Conventional Commits, see Conventions below |

## CONVENTIONS

- Commits follow Conventional Commits: `feat:`, `fix:`, `docs:`, `chore:`. Every commit in the history does.
- Prose in `README.md`, `AGENTS.md`, and `commands/` is plain English, short lines, no em dashes. Code comments explain why, not what.
- An agent declares `mode: primary` or `mode: subagent`. Without `mode` OpenCode treats it as `primary`, so it cannot be delegated to.
- An agent declares only what it restricts: a `deny` for a tool it must not use, and an `allow` only to punch a hole in a broader `deny`. Never a catch-all `"*"` deny: it hides every tool added later.
- Use the OpenCode v2 tool name `subagent`. `check.mjs` rejects `task(`, `action: task`, `task_id`, `subagent_type`, `run_in_background` and `background_output`.
- Tests use `node:test` and `node:assert/strict`, one flat `test(...)` per behavior, in `*.test.mjs` beside the module. CI runs a plugin test only when its `package.json` has a `test` script.
- `README.md` counts and plugin tables belong to `showcase.mjs`. Run it after adding, removing or renaming a brick.
- [pearl](https://github.com/vasilvestre/pearl) runs the public suites from one file, `harness/bench/harbor/public/bench.json`: `pearl run harness/bench/harbor/public/bench.json --tasks short --name <run-id>`. Harbor still downloads the tasks and runs the local suites and the pull request bench.
- When you start a public run, also start `pearl view harness/bench/harbor/jobs/public` in the background, unless it already answers on port 8791. Then give the user `http://127.0.0.1:8791/<run-id>`. For a pull request run, start `node harness/bench/harbor/public/live.mjs` and give `http://127.0.0.1:8790/run/<run-id>`.
- The submodules keep their own `AGENTS.md`. Read the one in `plugins/<name>/` before changing a plugin.

## ANTI-PATTERNS

- **A model in an agent file.** No agent names a model. Every agent inherits the model of the session that runs it. A pinned model goes stale when a provider renames or retires it. Commands may pin a model; agents may not.
- **A catch-all `deny` in an agent file.** An agent states what it forbids, never "everything except this list". The catch-all silently blocks every tool added later: `skill`, `question`, `todowrite`, the MCP servers, the delegation tool.
- **An installer that rewrites the config.** `install.mjs` links the submodules into the config directory, or copies the agents and commands there with `--files`, and prints the lines to add. It never edits `opencode.jsonc`, and it overwrites one of your files only after you say yes or pass `--force`.
- **A deprecated `task`-era name in an agent prompt.** OpenCode v2 names the tool `subagent`; the old names break delegation, and `check.mjs` fails on them.
- **Hand-editing a generated file.** Edit `harness/bench/harbor/suite/tasks-*` and run `sync-control.mjs`. CI fails on drift.
- **Moving plugin code into this repository.** Each plugin keeps its own repository, its own history, and its own npm release.
- **A personal path or a secret in a published file.** `check.mjs` fails on `/home/<user>`, bearer tokens, API keys and private keys in `agents/`, `commands/`, `instructions/` and every file under `skills/`. It also requires an agent `description` and a skill `name` that equals its folder.
- **Deleting the "What this does not replace" section of the README** to make the project look complete.

## COMMANDS

```bash
node check.mjs                  # prints "check: N files clean, M agents described, K skills valid, P plugins documented"
node --test measure.test.mjs
node --test showcase.test.mjs
node showcase.mjs               # sync README counts and plugin tables
(cd harness && npm install && npm test)
node harness/bench/selftest.mjs
node harness/bench/harbor/sync-control.mjs --check
node harness/bench/harbor/public/selftest.mjs
node --test harness/bench/harbor/public/board.test.mjs
node --test harness/bench/harbor/public/live.test.mjs
pearl view harness/bench/harbor/jobs/public   # follow public runs on 127.0.0.1:8791
node harness/bench/harbor/public/live.mjs   # pull request runs and analyses on 127.0.0.1:8790
python3 harness/bench/harbor/pr-bench/scenario.py selftest
node harness/bench/harbor/pr-bench/bench.mjs sync --check
node measure.mjs --days 7       # effect table from ~/.local/share/opencode/plugin-metrics.jsonl
node site/build.mjs             # regenerate site/dist/ from the repository, benchmark pages included
node install.mjs --interactive  # pick plugins, agents and commands; needs a TTY
node install.mjs --dry-run      # show what would be linked, change nothing
node install.mjs --files        # copy agents and commands into ~/.config/opencode
node install.mjs                # link the plugins into ~/.config/opencode/plugins
npx skills add vasilvestre/not-oh-my-opencode -g -a opencode --skill "*"   # the skills
git submodule update --init --recursive   # after a clone without --recurse-submodules
```

There is no `package.json` at the root. CI runs `check.mjs`, every plugin test, the harness test, the bench checks and both root tests. The harness has its own `package.json` under `harness/`. A real bench run needs `harness/node_modules` from `cd harness && npm install --no-package-lock`.

## NOTES

- What a session cost: `npx ccusage opencode daily --json`. What the plugins did: `node measure.mjs --days 7`, and add `--lint ../opencode-lint/out/report.json` for the shell commands to fix. The plugins log only with `"log": true` on the harness or on a plugin. Pass `log: false` in tests, so they do not write to the shared metrics file.
- A scripted `opencode run` shows up in the session lists. Pass `--archived` to keep it out.
- `showcase.mjs --meta` prints the GitHub description and topics.
- 16 plugins sit under `plugins/`; the harness mounts 15. `opencode-background-resumer` is deprecated on OpenCode v2.4+. `opencode-skill-scope` is experimental and hides nothing without rules; its fixtures and pearl suite live in its own repository. `opencode-agents` registers the Markdown agents and commands and the harness mounts it. The harness also ships copies of `instructions/` and `skills/` and registers them, so one harness entry installs the whole bundle. `check.mjs` verifies that the copies in `plugins/opencode-agents/` and `harness/` match the root folders byte for byte.
- `apps/opencode-settings-ui` is a companion submodule. `install.mjs` ignores `apps/`.
- `install.mjs` only links or copies. It never runs `npm install` nor `npm run build`, because `plugins/opencode-hashline-edit/dist/` is committed.
- `install.mjs --files` copies the Markdown agents and commands, reads no submodule, and keeps a differing file unless you pass `--force`. It refuses to combine with `--interactive`.
- A skill folder ships as a whole. Anything you leave in `skills/<name>/` gets published with it, so keep notes and scratch files out of it.
- `install.mjs` does not install skills: the skills.sh CLI copies into `~/.agents/skills/`, which OpenCode reads. A local edit reaches your machine only after `git push` and `npx skills update`.
- `install.mjs` prints `./plugins/<name>` as the config value, because it creates symlinks inside the config directory. `opencode.example.jsonc` lists the npm package names instead. Both forms work; do not mix them.
- `opencode.example.jsonc`, `install.mjs` and the harness load `workspace-hygiene` and `measuring`. They add `tool-routing` only when `opencode-shell-guard` is absent, and never `github`, which is opt-in.
- One command names an `agent`, `/ultrawork` uses `orchestrator`, which ships in the same package. Every other command runs under the session agent and model.
- `plugins/opencode-hashline-edit/dist/` is build output committed in the submodule. Do not edit it; rebuild it with `npx tsc`.
- OpenCode v2 runs no language server: it drops the `lsp` config key and exposes no `lsp_*` tool. `plugins/opencode-lsp/` supplies PHP, Twig, Python, Rust and Go diagnostics plus PHP definition, references and hover.
- `check.mjs` skips `agents/README.md`, because a README is not an agent. Each folder has a `README.md` with its install step.
- Bench runs live under `harness/bench/runs/` and `harness/bench/harbor/jobs/` (git-ignored); fixtures copy to `/tmp/opencode/harness-bench/`. Debug dumps can hold your provider block and stay unprinted.
- Two submodules use `git@github.com:` URLs: `opencode-shell-guard` and `opencode-mcp-lazy`. A clone without SSH keys fails on those two.

## Release

The root repository publishes nothing itself. Each plugin publishes from its own CI, in `vasilvestre/<folder>`, when its `package.json` version is bumped; `plugins/README.md` lists every package. The harness publishes from `harness-release.yml`. Every Monday that workflow runs `harness/update-deps.mjs`, bumps the patch version and publishes it. After a publish, each workflow tags the commit and creates a GitHub release: `vX.Y.Z` in a plugin, `harness-vX.Y.Z` here.

The user granted standing autonomy on 2026-11-01: push, tag, build, and release without asking each time. Keep these rules:

- Never publish a version already on npm. Bump first, push second.
- Rebuild and commit `plugins/opencode-hashline-edit/dist/` with its source change.
- After a plugin release, update the submodule pointer here and run `node showcase.mjs`.
- A failed Release run on npm keeps the version number. Bump again.
- Never `git push --force` on `main`, in any repository.

## Commits

Imperative subject, 72 characters or fewer, no trailing period. Say what changed and why, not how.
