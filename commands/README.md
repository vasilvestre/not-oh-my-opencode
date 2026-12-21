# commands

Seven OpenCode slash commands. Each file is Markdown: YAML frontmatter, then the
prompt the command sends.

Ponytail is not here. It ships as its own plugin, `@dietrichgebert/ponytail`.

## Install

Copy the ones you want into your OpenCode config directory:

```bash
cp commands/[!R]*.md ~/.config/opencode/commands/
```

Or register all of them through the npm plugin:

```bash
opencode plugin add @vasilvestre/opencode-agents
```

Do not combine the plugin with copied files; OpenCode then sees two sources for
one command. The plugin also registers the agents from `agents/`.

A command then runs under its file name: `review.md` becomes `/review`.

## The files

| File | Command | Role |
| --- | --- | --- |
| `init-deep.md` | `/init-deep` | Builds a hierarchical set of `AGENTS.md` files |
| `review.md` | `/review` | Reviews the current diff |
| `create-pr.md` | `/create-pr` | Opens a pull request with `gh` |
| `spec-tasks.md` | `/spec-tasks` | Turns a spec into TDD tasks |
| `maintain-readme.md` | `/maintain-readme` | Creates or updates `README.md` |
| `dream.md` | `/dream` | Shows the dream job state |
| `ultrawork.md` | `/ultrawork` | Runs the request in ultrawork mode through subagents |

## Frontmatter

| Key | Use |
| --- | --- |
| `description` | Shown in the command list. Required. |
| `agent` | Runs the command with that agent |
| `model` | Pins a model for this command only |

Three commands pin a model: `review.md`, `create-pr.md`, and `spec-tasks.md`.
Commands may pin one; agents may not.

Two commands name an `agent` that this repository does not ship:
`maintain-readme.md` uses `tools/doc`, `dream.md` uses `plan`. They fall back to
the default agent.

A command body may run shell with `` !`command` `` blocks, as `review.md` does
for `git diff`. Use a binary on `PATH`, never an absolute path from one machine.

See the parent [README](../README.md) for the project overview.
