# plugins

Sixteen Git submodules, one per plugin. The code lives in its own
repository. This folder only points at it.

## Install

Install from npm, without this repository:

```bash
opencode plugin add @vasilvestre/opencode-plain-style
```

Run it once per package. The table below gives each package name.

To run the plugins from source, link the submodules into your OpenCode config directory:

```bash
git submodule update --init --recursive   # if you cloned without --recurse-submodules
node install.mjs                          # symlinks into ~/.config/opencode/plugins/
```

`install.mjs` prints the `plugins` lines to add to `opencode.jsonc`. It never
edits that file for you.

## The submodules

| Folder | Package | Version | What it does |
| --- | --- | --- | --- |
| `opencode-plain-style` | `@vasilvestre/opencode-plain-style` | 1.3.3 | Injects a plain-language rulebook into every system prompt |
| `opencode-dream-memory` | `@vasilvestre/opencode-dream-memory` | 0.6.1 | Injects memory that survives compaction |
| `opencode-comment-checker` | `@vasilvestre/opencode-comment-checker` | 1.0.3 | Flags comments that add nothing after an edit |
| `opencode-hashline-edit` | `@vasilvestre/opencode-hashline-edit` | 1.5.1 | `LINE#ID` anchors that reject stale edits |
| `opencode-tool-guard` | `@vasilvestre/opencode-tool-guard` | 1.0.3 | Escalates a dangerous shell command from allow to ask |
| `opencode-todo-enforcer` | `@vasilvestre/opencode-todo-enforcer` | 1.1.1 | Resumes an idle session while its todos are open |
| `opencode-background-resumer` | `@vasilvestre/opencode-background-resumer` | 0.1.3 | Legacy background-subagent resumer, deprecated on OpenCode v2.4+ |
| `opencode-provider-tuning` | `@vasilvestre/opencode-provider-tuning` | 0.1.3 | Retry backoff, auxiliary token cap, local titles |
| `opencode-agent-presets` | `@vasilvestre/opencode-agent-presets` | 0.1.3 | Per-agent model presets from one JSON file, switched with `/preset` |
| `opencode-lsp-suggest` | `@vasilvestre/opencode-lsp-suggest` | 0.2.2 | Suggests installing a missing language server, quiet when OpenCode runs one |
| `opencode-lsp` | `@vasilvestre/opencode-lsp` | 0.4.4 | PHP, Python, Rust, Go and TypeScript diagnostics, plus PHP definition, references, hover and Twig, from real language servers |
| `opencode-shell-guard` | `@vasilvestre/opencode-shell-guard` | 1.4.4 | Rewrites `grep` to `rg`, refuses `sed -i` and a plain shell read, moves `cd` to the cwd, stops a repeated command |
| `opencode-mcp-lazy` | `@vasilvestre/opencode-mcp-lazy` | 1.0.9 | Keeps heavy MCP servers disconnected until the model asks for one |
| `opencode-awf` | `@vasilvestre/opencode-awf` | 0.2.10 | Runs installed AWF workflows in a dedicated worker subagent, generates skills from them and records uncaught work as proposals |
| `opencode-agents` | `@vasilvestre/opencode-agents` | 0.2.0 | OpenCode v2 plugin that registers a set of Markdown agents and slash commands without the harness |
| `opencode-skill-scope` | `@vasilvestre/opencode-skill-scope` | 0.2.0 | Shows the model only the skills that fit the current project in OpenCode v2 |

The default installer excludes `opencode-background-resumer` and `opencode-agents`. OpenCode v2.4+ delivers background results natively; choose `opencode-background-resumer` with `--interactive` only on older versions. `opencode-agents` is published on npm and registers the root agents and commands as one standalone plugin; choose it with `--interactive` instead of copying files.

Each submodule has its own `README.md` and `AGENTS.md`. Read those before
changing a plugin.

## Conflicts between plugins

| Plugins | Shared surface | What happens | What to do |
| --- | --- | --- | --- |
| `shell-guard` + `tool-guard` | Shell commands | `shell-guard` rewrites or refuses on `ctx.shell.hook("create.before")`; `tool-guard` escalates on `ctx.permission.hook("evaluate")`. Both can act on one command | Supported together. Each has its own mode |
| `hashline-edit` + `comment-checker` | File edits | `comment-checker` watches `edit`, `write` and `patch`; `hashline_edit` is a separate tool it does not inspect | A `hashline_edit` change gets no comment report |
| `todo-enforcer` + `background-resumer` | `experimental.idle` | Both can send a resume prompt on the same idle event | Do not mount both. `background-resumer` is deprecated |
| Any plugin also mounted by the harness | Plugin setup | The hooks register twice | Pick one: harness entry or individual package |

## Upstream gaps and deprecations

| Package | State | Reason | Remove when |
| --- | --- | --- | --- |
| `opencode-background-resumer` | Deprecated on OpenCode v2.4+ | OpenCode v2.4 delivers background results natively. `install.mjs` and the harness skip it | No supported OpenCode version needs it |
| `opencode-lsp`, `opencode-lsp-suggest` | Filling an upstream gap | OpenCode v2 drops the `lsp` config key and exposes no `lsp_*` tool. See [anomalyco/opencode#38528](https://github.com/anomalyco/opencode/issues/38528) | OpenCode ships language servers natively |
| `opencode-todo-enforcer` | Own implementation | Native goal and todo resumption is on the OpenCode roadmap | OpenCode handles idle sessions with open todos itself |

## Measure the plugins

Every plugin logs through `@vasilvestre/opencode-plugin-kit` when its `log`
option or `OPENCODE_PLUGIN_LOG` is set. One reader prints all counts:

```sh
node measure.mjs --days 7 --lint ../opencode-lint/out/report.json
```

`measure.mjs` reports events per plugin and event name, plus the top field
combinations (`action=rewrite, kind=rtk`), the plugins that logged nothing, and
the latest `opencode-lint` findings when you pass its `report.json`.

## Rules

- Do not move plugin code into this repository. Each one keeps its own history
  and its own npm release.
- Do not edit `opencode-hashline-edit/dist/`. It is build output; rebuild it.
- To change a plugin, commit in its repository, then bump the submodule pointer
  here.

See the parent [README](../README.md) for the project overview.
