# @vasilvestre/opencode-harness

One OpenCode v2 plugin that mounts the thirteen `vasilvestre/opencode-*` plugins.
Each plugin stays its own npm package and keeps its own release; the harness
gives you one entry in `opencode.jsonc`, one place to configure options, and
one list to disable what you do not want.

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
| `awf` | `@vasilvestre/opencode-awf` | `enabled`, `dotsHome`, `stateDir`, `pack` |

`awf` is optional in practice: it does nothing when no `awf` binary is on
`PATH`. Disable it with `"disabled": ["awf"]` or set `plugins.awf.enabled` to
`false`. Its own README lists the remaining options.

Every plugin accepts `log` through the shared kit. Setting `log` on the harness
applies it to all of them unless a plugin entry sets its own.

Each plugin README documents its own options.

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
