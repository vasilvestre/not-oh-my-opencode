from __future__ import annotations

import re
import shutil
import sqlite3
import subprocess
from concurrent.futures import ThreadPoolExecutor, as_completed
from functools import lru_cache
from pathlib import Path
from typing import TypeAlias

from .jsonio import as_map, int_value, parse_json_text, read_json, text
from .timeparse import unix_millis
from .transcript import env_path, existing
from .types import JsonMap, Session

MAX_OPENCODE_SESSIONS = 50000
MAX_OPENCODE_CLI_SESSIONS = 100
OPENCODE_TIMEOUT_SECONDS = 8
SESSION_SQL = (
    "select id, title, directory, time_created, time_updated, cost, tokens_input, tokens_output, "
    "tokens_reasoning, tokens_cache_read, tokens_cache_write, model, parent_id, agent "
    "from session where time_archived is null "
    f"order by time_updated desc limit {MAX_OPENCODE_SESSIONS}"
)
LEGACY_SESSION_SQL = (
    "select id, title, directory, time_created, time_updated, cost, tokens_input, tokens_output, "
    "tokens_reasoning, tokens_cache_read, tokens_cache_write, model "
    "from session where time_archived is null "
    "order by time_updated desc limit 2000"
)
# OpenCode v2 keeps live sessions in `session_v2`, messages in `session_message`.
# The v1 `session` table still holds the pre-migration rows, so both are read.
SESSION_V2_SQL = (
    "select id, title, directory, time_created, time_updated, cost, tokens_input, tokens_output, "
    "tokens_reasoning, tokens_cache_read, tokens_cache_write, model, parent_id, agent "
    "from session_v2 where time_archived is null "
    f"order by time_updated desc limit {MAX_OPENCODE_SESSIONS}"
)
# shortcut: prompt previews cover the 5000 most recent sessions, one index lookup
# each. Raise the cap when older sessions need to be searchable by prompt text.
MAX_PROMPT_EDGE_SESSIONS = 5000
PROMPT_EDGE_SQL = (
    "select m.session_id, "
    "(select json_extract(x.data, '$.text') from session_message x "
    "where x.session_id = m.session_id and x.type = 'user' order by x.seq asc limit 1), "
    "(select json_extract(x.data, '$.text') from session_message x "
    "where x.session_id = m.session_id and x.type = 'user' order by x.seq desc limit 1) "
    "from (select id as session_id, time_updated as stamp from session_v2 "
    "where time_archived is null order by stamp desc "
    f"limit {MAX_PROMPT_EDGE_SESSIONS}) m"
)
SqlValue: TypeAlias = str | int | float | bytes | None
OpenCodeRow: TypeAlias = tuple[SqlValue, ...]
# The server's FTS index (experimental.sqlite_fts) is optional and may still be
# building. These queries run only when the tables exist and a MATCH succeeds.
FTS_ROW_LIMIT = 500
FTS_REASONS_PER_SESSION = 3
FTS_COLUMNS = ("title", "summary", "user_text", "assistant_text")
FTS_HITS_SQL = (
    "select d.session_id, d.source_id, bm25(session_search) as score "
    "from session_search join session_search_document as d on d.id = session_search.rowid "
    "where session_search match ? order by score limit ?"
)
FTS_TEXT_SQL = (
    "select source_id, title, summary, user_text, assistant_text "
    "from session_search_source where source_id in ({placeholders})"
)
FTS_TERM = re.compile(r"\w+", re.UNICODE)
FTS_OPERATORS = frozenset({"and", "or", "not", "near"})


def scan_opencode(extra_roots: tuple[Path, ...], workers: int) -> list[Session]:
    if not extra_roots:
        sessions = _db_sessions()
        if sessions:
            return sessions
        sessions = _cli_sessions()
        if sessions:
            return sessions
    appdata = env_path("APPDATA")
    roots = existing([
        *(path for path in (env_path("OPENCODE_HOME"),) if path is not None),
        Path.home() / ".opencode",
        Path.home() / ".local" / "share" / "opencode",
        *(path / "opencode" for path in (appdata,) if path is not None),
        *extra_roots,
    ])
    message_dirs = [message_dir for root in roots for message_dir in (root / "messages").glob("ses_*")]
    sessions: list[Session] = []
    if message_dirs:
        with ThreadPoolExecutor(max_workers=min(workers, len(message_dirs))) as pool:
            futures = [pool.submit(_file_session, message_dir.parents[1], message_dir) for message_dir in message_dirs]
            for future in as_completed(futures):
                session = future.result()
                if session is not None:
                    sessions.append(session)
    sessions.extend(_storage_sessions(roots))
    return sessions


def _storage_sessions(roots: list[Path]) -> list[Session]:
    sessions: list[Session] = []
    for root in roots:
        for path in (root / "storage" / "session").glob("*/ses_*.json"):
            info = as_map(read_json(path))
            if info is None:
                continue
            time_info = as_map(info.get("time")) or {}
            sessions.append(
                Session(
                    "opencode",
                    text(info.get("id")) or path.stem,
                    str(path),
                    text(info.get("directory")),
                    unix_millis(int_value(time_info.get("created"))),
                    unix_millis(int_value(time_info.get("updated"))),
                    None,
                    None,
                    text(info.get("title")) or "",
                    {},
                    text(info.get("parentID")),
                    text(info.get("agent")),
                )
            )
    return sessions


def _db_sessions() -> list[Session]:
    path = _db_path()
    if path is None:
        return []
    conn: sqlite3.Connection | None = None
    try:
        conn = sqlite3.connect(str(path), timeout=3)
        rows = _session_rows(conn)
        prompts = _db_prompt_edges(conn)
    except sqlite3.Error:
        return []
    finally:
        if conn is not None:
            conn.close()
    return [_db_session(row, prompts) for row in rows]


def _session_rows(conn: sqlite3.Connection) -> list[OpenCodeRow]:
    rows: list[OpenCodeRow] = []
    for sql in (SESSION_V2_SQL, SESSION_SQL):
        try:
            rows.extend(conn.execute(sql).fetchall())
        except sqlite3.Error:
            continue
    if rows:
        return _dedupe_rows(rows)
    try:
        return conn.execute(LEGACY_SESSION_SQL).fetchall()
    except sqlite3.Error:
        return []


def _dedupe_rows(rows: list[OpenCodeRow]) -> list[OpenCodeRow]:
    seen: set[str] = set()
    unique: list[OpenCodeRow] = []
    for row in rows:
        session_id = _row_text(row, 0) or ""
        if session_id in seen:
            continue
        seen.add(session_id)
        unique.append(row)
    return unique


def _db_prompt_edges(conn: sqlite3.Connection) -> dict[str, tuple[str, str]]:
    try:
        rows = conn.execute(PROMPT_EDGE_SQL).fetchall()
    except sqlite3.Error:
        return {}
    edges: dict[str, tuple[str, str]] = {}
    for row in rows:
        session_id = _row_text(row, 0)
        if session_id is None:
            continue
        edges[session_id] = (_row_text(row, 1) or "", _row_text(row, 2) or "")
    return edges


@lru_cache(maxsize=1)
def _db_path() -> Path | None:
    data = _opencode_text(["db", "path"])
    candidates = [Path(data.strip()).expanduser()] if data else []
    appdata = env_path("APPDATA")
    candidates.extend([Path.home() / ".local" / "share" / "opencode" / "opencode.db"])
    candidates.extend(path / "opencode" / "opencode.db" for path in (appdata,) if path is not None)
    for path in candidates:
        if str(path) and path.exists():
            return path
    return None


def _db_session(row: OpenCodeRow, prompts: dict[str, tuple[str, str]] | None = None) -> Session:
    session_id = _row_text(row, 0) or ""
    title = _row_text(row, 1) or ""
    model = as_map(parse_json_text(_row_text(row, 11) or ""))
    first_prompt, last_prompt = (prompts or {}).get(session_id, ("", ""))
    return Session(
        "opencode",
        session_id,
        f"opencode://{session_id}",
        _row_text(row, 2),
        unix_millis(_row_int(row, 3)),
        unix_millis(_row_int(row, 4)),
        text(model.get("providerID")) if model is not None else None,
        text(model.get("id")) or text(model.get("modelID")) if model is not None else None,
        first_prompt or title,
        _db_usage(row),
        _row_text(row, 12),
        _row_text(row, 13),
        last_user_message=last_prompt,
    )


def _db_usage(row: OpenCodeRow) -> JsonMap:
    usage: JsonMap = {}
    for index, key in ((5, "cost_total"), (6, "input"), (7, "output"), (8, "reasoning"), (9, "cacheRead"), (10, "cacheWrite")):
        value = _row_number(row, index)
        if value is not None:
            usage[key] = value
    return usage


def _row_text(row: OpenCodeRow, index: int) -> str | None:
    value = row[index] if index < len(row) else None
    return value if isinstance(value, str) else None


def _row_number(row: OpenCodeRow, index: int) -> int | float | None:
    value = row[index] if index < len(row) else None
    return value if isinstance(value, int | float) else None


def _row_int(row: OpenCodeRow, index: int) -> int | None:
    value = row[index] if index < len(row) else None
    return value if isinstance(value, int) else None


def _cli_sessions() -> list[Session]:
    data = _opencode_json(["session", "list", "--format", "json", "--max-count", str(MAX_OPENCODE_CLI_SESSIONS)])
    if not isinstance(data, list):
        return []
    return [_cli_session(item) for item in data]


def _cli_session(item: JsonMap) -> Session:
    session_id = text(item.get("id")) or ""
    title = text(item.get("title")) or ""
    usage = _usage(item)
    return Session(
        "opencode",
        session_id,
        f"opencode://{session_id}",
        text(item.get("directory")),
        unix_millis(int_value(item.get("created"))),
        unix_millis(int_value(item.get("updated"))),
        None,
        None,
        title,
        usage,
    )


def _opencode_json(args: list[str]) -> JsonMap | list[JsonMap] | None:
    data = _opencode_text(args)
    return _json_result(data) if data is not None else None


def _opencode_text(args: list[str]) -> str | None:
    binary = shutil.which("opencode")
    if binary is None:
        return None
    try:
        proc = subprocess.run(
            [binary, *args],
            check=False,
            capture_output=True,
            text=True,
            timeout=OPENCODE_TIMEOUT_SECONDS,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    if proc.returncode != 0:
        return None
    return proc.stdout


def _json_result(value: str) -> JsonMap | list[JsonMap] | None:
    data = parse_json_text(value)
    if isinstance(data, dict):
        return data
    if isinstance(data, list):
        rows = [item for item in data if isinstance(item, dict)]
        return rows
    return None


def _usage(item: JsonMap) -> JsonMap:
    usage: JsonMap = {}
    cost = item.get("cost")
    tokens = as_map(item.get("tokens"))
    if isinstance(cost, int | float):
        usage["cost_total"] = cost
    if tokens is not None:
        for key in ("input", "output", "reasoning", "cacheRead", "cacheWrite"):
            value = tokens.get(key)
            if isinstance(value, int | float):
                usage[key] = value
    return usage


def _file_session(root: Path, message_dir: Path) -> Session | None:
    messages = sorted(message_dir.glob("*.json"), key=lambda item: item.name)
    first = as_map(read_json(messages[0])) if messages else None
    if first is None:
        return None
    session_id = text(first.get("sessionID")) or message_dir.name
    model = as_map(first.get("model")) or {}
    path_info = as_map(first.get("path")) or {}
    stamps = [_message_millis(path) for path in messages]
    known = [stamp for stamp in stamps if stamp is not None]
    first_prompt, last_prompt = _prompt_edges(root, session_id, messages)
    return Session(
        "opencode",
        session_id,
        str(message_dir),
        text(path_info.get("cwd")),
        unix_millis(min(known) if known else None),
        unix_millis(max(known) if known else None),
        text(model.get("providerID")),
        text(model.get("modelID")),
        first_prompt,
        {"message_count": len(messages)},
        last_user_message=last_prompt,
    )


def _prompt_edges(root: Path, session_id: str, messages: list[Path]) -> tuple[str, str]:
    first_prompt = ""
    last_prompt = ""
    for path in messages:
        data = as_map(read_json(path))
        if data is None or data.get("role") != "user":
            continue
        message_id = text(data.get("id"))
        for part in (root / "parts" / (message_id or "")).glob("*.json"):
            part_data = as_map(read_json(part))
            if part_data is not None and part_data.get("sessionID") == session_id:
                value = text(part_data.get("text"))
                if value:
                    first_prompt = first_prompt or value
                    last_prompt = value
    return first_prompt, last_prompt


def _message_millis(path: Path) -> int | None:
    data = as_map(read_json(path))
    time_data = as_map(data.get("time")) if data is not None else None
    return int_value(time_data.get("created")) if time_data is not None else None


def search_opencode_fts(query: str) -> dict[str, list[JsonMap]]:
    """Return match reasons for sessions matched by OpenCode's FTS index.

    The index lives beside the session tables and is optional: sqlite_fts must
    be enabled in OpenCode. Any missing table, failed MATCH, or older database
    returns nothing, and the caller keeps its substring results.
    """
    if not query.strip():
        return {}
    path = _db_path()
    if path is None:
        return {}
    conn: sqlite3.Connection | None = None
    try:
        conn = sqlite3.connect(str(path), timeout=3)
        rows = _fts_hits(conn, query)
        if not rows:
            return {}
        grouped: dict[str, list[str]] = {}
        for row in rows:
            session_id = _row_text(row, 0)
            source_id = _row_text(row, 1)
            if session_id is None or source_id is None:
                continue
            bucket = grouped.setdefault(session_id, [])
            if len(bucket) < FTS_REASONS_PER_SESSION and source_id not in bucket:
                bucket.append(source_id)
        sources = sorted({source_id for bucket in grouped.values() for source_id in bucket})
        texts = _fts_texts(conn, sources)
    except sqlite3.Error:
        return {}
    finally:
        if conn is not None:
            conn.close()
    terms = [term for term in FTS_TERM.findall(query) if term.lower() not in FTS_OPERATORS]
    reasons: dict[str, list[JsonMap]] = {}
    for session_id, source_ids in grouped.items():
        bucket: list[JsonMap] = []
        for source_id in source_ids:
            fields = texts.get(source_id)
            if fields is None:
                continue
            reason = _fts_reason(query, terms, fields)
            if reason is not None:
                bucket.append(reason)
        if bucket:
            reasons[session_id] = bucket
    return reasons


def _fts_hits(conn: sqlite3.Connection, query: str) -> list[OpenCodeRow]:
    try:
        return conn.execute(FTS_HITS_SQL, (query, FTS_ROW_LIMIT)).fetchall()
    except sqlite3.Error:
        # Raw text such as C++ or an unclosed quote is FTS5 syntax. Try it as a
        # quoted phrase before letting the caller fall back to substring match.
        phrase = '"' + query.replace('"', '""') + '"'
        try:
            return conn.execute(FTS_HITS_SQL, (phrase, FTS_ROW_LIMIT)).fetchall()
        except sqlite3.Error:
            return []


def _fts_texts(conn: sqlite3.Connection, sources: list[str]) -> dict[str, tuple[SqlValue, ...]]:
    if not sources:
        return {}
    placeholders = ",".join("?" for _ in sources)
    try:
        rows = conn.execute(FTS_TEXT_SQL.format(placeholders=placeholders), sources).fetchall()
    except sqlite3.Error:
        return {}
    texts: dict[str, tuple[SqlValue, ...]] = {}
    for row in rows:
        source_id = _row_text(row, 0)
        if source_id is not None:
            texts[source_id] = tuple(row[1:])
    return texts


def _fts_reason(query: str, terms: list[str], fields: tuple[SqlValue, ...]) -> JsonMap | None:
    found: tuple[str, str, int] | None = None
    fallback: tuple[str, str] | None = None
    for index, name in enumerate(FTS_COLUMNS):
        value = fields[index] if index < len(fields) else None
        if not isinstance(value, str) or not value:
            continue
        if fallback is None:
            fallback = (name, value)
        lower = value.lower()
        for term in terms:
            position = lower.find(term.lower())
            if position >= 0 and (found is None or position < found[2]):
                found = (name, value, position)
                break
    if found is not None:
        name, value, _ = found
    elif fallback is not None:
        name, value = fallback
    else:
        return None
    return {
        "query": query,
        "platform": "opencode",
        "field": f"opencode_fts_{name}",
        "snippet": _fts_snippet(value, terms),
    }


def _fts_snippet(value: str, terms: list[str]) -> str:
    lower = value.lower()
    position = -1
    for term in terms:
        found = lower.find(term.lower())
        if found >= 0:
            position = found
            break
    if position < 0:
        return " ".join(value.split())[:160]
    start = max(position - 60, 0)
    return value[start : start + 160]
