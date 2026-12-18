# PROJECT KNOWLEDGE BASE

**Generated:** 2026-11-01
**Commit:** 432d79d

## OVERVIEW

A showcase of OpenCode v2 bricks: 12 agents, 6 commands, 7 instruction files,
8 skills, and 14 plugins kept as Git submodules. It holds the files that cannot
ship as npm packages, links the packages that can, and points at them.

## STRUCTURE

```
.
├── agents/            12 agents, plain Markdown with YAML frontmatter
├── commands/          6 slash commands
├── instructions/      7 rule files, loaded through opencode.jsonc
├── skills/            8 skills, one directory each, installed by the skills.sh CLI
├── site/              one generated page, published on GitHub Pages
├── plugins/           14 Git submodules, one per plugin
├── harness/           npm meta-package @vasilvestre/opencode-harness
├── install.mjs        links the submodules into a config directory
├── check.mjs          repository checks
├── measure.mjs        reads plugin metrics JSONL and the opencode-lint report
└── opencode.example.jsonc
```

## WHERE TO LOOK

| Task | Location | Notes |
| --- | --- | --- |
| Add or change an agent | `agents/*.md` | Frontmatter needs a `description`, and no `model` |
| Add a slash command | `commands/*.md` | Frontmatter: `description`, optional `agent` or `model` |
| Add or change a skill | `skills/<name>/SKILL.md` | Frontmatter `name` must equal the directory name |
| Add a rule every session reads | `instructions/*.md` | Then list it under `instructions` in the config |
| Read a folder's install steps | `*/README.md` | One per folder, linked from the root README |
| Maintain the root README | `commands/maintain-readme.md` | The `/maintain-readme` command |
| Change the published page | `site/build.mjs` | Generates it from this repository, no content of its own |
| Change what the installer does | `install.mjs` | It writes only inside the config directory |
| Change a plugin | Its own repository | The submodule stays a submodule |
| See the commit style | `git log -n 5` | Conventional Commits, see `instructions/git-workflow.md` |

## CONVENTIONS

- Commits follow Conventional Commits: `feat:`, `fix:`, `docs:`, `chore:`.
  Every commit in the history does.
- Prose in `README.md`, `AGENTS.md`, and `commands/` is plain English, short
  lines, no em dashes. Code comments explain why, not what.
- An agent declares `mode: primary` or `mode: subagent`. Every agent must
  declare `mode`; without it OpenCode treats the agent as `primary`, so it
  cannot be delegated to.
- An agent declares only what it restricts: a `deny` for a tool it must not
  use, and an `allow` only to punch a hole in a broader `deny`. Never a
  catch-all `"*"` deny: it hides every tool added later, including tools the
  user installs for another purpose.
- The submodules keep their own `AGENTS.md`. Read the one in
  `plugins/<name>/` before changing a plugin.

## ANTI-PATTERNS

- **A model in an agent file.** No agent names a model. Every agent inherits
  the model of the session that runs it. A pinned model goes stale when a
  provider renames or retires it, and keeping a matrix of provider chains
  current is the failure mode this project exists to avoid. A user who wants a
  cheap search agent pins that one agent locally. Commands may pin a model;
  agents may not. A model pinned in your own copy under
  `~/.config/opencode/agents/` is fine: that copy is yours, the repo copy runs
  on every install.
- **A catch-all `deny` in an agent file.** An agent states what it forbids,
  never "everything except this list". The catch-all silently blocks every
  tool added later: `skill`, `question`, `todowrite`, the MCP servers, the
  delegation tool. A user who hits it cannot tell which agent stole the tool.
- **An installer that rewrites the config.** `install.mjs` links the submodules
  into the config directory and prints the lines to add. It never edits
  `opencode.jsonc`, `--dry-run` shows every action first, and it overwrites one
  of your files only after you say yes or pass `--force`. A script that rewrites
  the config is exactly what this project refuses to do.
- **Moving plugin code into this repository.** Each plugin keeps its own
  repository, its own history, and its own npm release.
- **A personal path or a secret in a published file.** `check.mjs` fails on
  `/home/<user>`, bearer tokens, API keys, and private keys. It also fails when
  an agent has no `description`, because OpenCode cannot offer an agent without
  one.
- **Deleting the "What this does not replace" section of the README** to make
  the project look complete.

## COMMANDS

```bash
node check.mjs                  # must print "check: N files clean, M agents described, K skills valid"
node --test measure.test.mjs    # aggregator tests
(cd harness && npm install && npm test)
node measure.mjs --days 7       # effect table from ~/.local/share/opencode/plugin-metrics.jsonl
node site/build.mjs             # regenerate site/dist/index.html from the repository
node install.mjs --interactive  # pick plugins, agents and commands one by one
node install.mjs --dry-run      # show what would be linked, change nothing
node install.mjs                # link the plugins into ~/.config/opencode/plugins
npx skills add vasilvestre/not-oh-my-opencode -g -a opencode --skill "*"   # the skills
git submodule update --init --recursive   # after a clone without --recurse-submodules
```

There is no `package.json` at the root. CI runs `check.mjs`, every plugin test,
the harness test and `measure.test.mjs`. The harness has its own
`package.json` under `harness/` and publishes from `harness-release.yml`.

## NOTES

- `install.mjs` only links. It never runs `npm install` nor `npm run build`,
  because `plugins/opencode-hashline-edit/dist/` is committed.
- A skill folder ships as a whole. Anything you leave in `skills/<name>/` gets
  published with it, so keep notes and scratch files out of it.
- `install.mjs` does not install skills: the skills.sh CLI owns that, and it
  copies into `~/.agents/skills/`, which OpenCode reads. A local edit reaches
  your machine only after `git push` and `npx skills update`.
- `install.mjs` prints `./plugins/<name>` as the config value, because it
  creates symlinks inside the config directory. `opencode.example.jsonc` lists
  the npm package names instead. Both forms work; do not mix them.
- The example config loads `instructions/git-workflow.md`, but `install.mjs`
  prints only `secrets-and-verification.md`, `remote-ssh.md`, and
  `workspace-hygiene.md`. It also prints the `policies` and `permissions`
  block, because an agent now carries only its own restrictions and the
  guardrails on `sudo`, `git push` and external directories must live in the
  user's config.
- Two commands name an `agent` that does not exist here: `maintain-readme.md`
  uses `tools/doc`, `dream.md` uses `plan`. They fall back to the default agent.
- `plugins/opencode-hashline-edit/dist/` is build output committed in the
  submodule. Do not edit it; rebuild it.
- OpenCode v2 runs no language server: it drops the `lsp` config key and
  exposes no `lsp_*` tool. `plugins/opencode-lsp/` supplies PHP, Twig, Python,
  Rust and Go diagnostics plus PHP definition, references and hover, and
  `plugins/opencode-lsp-suggest/` warns when a server is missing.
- Each folder has a `README.md` with its install step. `install.mjs` lists
  only directories under `plugins/`, and `check.mjs` skips `agents/README.md`,
  because a README is not a plugin nor an agent.

## Release

Nothing to publish here. Each plugin publishes from its own CI when its
`package.json` version is bumped:

| Package | Repository |
| --- | --- |
| `@vasilvestre/opencode-plain-style` | `vasilvestre/opencode-plain-style` |
| `@vasilvestre/opencode-dream-memory` | `vasilvestre/opencode-dream-memory` |
| `@vasilvestre/opencode-comment-checker` | `vasilvestre/opencode-comment-checker` |
| `@vasilvestre/opencode-hashline-edit` | `vasilvestre/opencode-hashline-edit` |
| `@vasilvestre/opencode-tool-guard` | `vasilvestre/opencode-tool-guard` |
| `@vasilvestre/opencode-todo-enforcer` | `vasilvestre/opencode-todo-enforcer` |
| `@vasilvestre/opencode-provider-tuning` | `vasilvestre/opencode-provider-tuning` |

The user granted standing autonomy on 2026-11-01: push, tag, build, and
release without asking each time. Keep the safety rails below; they replace
the per-action question.

### Release a plugin

Run this inside `plugins/<name>`. The `Release` workflow publishes only when
the `package.json` version is absent from npm, so the bump is the trigger.

```bash
npm test && npx tsc --noEmit          # the same checks CI runs
npm version patch --no-git-tag-version # or minor/major
git add -A && git commit -m "chore: release X.Y.Z"
git push origin main
gh run watch                          # wait for CI and Release to pass
npm view @vasilvestre/<name> version  # must print the new version
```

Rules that stay:

- Never publish a version already on npm. Bump first, push second.
- `plugins/opencode-hashline-edit/dist/` is committed. Rebuild it with
  `npx tsc` and commit the output in the same commit as the source change.
- After a plugin release, bump the submodule pointer here and update the
  version in `plugins/README.md` and the root `README.md` table.
- A failed Release run on npm is not retryable with the same version. Bump
  again. npm keeps the failed version number.
- Never `git push --force` on `main`, in any of the five repositories.

## Commits

Imperative subject, 72 characters or fewer, no trailing period. Say what
changed and why, not how.
