# harness

## OVERVIEW

`@vasilvestre/opencode-harness` mounts fifteen `@vasilvestre/opencode-*` plugins behind one entry in `opencode.jsonc`, and registers the bundle's session instructions and skills from its own copy of `instructions/` and `skills/`.

## STRUCTURE

```
harness/
├── index.js            plugin entry, registry, setupPlugins, instructions, skills
├── index.test.mjs      node:test tests, import registry and setupPlugins
├── instructions/       byte-for-byte copies of the root instruction files
├── skills/             byte-for-byte copies of the root skill directories
├── package.json        published manifest, ESM, engines.node >= 20
├── update-deps.mjs     Monday dependency bump and patch version bump
├── bench/              local A/B benchmark and Harbor suites, not published
└── README.md           install, options, plugin names, conflicts
```

`package.json` sets `main` and `exports` `./index.js`, and ships `index.js`, `instructions/`, `skills/` and `README.md` (`files`). The bench folder is not published.

`instructions/` and `skills/` are copies of the root folders. Edit the root files, copy them again, and run `node check.mjs` from the repository root; it fails on drift.

## WHERE TO LOOK

| Task | Location | Notes |
| --- | --- | --- |
| Add or remove a mounted plugin | `index.js` | Import it, add it to `registry`, add the dependency |
| Change option handling | `setupPlugins` in `index.js` | Reads `disabled`, `plugins` per-plugin map, `log` |
| Register instructions and skills | `setupInstructions`, `setupSkills` in `index.js` | Reads `instructions` and `skills` options, fails soft |
| Change how a repeated skill load is answered | `setupSkillReloads` in `index.js` | Reads the last request's messages, option `skillReloads` |
| Change plugin name keys | `registry` in `index.js` | Keys match the names used in `disabled` and `plugins` |
| Write or change a test | `index.test.mjs` | `node --test index.test.mjs` |
| Update plugin dependencies | `update-deps.mjs` | Sets each dependency to latest published, bumps patch |
| Run the benchmark | `bench/README.md` | Needs `npm install --no-package-lock` in `harness/` |
| Run Harbor suites | `bench/harbor/README.md` | Its own `bench/AGENTS.md` and `bench/harbor/AGENTS.md` |
| Read install and options | `README.md` | Options, plugin names and options, conflicts |

## CONVENTIONS

```sh
cd harness && npm install && npm test
cd harness && npm install --no-package-lock   # for bench runs
node update-deps.mjs
```

- Each plugin in `registry` gets a child context from `Object.create(ctx, { options })`.
- The child context inherits everything from `ctx`, so getters and methods stay bound to the OpenCode objects.
- `setupPlugins(plugins, ctx)` awaits each enabled plugin's `setup`.
- A plugin that throws is logged and skipped; the other plugins still load.
- `options.disabled` lists names to skip; an unknown name logs a warning.
- `options.plugins` maps a name to that plugin's own options; an unknown name logs a warning.
- `options.log` applies to every plugin that does not set its own `log`.
- The default export is `{ id: 'vasilvestre.opencode-harness', setup(ctx) }`.
- `opencode-background-resumer` is not mounted; OpenCode v2.4+ delivers background results natively and the package is deprecated.
- `index.test.mjs` imports `registry` and `setupPlugins` directly, not the default export.
- Mounted plugins: agent-presets, agents, awf, comment-checker, dream-memory, hashline-edit, lsp, lsp-suggest, mcp-lazy, plain-style, provider-tuning, shell-guard, skill-scope, todo-enforcer, tool-guard.
- `instructions` is `true` or unset for the three default files, `false` to skip them, or an array of ids. `skills` is `true` or unset for all bundled skills, `false` to skip them, or an array of ids.
- Instructions go through one `ctx.session.hook('context')` call, pushing one `{ type: 'text' }` part per file. Skills go through `ctx.skill.transform`, skipping ids that already exist so a skills.sh copy is never duplicated.
- The `agents` registry entry mounts `@vasilvestre/opencode-agents`, which registers the Markdown agents and commands.
- `.github/workflows/harness-release.yml` publishes when the `package.json` version is absent from npm.

## ANTI-PATTERNS

- **Mounting a plugin twice.** Do not list a plugin both through the harness and as its own package; both copies run hooks.
- **Shipping the bench or the bump script.** `bench/` and `update-deps.mjs` stay out of the npm package.
- **Adding to `registry` without the dependency.** The test checks each registry key has a matching dependency.
- **Trusting a stale count in code comments.** The comment says "eleven others"; there are 15 mounted plugins. The test asserts 15.
- **Shipping a copy of `instructions/` or `skills/` that differs from the root folders.** `node check.mjs` compares them byte for byte.
