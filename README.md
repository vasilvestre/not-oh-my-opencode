# not-oh-my-opencode

A harness on a harness, built for OpenCode v2, that works.

This project is not built by the OpenCode team and is not affiliated with it in any way.

Only OpenCode v2 is supported. OpenCode v1 is not.

[![skills.sh](https://img.shields.io/badge/skills.sh-10_skills-blue)](https://skills.sh/vasilvestre/not-oh-my-opencode)

Each plugin lives in its own repository, linked here as a Git submodule under `plugins/`. Every one publishes alone on npm. `install.mjs` links the submodules into your OpenCode config directory, so you can run the latest code without waiting for a release. Its `--files` mode copies the agents and commands there instead.

The script writes only inside your config directory. It never edits `opencode.jsonc`, and it replaces one of your own agents only when you say yes or pass `--force`.

## Why the name

[oh-my-openagent](https://github.com/code-yeongyu/oh-my-openagent) (formerly `oh-my-opencode`) is a large plugin that wraps OpenCode. It ships 11 agents, 54 hooks, a Rust binary for comment checking, and a 53 MB platform package.

This project takes the opposite route: small, separate bricks, each one readable in a single sitting. No binary. No install script that rewrites your config. No telemetry.

The philosophy differs, so the name differs.

We still share its [manifesto](https://github.com/code-yeongyu/oh-my-openagent/blob/dev/docs/manifesto.md): human intervention is a failure signal, agent code must be indistinguishable from a senior engineer's, and the human states intent while the agent handles the rest. This project disagrees on the delivery, not on the goal.

## The bricks

### Plugins

Each is an npm package you add to `plugins` in `opencode.jsonc`.

| Package | What it does | State |
| --- | --- | --- |
| [`@vasilvestre/opencode-plain-style`](https://github.com/vasilvestre/opencode-plain-style) | Injects a plain-language rulebook into every system prompt | published |
| [`@vasilvestre/opencode-dream-memory`](https://github.com/vasilvestre/opencode-dream-memory) | Injects shared and per-project memory that survives compaction | published |
| [`@vasilvestre/opencode-comment-checker`](https://github.com/vasilvestre/opencode-comment-checker) | Flags comments that add nothing after an edit | published |
| [`@vasilvestre/opencode-hashline-edit`](https://github.com/vasilvestre/opencode-hashline-edit) | `LINE#ID` anchors that reject stale edits | published |
| [`@vasilvestre/opencode-tool-guard`](https://github.com/vasilvestre/opencode-tool-guard) | Escalates `rm -rf`, `git push --force`, `DROP TABLE` and `chmod 777` from allow to ask | published |
| [`@vasilvestre/opencode-todo-enforcer`](https://github.com/vasilvestre/opencode-todo-enforcer) | Resumes an idle session while its todos are still open | published |
| [`@vasilvestre/opencode-background-resumer`](https://github.com/vasilvestre/opencode-background-resumer) | Legacy background-subagent resumer for OpenCode older than v2.4 | deprecated on v2.4+ |
| [`@vasilvestre/opencode-provider-tuning`](https://github.com/vasilvestre/opencode-provider-tuning) | Longer wait on a rate limit, capped auxiliary tokens, optional local titles | published |
| [`@vasilvestre/opencode-agent-presets`](https://github.com/vasilvestre/opencode-agent-presets) | Per-agent model presets from one JSON file, switched with `/preset` | published |
| [`@vasilvestre/opencode-lsp-suggest`](https://github.com/vasilvestre/opencode-lsp-suggest) | Tells the agent when a language server is missing, quiet when OpenCode already runs one | published |
| [`@vasilvestre/opencode-lsp`](https://github.com/vasilvestre/opencode-lsp) | PHP, Twig, TypeScript, Python, Rust and Go diagnostics, plus PHP definition, references and hover, from real language servers | published |
| [`@vasilvestre/opencode-shell-guard`](https://github.com/vasilvestre/opencode-shell-guard) | Rewrites `grep` to `rg`, refuses `sed -i` and a plain shell read, moves `cd` to the cwd, stops a command repeated four times | published |
| [`@vasilvestre/opencode-mcp-lazy`](https://github.com/vasilvestre/opencode-mcp-lazy) | Keeps heavy MCP servers disconnected until the model asks for one | published |
| [`@vasilvestre/opencode-awf`](https://github.com/vasilvestre/opencode-awf) | Runs installed AWF workflows in a dedicated worker subagent, generates skills from them and records uncaught work as proposals | published |
| [`@vasilvestre/opencode-agents`](https://github.com/vasilvestre/opencode-agents) | OpenCode v2 plugin that registers a set of Markdown agents and slash commands without the harness | published |
| [`@vasilvestre/opencode-skill-scope`](https://github.com/vasilvestre/opencode-skill-scope) | Shows the model only the skills that fit the current project in OpenCode v2 | published |

### Agents, commands, instructions, skills

Agents and commands ship as Markdown files you can copy, and also as one npm
plugin, [`@vasilvestre/opencode-agents`](https://github.com/vasilvestre/opencode-agents),
that registers the same files without copying them. Instructions and skills
are files only.

```
agents/        12 agents (orchestrator, explore, librarian, reviewer, ...)
commands/      6 slash commands
instructions/  4 instruction files (workspace hygiene, tool routing, measuring, GitHub)
skills/        10 skills, each a directory with a SKILL.md
```

Most skills are forks of the ones in `oh-my-openagent`, rewritten for OpenCode
v2 and tested here; `resumable-work` and `git-semver` are original to this repository. See
[skills/README.md](skills/README.md) for the tool mapping.

They install through the [skills.sh](https://skills.sh/vasilvestre/not-oh-my-opencode)
CLI, not through `install.mjs`, so one command serves OpenCode, Claude Code,
Codex and the rest:

```sh
npx skills add vasilvestre/not-oh-my-opencode -g -a opencode --skill "*"
npx skills check    # list what moved upstream
npx skills update   # apply it
```

The same content is published as one page at
<https://vasilvestre.github.io/not-oh-my-opencode/>. It is generated from this
repository by `site/build.mjs`, so it cannot fall behind.

## Install the plugins from npm

Every plugin is published on npm.
Add one package to your global config:

```sh
opencode plugin add @vasilvestre/opencode-plain-style
```

For the set this repository runs, put these in `opencode.jsonc`:

```jsonc
{
  "plugins": [
    "@vasilvestre/opencode-plain-style",
    "@vasilvestre/opencode-dream-memory",
    "@vasilvestre/opencode-comment-checker",
    "@vasilvestre/opencode-tool-guard",
    "@vasilvestre/opencode-todo-enforcer",
    "@vasilvestre/opencode-provider-tuning",
    "@vasilvestre/opencode-lsp",
    "@vasilvestre/opencode-shell-guard",
    {
      "package": "@vasilvestre/opencode-mcp-lazy",
      "options": { "defer": "all" }
    }
  ]
}
```

The table above lists every package, including `opencode-hashline-edit` and
`opencode-lsp-suggest`, and the options each one takes. `opencode-background-resumer`
is deprecated on OpenCode v2.4 or later.

### Or load all fifteen with the harness

One package mounts the fifteen current plugins, with a disable list and
per-plugin options. It also registers the agents, commands, instructions and
skills, so nothing is copied into your config directory:

```sh
opencode plugin add @vasilvestre/opencode-harness
```

```jsonc
{
  "plugins": [
    {
      "package": "@vasilvestre/opencode-harness",
      "options": {
        "log": true,
        "disabled": [],
        "plugins": { "mcp-lazy": { "defer": "all" } }
      }
    }
  ]
}
```

See [harness/README.md](harness/README.md) for the plugin names, options and
conflicts. Remove the individual plugin entries when you use the harness.

### Measure what the plugins do

With `"log": true` on the harness or a plugin, each plugin appends its events to
`~/.local/share/opencode/plugin-metrics.jsonl` through the shared
`@vasilvestre/opencode-plugin-kit`. One script reads them:

```sh
node measure.mjs --days 7
node measure.mjs --days 7 --lint ../opencode-lint/out/report.json
```

The [plugins README](plugins/README.md#measure-the-plugins) explains the output.

To see what a plugin changes in your own work, give it to half of your sessions
with `"rollout": 50` in its options, then compare both groups.
`opencode-hashline-edit` and `opencode-skill-scope` support it so far:

```sh
node measure.mjs --rollout
```

### Measure whether the harness helps

A benchmark runs plain OpenCode against the harness on a frozen subset of
Terminal-Bench 2.1. The results are published at
<https://vasilvestre.github.io/not-oh-my-opencode/bench/>: score, tokens, cost and
time per solved task, one page per run, and the change from one harness version
to the next. The page says "inconclusive" when the data shows no difference.

The scores cover a subset, so do not compare them with the official
Terminal-Bench leaderboard. Until a run is recorded, the pages show the
commands that record one.

The pages are written in [Blood](https://github.com/anomalyco/blood) and compiled
to WebAssembly. The compiled module is committed, so you need no compiler to
build the site. The [benchmark README](harness/bench/harbor/public/README.md)
explains how to run a suite, record it and rebuild the module.

## Install from this repository

Clone the repository when you also want the agents, commands and instruction
files, or when you want to run the plugins from source.

Requirements: Node.js 20 or later, Git, and an OpenCode config directory.

```sh
git clone --recurse-submodules https://github.com/vasilvestre/not-oh-my-opencode.git
cd not-oh-my-opencode
node install.mjs
```

The script does two things:

1. It links each default submodule into `~/.config/opencode/plugins/`. The deprecated resumer and the optional `opencode-agents` plugin stay out; pick either with `--interactive`.
2. It prints the `plugins` and `instructions` lines to add to your config, the `cp` commands for agents and commands, and the `npx skills add` command for skills.

Options:

```sh
node install.mjs --interactive               # choose plugins, agents and commands one by one
node install.mjs --files                     # copy agents and commands, link no plugin
node install.mjs --files --dry-run           # show what --files would copy, change nothing
node install.mjs --files --force             # overwrite files that differ
node install.mjs --dry-run                   # show what it would link, change nothing
node install.mjs --config /path/to/opencode  # use another config directory
```

`--files` copies the agents and commands only. It links no plugins, prints no
config block, and works from a clone without submodules. It refuses to run with
`--interactive`.

With `--interactive`, the script prints each description and asks a yes/no
question. When a file already exists and differs, it shows a `git diff` and asks
before overwriting. `--force` skips those questions. A piped stdin is refused,
so `node install.mjs --interactive < answers.txt` does not answer for you.

Already cloned without submodules? Run `git submodule update --init --recursive`.

## Install the files

`node install.mjs --files` copies the agents and commands into your OpenCode
config directory, and updates the copies on a later run.

```sh
node install.mjs --files --dry-run        # show every action, write nothing
node install.mjs --files                  # copy missing files, keep files that differ
node install.mjs --files --force          # overwrite files that differ
node install.mjs --files --config /path/to/opencode
```

A missing file is copied. An identical file is reported unchanged. When a file
in your config directory differs, the script prints a diff and keeps your file,
so your own edits survive an update. Pass `--force` to overwrite it. The script
refuses to combine `--files` with `--interactive`.

The standalone plugin `vasilvestre/opencode-agents` registers the same agents
and commands from one package. Install it with:

```bash
opencode plugin add @vasilvestre/opencode-agents
```

The default `install.mjs` skips this plugin so the agents are not applied
twice. Do not combine the plugin with copied files unless you disable the
matching group in the plugin options.

Without `--files`, `install.mjs` prints these commands. They copy agents,
commands, and instructions into your OpenCode config directory. Copy only what
you want.

```bash
mkdir -p ~/.config/opencode/{agents,commands,instructions}
cp agents/[!R]*.md ~/.config/opencode/agents/
cp commands/[!R]*.md ~/.config/opencode/commands/
cp instructions/[!R]*.md ~/.config/opencode/instructions/
```

Each folder has its own README with the details:

| Folder | README |
| --- | --- |
| `agents/` | [agents/README.md](agents/README.md) |
| `commands/` | [commands/README.md](commands/README.md) |
| `instructions/` | [instructions/README.md](instructions/README.md) |
| `plugins/` | [plugins/README.md](plugins/README.md) |
| `skills/` | [skills/README.md](skills/README.md) |

The `mkdir -p` line is not optional: `cp` fails when the target folder does not
exist, and OpenCode does not create it for you.

Then reference the instruction files in `opencode.jsonc`:

```jsonc
{
  "instructions": [
    "./instructions/workspace-hygiene.md",
    "./instructions/measuring.md"
  ]
}
```

Add `./instructions/tool-routing.md` when `opencode-shell-guard` is not installed, and `./instructions/github.md` when you work on GitHub.

`workspace-hygiene.md` keeps scratch files out of the project root. Notes,
summaries and memory files go to `.agents/scratch/`, which stays out of version control.

## Models

No agent in this repository names a model. Each one inherits the model of the session that runs it, so your subscription, quota, and provider choice stay yours.

The consequence: a subagent costs the same model as its parent. If you want cheap search agents, set a model on the ones you want to pin:

```yaml
---
description: Codebase search specialist
mode: subagent
model: your-provider/your-cheap-model
---
```

Pin only what you need. Every pinned model is one more line that goes stale when a provider renames or retires it.

## The agents

| Agent | Role |
| --- | --- |
| `orchestrator` | Primary agent. Classifies intent, delegates, never codes directly |
| `orchestrator-light` | Same routing rules with a shorter prompt |
| `preplanner` | Surfaces hidden intent and ambiguities before planning |
| `planner` | Breaks work into tasks |
| `executor` | Completes a delegated task without re-delegating |
| `explore` | Codebase search, read-only |
| `librarian` | External docs and open-source research, read-only |
| `reviewer` | Correctness, tests, maintainability, security |
| `debugger` | Failing tests, crashes, production issues |
| `refactorer` | Clarity and duplication |
| `architecture-consultant` | Architecture consultation, read-only |
| `multimodal-looker` | Image, PDF, and diagram interpretation |

The dream agents (`dream-light`, `dream-deep`) ship with
`@vasilvestre/opencode-dream-memory`, not here, because that plugin pins the
model each nightly pass uses.

Set the primary one:

```jsonc
{
  "default_agent": "orchestrator"
}
```

The [agents README](agents/README.md#mapping-to-oh-my-openagent) maps each
agent to its oh-my-openagent counterpart and names the missing ones.


## Companion tools

These are separate projects, not part of the harness. They do not install through
`install.mjs` and no plugin entry mounts them.

- [`opencode-settings-ui`](https://github.com/vasilvestre/opencode-settings-ui): a Tauri desktop app that reads and edits `opencode.jsonc` with schema validation. Work in progress.

## What this does not replace

Honest list, so you know what you give up by leaving oh-my-openagent:

- **Team mode**: parallel agents with a shared task list and tmux panes.
- **Background agents**: fire-and-forget subagents with a result queue.
- **Prometheus interview planning**: a dedicated planner that interviews you.
- **LSP tools**: OpenCode v2 runs no language server. It drops the `lsp` config key before the runtime sees it, and exposes no `lsp_*` tool. Two plugins cover the gap: `opencode-lsp-suggest` tells the agent when a server is missing, `opencode-lsp` answers diagnostics for PHP, Twig, TypeScript, Python, Rust and Go, plus PHP definition, references and hover. The port is tracked in [anomalyco/opencode#38528](https://github.com/anomalyco/opencode/issues/38528). AST-grep is a plain binary, so `commands/init-deep.md` uses it when `ast-grep` is installed.
- **Claude Code compatibility**: hooks, commands, and plugins from Claude Code.
- **Goal and todo enforcement**: re-injecting a continuation prompt when the agent goes idle.

Some of these are on the roadmap. Some are deliberately left out because a prompt cannot enforce them.

## License

MIT for the harness itself: the scripts, and the agents, commands and
instruction files.

The skills are not all MIT. `ast-grep` is MIT under its own `LICENSE`. The five
forks of `oh-my-openagent` keep the upstream Sustainable Use License, copied
into each skill directory with the modification notice. The plugins under
`plugins/` are separate repositories, each with its own license.
