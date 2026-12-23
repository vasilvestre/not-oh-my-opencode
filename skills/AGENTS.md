# skills

## OVERVIEW

Ten self-contained skill directories plus `README.md`; the skills.sh CLI installs them, and `install.mjs` never does.

## STRUCTURE

```
skills/
├── README.md               skill table, install steps, licenses
├── ast-grep/               vendored: SOURCE pin, AGENTS.md, install.sh/ps1, references/, scripts/, tests/
├── coding-agent-sessions/  references/ plus a Python package under scripts/agent_sessions/
├── debugging/              references/, including references/scripts/*.mjs
├── git-master/             SKILL.md only
├── git-semver/             SKILL.md only
├── init-deep/              SKILL.md only
├── opencode-db-query/      scripts/query.py
├── remove-ai-slops/        scripts/typescript/ and references/
├── resumable-work/         references/
└── ultrawork/              SKILL.md and LICENSE only
```

Each of the nine directories holds a `SKILL.md` and its own `LICENSE`.

## WHERE TO LOOK

| Task | Location | Notes |
| --- | --- | --- |
| Add or change a skill | `skills/<name>/SKILL.md` | `name:` equals the folder name, `description:` required |
| Install or refresh skills | `npx skills add vasilvestre/not-oh-my-opencode -g -a opencode --skill "*"` | Writes to `~/.agents/skills/`; `npx skills update` picks up a push |
| Run the ast-grep helper | `skills/ast-grep/scripts/ast_grep_helper.py` | Default entry point; `install.sh` and `install.ps1` install the binary |
| Change ast-grep content | `skills/ast-grep/SOURCE` | Pin of the upstream commit; `AGENTS.md` there is upstream-owned |
| Read past agent sessions | `skills/coding-agent-sessions/scripts/find-agent-sessions.py` | Needs Python 3.11+; imports the `agent_sessions` package beside it |
| Run the slop detectors | `skills/remove-ai-slops/scripts/typescript/` | Called as `bun run <skill dir>/scripts/typescript/<name>.ts` |
| Query local OpenCode data | `skills/opencode-db-query/scripts/query.py` | Read-only SQL over `opencode db path` |
| Validate everything here | `node check.mjs` from the repo root | Reads every file under every skill directory |

## CONVENTIONS

- A skill script is invoked by path from its own `SKILL.md`, for example `python3 -B scripts/query.py` run in the skill directory.
- Pass `-B` to the Python scripts so they leave no `__pycache__` behind. `check.mjs` skips `__pycache__` but nothing else.
- `check.mjs` asserts two frontmatter fields per skill: `name` equals the directory name, and `description` is non-empty.
- Every file under `skills/<name>/` ships, so `check.mjs` scans each one for `/home/<user>` paths, bearer tokens, API keys and private keys.
- `ast-grep` is a vendored copy kept in sync. Read its `SOURCE` before you edit, and keep the pin current.
- The other eight skills are forks of `oh-my-openagent` 5.1.75 or original work. `README.md` records which, and lists every upstream tool name the rewrite replaced.
- Installed copies live in `~/.agents/skills/<name>/`. A local edit reaches your machine only after a push and `npx skills update`.

## ANTI-PATTERNS

- **Notes or scratch files inside a skill directory.** They get published with the skill and are scanned like any other file.
- **A `name:` that differs from its folder.** OpenCode offers a skill by its frontmatter name, so a mismatch stays invisible until the skill refuses to load.
- **A script path that assumes the repo layout.** A skill runs from its installed directory, so use paths relative to the skill and name them in `SKILL.md`.
- **Editing the vendored ast-grep without touching `SOURCE`.** A silent divergence from upstream turns the next sync into a merge you cannot read.
- **A v1 tool name in a skill prompt.** These skills were rewritten for OpenCode v2. `task(`, `load_skills` and `lsp_diagnostics` belong only in the v1-to-v2 mapping tables, not in an executable instruction.
