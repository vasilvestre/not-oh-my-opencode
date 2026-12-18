# Tool routing

Pick the tool that already knows the job. A shell command that rebuilds what a
tool does costs tokens and fails more often.

## Working directory

Pass `workdir` to the shell tool. Never start a command with `cd`.

```
bad:  cd /repo && git status
good: git status            (workdir: /repo)
```

A `cd` prefix hides the real command from rtk, from permission prefixes, and
from the tool that reads the command. 70% of recorded shell calls started with
`cd` on Dec 2026.

## GitHub

Use the `gh` CLI for GitHub, never `webfetch`.

| Need | Command |
| --- | --- |
| File at a ref | `gh api repos/OWNER/REPO/contents/PATH?ref=REF --jq .content \| base64 -d` |
| Issue or PR | `gh issue view N --repo OWNER/REPO` |
| Search code | `gh api search/code -f q='term repo:OWNER/REPO'` |
| Repo tree | `gh api repos/OWNER/REPO/git/trees/REF?recursive=1` |

`webfetch` on github.com failed 37% of the time, almost all 404 from a guessed
path or branch. `gh` failed 0 times in 3,777 calls.

## Reading files

Use `read`, not `cat`, `head`, `tail` or `sed -n`. The read tool records the
file as read, which `edit` then requires, and it returns line numbers.

Use `grep` or `rg` inside the shell only when the built-in `grep` tool cannot
express the query, for example piping into another program.

## Long output

Pipe long command output through `head -50` or `tail -50`. The full output of a
command is not useful and it stays in context for the whole session.

## Scripted runs

A scripted `opencode run` creates a session that appears in the TUI and GUI
session lists.

1. Pass `--archived` so the session stays out of the session lists.
2. Run the command from `/tmp` when the user never reads the result.

```bash
opencode run --archived "summarize README.md"
```
