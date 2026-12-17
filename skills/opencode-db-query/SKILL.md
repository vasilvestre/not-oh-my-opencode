---
name: opencode-db-query
description: Answers questions about local OpenCode usage by running read-only SQL on the OpenCode SQLite database. Use for model comparisons, tool calls and errors, token counts, cost, session counts, and time-window stats on opencode.db without writing ad-hoc scripts.
---

# OpenCode DB Query

Answer an OpenCode usage question with one compact SQL query instead of
exploring the schema or writing a script each time.

## Fast path

For overall usage, tool reliability, tokens or cost over the last N days, try
the built-in command first. It needs no SQL.

```sh
opencode stats --days 7 --models --tools --cost --json
```

Use SQL below when you need a time window that starts on a date, a per-model
split, custom error counts, or a join between messages and tool parts.

## Run a query

```sh
python3 -B scripts/query.py "SELECT count(*) FROM session_message"
```

Read multi-line SQL from stdin to avoid shell quoting problems:

```sh
python3 -B scripts/query.py <<'SQL'
SELECT count(*) FROM session_message
SQL
```

The script opens the database read-only, prints tab-separated rows with a
header, caps output at 200 rows and 160 characters per cell, and resolves
`OPENCODE_DB` or `~/.local/share/opencode/opencode.db`. Pass `--db PATH`,
`--max-rows N` or `--width N` when needed.

## Schema (OpenCode v2)

All times are epoch milliseconds in UTC. `json_extract` reads the JSON columns.

| Table | Columns to use | JSON / notes |
| --- | --- | --- |
| `session_v2` | `id`, `title`, `directory`, `parent_id`, `agent`, `model`, `cost`, `tokens_*`, `time_created`, `time_updated` | `model` is `{"id","providerID","variant"}` |
| `session_message` | `id`, `session_id`, `type`, `seq`, `time_created`, `data` | `type`: `user`, `assistant`, `system`, `synthetic`, `compaction`, `shell`, `idle`, `agent-switched`, `model-switched` |
| `session_part` | `message_id`, `session_id`, `ordinal`, `type`, `call_id`, `time_created`, `data` | join `message_id = session_message.id`; `type`: `text`, `reasoning`, `tool` |

`session_message.data` for `assistant` rows:

- `model.id`, `model.providerID`, `model.variant`, `agent`
- `finish` (`tool-calls`, `stop`, `error`, or null while streaming)
- `tokens.input`, `tokens.output`, `tokens.reasoning`, `tokens.cache.read`, `tokens.cache.write`, `cost`
- `error` (object, absent on success), `time.created`
- user rows have `text`

`session_part.data` for `tool` rows:

- `name` (tool name), `state.status` (`completed`, `error`), `state.input`, `state.error`

Older databases use frozen `session`, `message`, `part` tables instead. Check
`sqlite_master` if the v2 tables are missing.

## Cookbook

Daily messages and tokens per model (replace the date and model filter):

```sql
SELECT date(time_created/1000,'unixepoch') AS day,
       json_extract(data,'$.model.providerID') AS provider,
       json_extract(data,'$.model.id') AS model,
       count(*) AS msgs,
       sum(json_extract(data,'$.tokens.input')) AS tok_in,
       sum(json_extract(data,'$.tokens.output')) AS tok_out,
       sum(json_extract(data,'$.tokens.reasoning')) AS tok_reason,
       round(sum(json_extract(data,'$.cost')),4) AS cost
FROM session_message
WHERE type='assistant'
  AND time_created >= strftime('%s','2026-12-14')*1000
  AND json_extract(data,'$.model.id')='deepseek-v4.1-flash'
GROUP BY 1,2,3 ORDER BY 1,4 DESC
```

Tool calls and errors per tool for a model and time window:

```sql
SELECT json_extract(sp.data,'$.name') AS tool,
       count(*) AS calls,
       sum(json_extract(sp.data,'$.state.status')='error') AS errors,
       round(100.0*sum(json_extract(sp.data,'$.state.status')='error')/count(*),2) AS err_pct
FROM session_part sp
JOIN session_message sm ON sm.id=sp.message_id
WHERE sp.type='tool' AND sm.type='assistant'
  AND sm.time_created >= strftime('%s','2026-12-14')*1000
  AND json_extract(sm.data,'$.model.id')='deepseek-v4.1-flash'
GROUP BY 1 ORDER BY 2 DESC
```

Message errors and finish reasons per model:

```sql
SELECT json_extract(data,'$.model.id') AS model,
       count(*) AS msgs,
       sum(json_extract(data,'$.finish')='error') AS error_finish,
       sum(json_extract(data,'$.error') IS NOT NULL) AS with_error,
       sum(json_extract(data,'$.finish')='stop') AS stops,
       sum(json_extract(data,'$.finish')='tool-calls') AS tool_finishes
FROM session_message
WHERE type='assistant'
  AND time_created >= strftime('%s','2026-12-14')*1000
GROUP BY 1 ORDER BY 2 DESC
```

Sessions per day and model:

```sql
SELECT date(time_created/1000,'unixepoch') AS day,
       json_extract(model,'$.providerID') AS provider,
       json_extract(model,'$.id') AS model,
       count(*) AS sessions,
       sum(tokens_input) AS tok_in,
       sum(tokens_output) AS tok_out,
       round(sum(cost),4) AS cost
FROM session_v2
WHERE time_created >= strftime('%s','2026-12-14')*1000
GROUP BY 1,2,3 ORDER BY 1,4 DESC
```

## Rules

- Run read-only `SELECT` or `WITH` queries only. The script opens the file read-only.
- Aggregate in SQL and select only the columns you need. Never `SELECT *` on `data`, `text`, or full prompts.
- Use half-open UTC windows `time_created >= start AND time_created < end`. To compare model versions that share an id, split on a start date.
- Check `model.providerID` and `model.variant` as well as `model.id` before drawing conclusions.
