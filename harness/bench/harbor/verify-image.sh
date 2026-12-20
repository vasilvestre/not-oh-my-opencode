#!/usr/bin/env bash
# Deterministic checks inside the built image. No model call, no network call.
set -euo pipefail

IMAGE="${IMAGE:-opencode-harness:local}"

CHECKS=$(cat <<'SCRIPT'
set -euo pipefail

if command -v opencode2 >/dev/null 2>&1; then
  OPENCODE_BIN="$(command -v opencode2)"
else
  OPENCODE_BIN="$(command -v opencode)"
fi

version="$("$OPENCODE_BIN" --version)"
printf 'opencode: %s (%s)\n' "$version" "$OPENCODE_BIN"
printf '%s\n' "$version" | grep -Eq 'v?2\.[0-9]+\.[0-9]+'

printf 'awf: %s\n' "$(awf --version | head -n 1)"
printf 'rtk: %s\n' "$(rtk --version)"
printf 'gh: %s\n' "$(gh --version | head -n 1)"

packs="$(awf workflow list --format json)"
printf '%s\n' "$packs" | jq -e 'any(.[]; .name == "vasilvestre")' >/dev/null
printf '%s\n' "$packs" | jq -e 'any(.[]; .name == "vasilvestre" and (.workflows | length) == 15)' >/dev/null
printf '%s\n' "$packs" | jq -e 'any(.[]; .name == "(global)" and (.workflows | index("ask-pr")) != null and (.workflows | index("squash-pr")) != null)' >/dev/null
printf 'workflow packs: %s\n' "$(printf '%s\n' "$packs" | jq -c 'map({name, workflows: (.workflows | length)})')"

skill_count="$(find /opt/opencode/skills -mindepth 1 -maxdepth 1 -type d | wc -l | tr -d ' ')"
test "$skill_count" -eq 8
for skill in /opt/opencode/skills/*/; do
  test -f "$skill/SKILL.md"
done
printf 'skills: %s directories with SKILL.md\n' "$skill_count"

node --input-type=module <<'NODE'
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const base = '/opt/opencode-harness';
const harness = await import(pathToFileURL(path.join(base, 'index.js')).href);
const registry = Object.keys(harness.registry);
if (registry.length !== 13) {
  console.error(`registry has ${registry.length} keys, expected 13`);
  process.exit(1);
}

const pkg = JSON.parse(fs.readFileSync(path.join(base, 'package.json'), 'utf8'));
const deps = Object.keys(pkg.dependencies).filter(
  (name) => name.startsWith('@vasilvestre/opencode-') && name !== '@vasilvestre/opencode-plugin-kit',
);
if (deps.length !== 13) {
  console.error(`harness package lists ${deps.length} plugin dependencies, expected 13`);
  process.exit(1);
}

for (const name of deps) {
  const dir = path.join(base, 'node_modules', name);
  const pluginPkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const main = pluginPkg.main || './index.js';
  await import(pathToFileURL(path.resolve(dir, main)).href);
}

console.log(`imports: ${registry.length} registry keys, ${deps.length} local plugin packages`);
NODE

TMP=/tmp/verify-image
rm -rf "$TMP"
mkdir -p "$TMP/xdg/opencode" "$TMP/data" "$TMP/state"
cat > "$TMP/xdg/opencode/opencode.json" <<JSON
{
  "plugins": [
    {
      "package": "/opt/opencode-harness",
      "options": {
        "log": "$TMP/metrics.jsonl",
        "plugins": {
          "awf": {
            "packsDir": "/opt/awf/workflow-packs",
            "dotsHome": "/opt/opencode-dots",
            "workflowsDir": "/opt/opencode-dots/workflows",
            "stateDir": "/tmp/awf-state"
          }
        }
      }
    }
  ]
}
JSON

if (cd /app && XDG_CONFIG_HOME="$TMP/xdg" XDG_DATA_HOME="$TMP/data" XDG_STATE_HOME="$TMP/state" \
    "$OPENCODE_BIN" --standalone debug agents >"$TMP/agents.json" 2>"$TMP/agents.err"); then
  jq -e 'any(.[]; .id == "awf-worker")' "$TMP/agents.json" >/dev/null
  jq -se 'any(.[]; .plugin == "opencode-harness" and .event == "setup" and .enabled == 13)' "$TMP/metrics.jsonl" >/dev/null
  jq -se 'any(.[]; .plugin == "opencode-awf" and .event == "setup" and .outcome == "ready" and (.workflows >= 1))' "$TMP/metrics.jsonl" >/dev/null
  printf 'debug agents: OK, plugins set up: %s\n' "$(jq -c -s 'map(select(.event == "setup"))' "$TMP/metrics.jsonl")"
else
  status=$?
  printf 'debug agents: FAILED (exit %s)\n' "$status"
  sed -n '1,40p' "$TMP/agents.err"
  exit 1
fi

printf 'verify-image: all checks passed\n'
SCRIPT
)

# Some Docker Desktop / WSL setups hang the `docker start` HTTP call even though
# the container runs. Probe it once, then use create + exec as a fallback.
start_works=1
probe="$(docker create "$IMAGE" /usr/bin/true)"
if ! timeout 5 docker start "$probe" >/dev/null 2>&1; then
  start_works=0
fi
docker rm -f "$probe" >/dev/null 2>&1 || true

if [ "$start_works" -eq 1 ]; then
  docker run --rm -i "$IMAGE" bash -s <<<"$CHECKS"
  exit $?
fi

printf 'verify-image: docker start endpoint hung; using create + exec fallback\n' >&2
cid="$(docker create "$IMAGE" sleep 600)"
timeout 5 docker start "$cid" >/dev/null 2>&1 || true
status=""
for _ in $(seq 1 100); do
  status="$(docker inspect -f '{{.State.Status}}' "$cid" 2>/dev/null || true)"
  [ "$status" = "running" ] && break
  sleep 0.1
done
if [ "$status" != "running" ]; then
  printf 'verify-image: container did not start (status %s)\n' "$status" >&2
  docker rm -f "$cid" >/dev/null 2>&1 || true
  exit 1
fi

set +e
docker exec -i "$cid" bash -s <<<"$CHECKS"
code=$?
set -e
docker rm -f "$cid" >/dev/null 2>&1 || true
exit "$code"
