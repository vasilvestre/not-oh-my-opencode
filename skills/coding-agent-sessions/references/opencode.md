# OpenCode Session Stores

## Full-text index and native tools

When OpenCode enables `experimental.sqlite_fts`, the server maintains an FTS5 index in `opencode.db` and exposes two tools:

- `opencode.session.search` searches session titles, user messages, assistant messages, and compaction summaries with FTS5 syntax (phrases, prefix `*`, `AND`, `OR`, `NOT`). It ranks hits and returns up to three snippets with message IDs. Filters: `scope: "project" | "all"`, `sessionID`, `directory`, `subagents`, `limit`, and `offset` for listing.
- `opencode.session.read` returns messages around a hit's `messageID`. Pass `direction: "before"` or `"after"` to page, and `full: true` for tool inputs and outputs.

Use these two tools first for OpenCode-only questions. The index tables are:

| Table | Role |
| --- | --- |
| `session_search` | FTS5 virtual table (`title`, `summary`, `user_text`, `assistant_text`); contentless, so `snippet()` returns NULL |
| `session_search_document` | maps `id` (the FTS rowid) to `source_id` and `session_id` |
| `session_search_source` | view that joins the source row back to its text for snippets |

The server keeps the index current with triggers on `session_v2`, `session_message`, and `session_part`. Direct SQL is the fallback when the tools are unavailable:

```bash
sqlite3 "$(opencode db path)" "select d.session_id, d.source_id, bm25(session_search) as score from session_search join session_search_document d on d.id = session_search.rowid where session_search match 'home_memory' order by score limit 20"
sqlite3 "$(opencode db path)" "select source_id, title, summary, user_text, assistant_text from session_search_source where source_id = '<source_id>'"
```

FTS5 rejects unquoted punctuation such as `C++` or an apostrophe in `d'accord`; wrap such queries in double quotes or strip the punctuation. The bundled finder retries a failed `MATCH` as a quoted phrase and otherwise keeps its substring search.

## Fast path without the index

Prefer the OpenCode CLI index before touching session files:

```bash
opencode db path
sqlite3 "$(opencode db path)" 'select id, title, directory, time_updated from session_v2 where time_archived is null order by time_updated desc limit 2000'
opencode session list --format json --max-count 100
```

Use direct SQLite via `opencode db path` for ordinary `list` and title/session-ID/cwd searches. It queries OpenCode's live session table (`session_v2`; `session` holds the legacy rows before the v2 migration) and avoids expensive scans across `messages/` and `parts/`. Use `opencode session list --format json` as the next fallback when direct DB access is unavailable.

Only fall back to file joins when `opencode` is not installed, the command fails, or the user passes an explicit `--root` for a nonstandard store.

## Subagent (child) sessions

Child sessions spawned by the task tool / subagents are ordinary rows in the `session` table:

- `session.parent_id` — parent session ID (`NULL` for main sessions). Tens of thousands of child rows are normal.
- `session.agent` — subagent name (`explore`, `plan`, `librarian`, `Sisyphus-Junior`, ...).
- Child titles often end with the convention `"... (@<agent> subagent)"`.

```bash
sqlite3 "$(opencode db path)" "select id, agent, title from session where parent_id='<parent-id>' order by time_created"
```

In the file store, the same linkage is the `parentID` field of `storage/session/<project-hash>/ses_*.json` info files. The finder surfaces children with `parent_id` + `agent` set; `get <parent-id>` lists them under `subagents`.

## OpenCode v2 (session_v2 / session_message)

OpenCode 2.x moved the live data to new tables and left the v1 tables frozen as migration history:

| Table | Role |
|---|---|
| `session_v2` | live sessions: `id`, `title`, `directory`, `parent_id`, `agent`, `model`, `cost`, `tokens_*`, `time_created`, `time_updated`, `time_archived` |
| `session_message` | messages: `session_id`, `type` (`user`, `assistant`, `system`, `synthetic`, `compaction`, `shell`, `idle`, `agent-switched`, `model-switched`), `seq`, `time_created`, `data` (JSON; the user prompt is `$.text`) |
| `session_part` | assistant text, reasoning, and tool parts; the finder does not scan it |
| `session`, `message`, `part` | v1 rows, frozen at the migration date |

The finder reads `session_v2` and the legacy `session` table, de-duplicates by session id, and pulls the first and last `user` message per session from `session_message`. On a large store the DB reaches gigabytes, so it never scans `session_part` and caps prompt previews at the 5000 most recent sessions. When the `session_search` tables exist, search also adds FTS matches over message text, including assistant text, and reports them under `opencode_fts_*` match reasons.

```bash
sqlite3 "$(opencode db path)" "select id, title, directory, agent, time_updated from session_v2 where time_archived is null order by time_updated desc limit 20"
sqlite3 "$(opencode db path)" "select type, count(*) from session_message group by type order by 2 desc"
```

`sqlite3` needs the JSON1 extension for `json_extract`. `opencode session list --format json` stays the fallback when the DB is locked or moving.

## File fallback

Observed OpenCode layouts vary by version:

- `~/.opencode/messages/ses_*/*.json`: message metadata.
- `~/.opencode/parts/msg_*/*.json`: message parts, including text and synthetic compaction context.
- `~/.opencode/sessions/**`: newer session indexes or compatibility storage.
- `~/.local/share/opencode/storage/session/<project-hash>/ses_*.json`: session info files (`id`, `parentID`, `title`, `directory`, `time.created/updated`) — sibling `storage/message/` and `storage/part/` (singular) dirs hold content.
- `~/.local/share/opencode/storage/**`: older or Linux/XDG storage, often with session/message JSON or SQLite-backed data.

Message metadata usually contains `sessionID`, `role`, `time.created`, `agent`, `model.providerID`, `model.modelID`, and `path.cwd`. Text content may live in `parts/<message-id>/*.json`.

When answering from OpenCode, join messages to parts by `messageID` and order by `time.created` or part time. Compaction injections are useful for continuity but should be labeled as synthetic.
