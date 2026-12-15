# apps

Companion projects kept here as Git submodules for reference. They are not
OpenCode plugins, so `install.mjs` ignores this folder and they have no entry
in the `plugins` array.

| Folder | What it does |
| --- | --- |
| `opencode-settings-ui` | Tauri desktop app that reads and edits `opencode.jsonc` |

```bash
git submodule update --init apps/opencode-settings-ui
```

Read `apps/opencode-settings-ui/README.md` for its build steps. It needs Bun and
the Rust toolchain.
