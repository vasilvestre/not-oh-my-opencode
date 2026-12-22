#!/usr/bin/env python3
"""Run one read-only SQL query on the OpenCode database and print compact TSV."""
import argparse
import os
import sqlite3
import sys
from pathlib import Path

DEFAULT_DB = Path.home() / ".local/share/opencode" / "opencode.db"


def resolve_db(arg):
    if arg:
        return arg
    return os.environ.get("OPENCODE_DB") or str(DEFAULT_DB)


def cell(value, width):
    if value is None:
        return ""
    if isinstance(value, float):
        text = f"{value:.4g}"
    else:
        text = str(value)
    text = text.replace("\t", " ").replace("\r", " ").replace("\n", " ")
    if len(text) > width:
        text = text[: max(0, width - 3)] + "..."
    return text


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sql", nargs="?", help="SQL to run; read from stdin when omitted")
    parser.add_argument("--db", help="database path")
    parser.add_argument("--max-rows", type=int, default=200)
    parser.add_argument("--width", type=int, default=160)
    args = parser.parse_args()

    sql = args.sql if args.sql is not None else sys.stdin.read().strip()
    if not sql:
        parser.error("no SQL given")

    db = resolve_db(args.db)
    if not os.path.exists(db):
        sys.exit(f"database not found: {db}")

    uri = Path(db).resolve().as_uri() + "?mode=ro"
    try:
        con = sqlite3.connect(uri, uri=True, timeout=2.0)
        try:
            cur = con.execute(sql)
            if cur.description is None:
                sys.exit("query returned no columns; only SELECT statements are supported")
            header = [col[0] for col in cur.description]
            rows = cur.fetchmany(args.max_rows + 1)
        finally:
            con.close()
    except sqlite3.Error as exc:
        sys.exit(f"sql error: {exc}")

    if not rows:
        print("(no rows)")
        return

    print("\t".join(cell(col, args.width) for col in header))
    for row in rows[: args.max_rows]:
        print("\t".join(cell(value, args.width) for value in row))
    if len(rows) > args.max_rows:
        print(f"... more rows (raise --max-rows, current {args.max_rows})")


if __name__ == "__main__":
    main()
