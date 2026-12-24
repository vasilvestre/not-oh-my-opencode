# @vasilvestre/opencode-harness

One OpenCode v2 plugin that mounts the fifteen `vasilvestre/opencode-*` plugins and registers the bundled agents, commands, instructions and skills.

This project is not built by the OpenCode team and is not affiliated with it in any way.
Each plugin stays its own npm package and keeps its own release; the harness
gives you one entry in `opencode.jsonc`, one place to configure options, and
one list to disable what you do not want. Nothing is copied into your config
directory.

`background-resumer` is not mounted. OpenCode v2.4+ delivers background results
natively, so the package is deprecated.

## Install

```sh
opencode plugin add @vasilvestre/opencode-harness
```

Or put this object in the `plugins` array of `opencode.jsonc`:

```json
{
  "package": "@vasilvestre/opencode-harness",
  "options": { "log": true }
}
```

Remove the individual plugin lines first. Loading a plugin twice mounts the
same hooks twice.

## Options

| Option | Type | Effect |
| --- | --- | --- |
| `disabled` | string array | Names of plugins to skip, see the table below |
| `plugins` | object | Per-plugin options, keyed by the same names |
| `log` | boolean or path | Passed to every plugin that does not set its own `log` |
| `instructions` | boolean or string array | `true` or absent loads the three default rule files; an array selects ids; `false` skips them |
| `skills` | boolean or string array | `true` or absent registers every bundled skill; an array selects ids; `false` skips them |
| `skillReloads` | boolean | Absent or `false` answers a repeated load of a skill with one line; `true` sends the whole skill each time |

```json
{
  "package": "@vasilvestre/opencode-harness",
  "options": {
    "log": true,
    "disabled": ["lsp-suggest"],
    "plugins": {
      "mcp-lazy": { "defer": "all" },
      "tool-guard": { "mode": "enforce" }
    }
  }
}
```

A plugin that throws during setup is skipped with a warning. The other plugins
still load.

## Plugin names and options

| Name | Package | Main options |
| --- | --- | --- |
| `agents` | `@vasilvestre/opencode-agents` | `agents`, `commands` |
| `plain-style` | `@vasilvestre/opencode-plain-style` | `agentTools` |
| `dream-memory` | `@vasilvestre/opencode-dream-memory` | none |
| `comment-checker` | `@vasilvestre/opencode-comment-checker` | none |
| `hashline-edit` | `@vasilvestre/opencode-hashline-edit` | none |
| `tool-guard` | `@vasilvestre/opencode-tool-guard` | `mode` |
| `todo-enforcer` | `@vasilvestre/opencode-todo-enforcer` | `maxResumes` |
| `provider-tuning` | `@vasilvestre/opencode-provider-tuning` | `baseMs`, `maxDelayMs`, `auxMaxTokens`, `titles` |
| `agent-presets` | `@vasilvestre/opencode-agent-presets` | none |
| `lsp-suggest` | `@vasilvestre/opencode-lsp-suggest` | `lsp`, `mode`, `configDir` |
| `lsp` | `@vasilvestre/opencode-lsp` | `command`, `timeoutMs`, `symfonyTimeoutMs`, `servers` |
| `shell-guard` | `@vasilvestre/opencode-shell-guard` | none |
| `mcp-lazy` | `@vasilvestre/opencode-mcp-lazy` | `defer` |
| `skill-scope` | `@vasilvestre/opencode-skill-scope` | `skills` |
| `awf` | `@vasilvestre/opencode-awf` | `enabled`, `dotsHome`, `stateDir`, `pack` |

`awf` is optional in practice: it does nothing when no `awf` binary is on
`PATH`. Disable it with `"disabled": ["awf"]` or set `plugins.awf.enabled` to
`false`. Its own README lists the remaining options.

`skill-scope` is experimental. It hides nothing until you write rules in
`plugins.skill-scope.skills`, or install a skill that declares
`workspace-contains`. The `/skill-scope` command suggests rules:

```jsonc
"plugins": {
  "skill-scope": { "skills": { "golang-*": "go.mod", "pptx": "never" } }
}
```

Every plugin accepts `log` through the shared kit. Setting `log` on the harness
applies it to all of them unless a plugin entry sets its own.

Each plugin README documents its own options.

## Agents, commands, instructions and skills

`agents` mounts `@vasilvestre/opencode-agents`, which registers 12 agents and 6 slash commands from its own Markdown files. Do not copy agent or command files into your config directory at the same time: loading both copies registers them twice.

The harness ships copies of the root `instructions/` and `skills/` folders.

- **Instructions**: `true` or absent adds `workspace-hygiene` and `measuring` to every session through the `context` hook, plus `tool-routing` when `shell-guard` is disabled or fails to load, because that plugin enforces most of its rules in code. Pass an array of ids to choose your own set, for example `["workspace-hygiene", "measuring", "github"]`. The array replaces the defaults. `github` is opt-in: it tells the agent to use `gh`, never `webfetch`, on GitHub. Pass `false` to add none.
- **Skills**: `true` or absent registers the 10 skills in `skills/`. A skill whose id already exists is left alone, so a copy installed by skills.sh wins and never duplicates. Pass `false` or an array of ids to narrow the set.
- **Repeated skill loads**: when a skill's text is already in the conversation, loading it again returns one line saying so, for any skill, bundled or not. Once compaction removes the text, the next load returns it in full. Set `skillReloads` to `true` to turn this off.

```json
{
  "package": "@vasilvestre/opencode-harness",
  "options": {
    "instructions": ["workspace-hygiene", "measuring", "github"],
    "skills": ["debugging", "git-master"]
  }
}
```

## Conflicts to know about

- `shell-guard` and `tool-guard` both see shell commands. `shell-guard` runs on
  `ctx.shell.hook("create.before")` and rewrites or refuses the command;
  `tool-guard` runs on `ctx.permission.hook("evaluate")` and escalates a
  dangerous command to an approval prompt. Mounting both is supported; the
  order is OpenCode's, not the harness's.
- `hashline-edit` adds the `hashline_edit` tool. `comment-checker` only inspects
  `edit`, `write` and `patch`, so edits made through `hashline_edit` do not get
  its comment report.
- Do not mount a plugin both through the harness and as its own package. Both
  copies run their hooks.

## Benchmark

The repository carries a local A/B benchmark for the plugins and skills in
[`bench/README.md`](bench/README.md). It runs `opencode --standalone run
--archived` against fixture tasks with one `XDG_CONFIG_HOME` replica per arm.
It is not part of the published npm package, and it needs `harness/node_modules`
from the install command below.

## Test and release

```sh
cd harness && npm install && npm test
```

The `harness-release.yml` workflow publishes when the version in
`harness/package.json` is absent from npm. Bump the version, commit, push.

Every Monday, the same workflow runs `update-deps.mjs`. It sets each plugin
dependency to the latest published version, bumps the patch version, commits,
pushes, and publishes the new version.

```sh
cd harness && npm install && npm test
```

Next: switch `opencode.jsonc` to the harness entry and restart OpenCode.
