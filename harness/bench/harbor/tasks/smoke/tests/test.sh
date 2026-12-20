#!/usr/bin/env bash
# Verifier for the smoke task. Runs inside the trial container as root.
set -uo pipefail

mkdir -p /logs/verifier

python3 - <<'PY'
import json
import os
from pathlib import Path

reasons = []
details = []

answer_path = Path("/app/answer.txt")
if answer_path.is_file():
    answer = answer_path.read_text(encoding="utf-8").strip()
    if answer == "harness-ready":
        details.append("answer.txt: exact match")
    else:
        reasons.append(f"answer.txt contains {answer!r}, expected 'harness-ready'")
else:
    reasons.append("answer.txt is missing")

metrics_path = Path("/logs/agent/harness-metrics.jsonl")
events = []
if metrics_path.is_file():
    for line in metrics_path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            events.append(json.loads(line))
        except json.JSONDecodeError:
            reasons.append("harness-metrics.jsonl has an invalid JSON line")

harness_setup = [
    event
    for event in events
    if event.get("plugin") == "opencode-harness"
    and event.get("event") == "setup"
    and event.get("enabled") == 13
]
if harness_setup:
    details.append("harness setup: enabled == 13")
else:
    found = [event for event in events if event.get("plugin") == "opencode-harness"]
    reasons.append(f"no opencode-harness setup event with enabled == 13 (saw {found!r})")

awf_setup = [
    event
    for event in events
    if event.get("plugin") == "opencode-awf"
    and event.get("event") == "setup"
    and event.get("outcome") == "ready"
    and isinstance(event.get("workflows"), int)
    and event.get("workflows") >= 1
]
if awf_setup:
    details.append(f"awf setup: ready with {awf_setup[-1].get('workflows')} workflows")
else:
    found = [event for event in events if event.get("plugin") == "opencode-awf"]
    reasons.append(f"no opencode-awf setup event with outcome == 'ready' (saw {found!r})")

skills_dir = Path("/logs/agent/opencode-v2/xdg-config/opencode/skills")
if skills_dir.is_dir():
    skill_dirs = sorted(path for path in skills_dir.iterdir() if path.is_dir())
    with_skill = [path for path in skill_dirs if (path / "SKILL.md").is_file()]
    if len(with_skill) == 8:
        details.append("skills: 8 directories with SKILL.md")
    else:
        reasons.append(
            f"skills dir has {len(with_skill)} skill directories with SKILL.md, expected 8"
        )
else:
    reasons.append(f"skills directory missing: {skills_dir}")

reward = 1 if not reasons else 0
Path("/logs/verifier/reward.txt").write_text(f"{reward}\n", encoding="utf-8")

print(f"reward: {reward}")
for line in details:
    print(f"ok: {line}")
for line in reasons:
    print(f"fail: {line}")
PY

exit 0
