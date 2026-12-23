# instructions

Four rule files. OpenCode loads them into every session and keeps them in the
system prompt, unlike a command, which runs once.

## Install

Copy them, then list the ones you want in `opencode.jsonc`:

```bash
cp instructions/[!R]*.md ~/.config/opencode/instructions/
```

```jsonc
{
  "instructions": [
    "./instructions/workspace-hygiene.md",
    "./instructions/measuring.md"
  ]
}
```

A file that is copied but not listed does nothing.

## The files

| File | Rule it enforces |
| --- | --- |
| `workspace-hygiene.md` | Scratch files go to `.agents/scratch/`, never to the project root |
| `tool-routing.md` | Use the read and grep tools, a workdir instead of `cd`, and cut long output |
| `github.md` | Optional. Use `gh` for GitHub, never `webfetch` |
| `measuring.md` | Never state a speed or a cost that was not measured |

## Which ones to load

`workspace-hygiene.md` and `measuring.md` fit every project. Load
`tool-routing.md` only when `opencode-shell-guard` is not installed: the plugin
enforces most of its rules in code. The harness makes that choice itself.

`github.md` is never loaded by default, because not every project lives on
GitHub. List it when yours does.

Release rules are a skill, [`git-semver`](../skills/git-semver/SKILL.md), so
they cost their full text only when a release needs them.

See the parent [README](../README.md) for the project overview.
